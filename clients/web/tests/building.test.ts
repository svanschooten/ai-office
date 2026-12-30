import type { Backend, CeoState, InboxItem, Notes, OfficeStatus, Playbook, Position, Project, SnapshotWorker, StaffRequest, Task, Usage } from '@svanschooten/ai-office-contract';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildingOf, floorById, nextFloor, workOf, type OfficeData, type Person } from '@/office/model';
import { sprite } from '@/office/iso';
import { MARKERS, poseOf } from '@/office/poses';
import {
  BOARD_PLACES,
  PROJECT_MAPS,
  outfitOf,
  placePeople,
  projectMap,
  readSeats,
  writeSeats,
  type Place,
} from '@/office/seats';
import { Wheel } from '@/office/wheel';
import { archivedOf, BENCH_FRAMES, benchesOf, bindersOf, BOOK_FRAMES, booksOf, checkedOf, cratesOf, DRAWER_FRAMES, drawersOf, framesOf, hungOn, METER_FRAMES, metersOf, RACK_FRAMES, racksOf, ROWS, SIGN_FRAMES, signOf, verdictOf } from '@/office/signs';
import { THINGS } from '@/office/things';
import { STOREY, WINDOWS, stack, storeyOf } from '@/office/stack';

const project = (id: string, day: number, status: Project['status'] = 'executing') =>
  ({ id, name: id.toUpperCase(), status, createdAt: `2026-01-0${day}T00:00:00.000Z` }) as Project;
const worker = (id: string, projectId?: string, more: Partial<SnapshotWorker> = {}) =>
  ({ id, name: id, position: 'coder', role: 'worker', status: 'idle', waitReason: null, projectId, ...more }) as SnapshotWorker;
const ceo: CeoState = { name: 'Chief', backend: 'b', model: 'm', status: 'working', queueDepth: 0 };

const build = (data: Partial<OfficeData>, admin = true) =>
  buildingOf({ projects: [], workers: [], ...data }, { admin });
const on = (data: Partial<OfficeData>, floor: string) => floorById(build(data), floor)?.people.map(p => p.id);

describe('the building', () => {
  it('has a floor per project, newest on top, between the fixed ones', () => {
    const { floors } = build({ projects: [project('old', 1), project('new', 3), project('mid', 2)] });
    expect(floors.map(f => `${f.no} ${f.name}`)).toEqual([
      'R Roof terrace',
      '9 Penthouse',
      '8 Accounting',
      '7 HR',
      '6 Library',
      '5 NEW',
      '4 MID',
      '3 OLD',
      '2 Test lab',
      '1 Lounge',
      'G Lobby',
      'B1 Archive',
      'B2 Engine room',
    ]);
  });

  it('keeps the floor of an ended project until it is archived', () => {
    const { floors } = build({
      projects: [project('a', 1, 'completed'), project('b', 2, 'failed'), project('c', 3, 'archived')],
    });
    expect(floors.filter(f => f.kind === 'project').map(f => f.project?.id)).toEqual(['b', 'a']);
  });

  it('puts everyone somewhere, once', () => {
    const data = {
      projects: [project('a', 1), project('gone', 2, 'archived')],
      workers: [worker('w1', 'a'), worker('w2'), worker('w3', 'gone'), worker('w4', 'a', { status: 'terminated' })],
      ceo,
    };
    expect(on(data, 'project-a')).toEqual(['w1']);
    expect(on(data, 'lounge')).toEqual(['w2', 'w3']);
    expect(on(data, 'penthouse')).toEqual(['ceo']);
    expect(build(data).people.map(p => p.id).sort()).toEqual(['ceo', 'w1', 'w2', 'w3']);
  });

  it('leaves the penthouse dark without the CEO, as for a token limited to projects', () => {
    expect(on({}, 'penthouse')).toEqual([]);
  });

  it('shows a worker of a daemon that sends no role as an ordinary one', () => {
    const old = { ...worker('w1', 'a'), role: undefined } as unknown as SnapshotWorker;
    expect(floorById(build({ projects: [project('a', 1)], workers: [old] }), 'project-a')?.people[0]?.role).toBe('worker');
  });

  it('marks what waits for the user on its project, and all of it in the tray', () => {
    const building = build({
      projects: [project('a', 1, 'proposed'), project('b', 2, 'awaiting_plan_approval')],
      staff: [{ id: 's', projectId: 'b', positionId: 'tester', count: 2 } as StaffRequest],
      inbox: [
        { id: 'm1', senderId: 'worker:w1', senderName: 'Ada', text: `Which port?\nMore`, projectId: 'a' } as InboxItem,
        { id: 'm2', senderId: 'ceo', senderName: 'CEO', text: 'x'.repeat(200) } as InboxItem,
      ],
    });
    const texts = (id: string) => floorById(building, id)?.waiting.map(w => w.text);
    expect(texts('project-a')).toEqual(['A: team to approve', 'Ada: Which port?']);
    expect(texts('project-b')).toEqual(['B: plan to approve', '2 × tester requested']);
    expect(floorById(building, 'project-a')?.waiting.map(w => w.from)).toEqual([undefined, 'w1']);
    expect(texts('penthouse')).toHaveLength(5);
    // Also on the pinboard
    expect(texts('hr')).toEqual(['2 × tester requested']);
    expect(texts('penthouse')!.every(t => t.length < 100)).toBe(true);
  });

  it('locks the admin floors for other tokens', () => {
    const access = (admin: boolean) =>
      Object.fromEntries(build({}, admin).floors.map(f => [f.kind, f.access]));
    expect(access(false)).toMatchObject({ hr: 'locked', archive: 'open', engine: 'locked', lobby: 'open' });
    expect(access(true)).toMatchObject({ library: 'open', lab: 'open', engine: 'open' });
    expect(access(true)).toMatchObject({ hr: 'open', archive: 'open', lobby: 'open' });
  });
});

describe('the elevator', () => {
  const building = build({ projects: [project('a', 1), project('b', 2)] });
  const next = (from: string | undefined, up: boolean) => nextFloor(building, from, up)?.id;

  it('passes the floors that can not be visited', () => {
    expect(next('project-b', true)).toBe('library');
    expect(next('hr', true)).toBe('accounting');
    expect(next('accounting', true)).toBe('penthouse');
    expect(next('project-a', true)).toBe('project-b');
    expect(next('project-a', false)).toBe('lab');
  });

  it('stops at the ends, and starts in the lobby', () => {
    expect(next('penthouse', true)).toBe('roof');
    expect(next('roof', true)).toBeUndefined();
    expect(next('lobby', false)).toBe('archive');
    expect(next('archive', false)).toBe('engine');
    expect(next('engine', false)).toBeUndefined();
    expect(next(undefined, true)).toBe('lobby');
  });
});

describe('places on a floor', () => {
  const place = (kind: Place['kind'], x: number): Place => ({ kind, x, y: 0, facing: 'se', seated: false });
  const person = (id: string, role: Person['role'] = 'worker') => ({ id, role }) as Person;
  const places = [place('worker', 1), place('worker', 2), place('manager', 3)];
  const at = (people: Person[], before?: Map<string, number>) =>
    [...placePeople(people, places, before)].map(([id, i]) => `${id}@${places[i]!.x}`);

  it('puts managers by the board, and at a desk when that is full', () => {
    expect(at([person('m1', 'project_manager'), person('w1'), person('m2', 'project_manager')])).toEqual([
      'm1@3',
      'w1@1',
      'm2@2',
    ]);
  });

  it('moves nobody when someone is hired, and places no more than fit', () => {
    expect(at([person('a')])).toEqual(['a@1']);
    expect(at([person('a'), person('b'), person('c')])).toEqual(['a@1', 'b@2']);
  });

  it('moves nobody when someone leaves, and gives the free place to who comes next', () => {
    const before = placePeople([person('a'), person('b'), person('c')], places);
    expect(at([person('b')], before)).toEqual(['b@2']);
    expect(at([person('b'), person('c')], before)).toEqual(['b@2', 'c@1']);
    // A place the map no longer has
    expect(at([person('a')], new Map([['a', 9]]))).toEqual(['a@1']);
  });

  it('seats a workstream together, and the next one in the emptiest row', () => {
    const desk = (x: number, y: number): Place => ({ kind: 'worker', x, y, facing: 'ne', seated: true });
    const desks = [desk(1, 1), desk(2, 1), desk(5, 1), desk(1, 5), desk(2, 5), desk(5, 5)];
    const of = (id: string, workstream?: string) => ({ ...person(id), workstream });
    const team = [of('a1', 'a'), of('b1', 'b'), of('a2', 'a'), of('b2', 'b'), of('a3', 'a')];
    expect([...placePeople(team, desks)]).toEqual([['a1', 0], ['b1', 3], ['a2', 1], ['b2', 4], ['a3', 2]]);
  });

  it('gives the place by the board back when its manager is one no more', () => {
    const before = new Map([['m', 2]]);
    expect(at([person('m', 'project_manager')], before)).toEqual(['m@3']);
    expect(at([person('m')], before)).toEqual(['m@1']);
  });

  it('takes a bigger floor for a bigger team, and keeps it for those at its far desks', () => {
    const team = (workers: number, managers = 1) => [
      ...Array.from({ length: managers }, (_, i) => person(`m${i}`, 'project_manager')),
      ...Array.from({ length: workers }, (_, i) => person(`w${i}`)),
    ];
    expect(projectMap(team(10))).toBe('project');
    expect(projectMap(team(11))).toBe('project-16');
    // The fourth manager needs a desk
    expect(projectMap(team(10, 4))).toBe('project-16');
    expect(projectMap(team(90))).toBe('project-22');
    expect(projectMap(team(1), new Map([['w0', BOARD_PLACES + 12]]))).toBe('project-16');
    // A manager still at a desk takes one, though there is room by the whiteboard
    expect(projectMap(team(10), new Map([['m0', BOARD_PLACES]]))).toBe('project-16');
    // Someone who left holds no desk
    expect(projectMap(team(1), new Map([['w9', BOARD_PLACES + 12]]))).toBe('project');
  });

  it('remembers the places of the floors that are left', () => {
    const seats = new Map([['project-a', new Map([['w', 4]])], ['project-gone', new Map([['v', 1]])]]);
    expect(readSeats(writeSeats(seats, ['project-a']))).toEqual(new Map([['project-a', new Map([['w', 4]])]]));
    for (const bad of [null, 'x', '3', '[]', 'null']) expect(readSeats(bad).size).toBe(0);
    expect(readSeats('{"f":{"a":-1,"b":"2","c":3}}').get('f')).toEqual(new Map([['c', 3]]));
  });

  it('gives a worker the same outfit every time', () => {
    expect(outfitOf('worker-1', 3)).toBe(outfitOf('worker-1', 3));
    expect(new Set(Array.from({ length: 30 }, (_, i) => outfitOf(`worker-${i}`, 3))).size).toBe(3);
  });
});

describe('poses', () => {
  const seat = { kind: 'worker', facing: 'ne', seated: true } as const;
  const board = { kind: 'manager', facing: 'sw', seated: false } as const;
  const is = (status: string, waitReason?: string) => ({ status, waitReason }) as Person;

  it('tells every state apart at a desk, by more than the marker', () => {
    expect(poseOf(is('working'), seat)).toEqual({ action: 'type', facing: 'ne', screen: true, marker: 'working' });
    expect(poseOf(is('waiting', 'reply'), seat)).toMatchObject({ action: 'hand', screen: false, marker: 'reply' });
    expect(poseOf(is('waiting', 'capacity'), seat)).toMatchObject({ action: 'hand', marker: 'capacity' });
    expect(poseOf(is('waiting', 'room'), seat)).toMatchObject({ action: 'hand', marker: 'capacity' });
    expect(poseOf(is('paused', 'user'), seat)).toMatchObject({ action: 'sit', facing: 'sw', marker: 'paused' });
    expect(poseOf(is('idle'), seat)).toMatchObject({ action: 'sit', facing: 'ne', marker: 'idle' });
    expect(poseOf(is('hired'), seat)).toMatchObject({ marker: 'hired' });
    expect(poseOf(is('unknown'), seat)).toMatchObject({ action: 'sit', marker: undefined });
  });

  it('has a manager at work write on the board, and look into the room otherwise', () => {
    expect(poseOf(is('working'), board)).toMatchObject({ action: 'write', facing: 'ne' });
    expect(poseOf(is('idle'), board)).toMatchObject({ action: 'idle', facing: 'sw' });
    expect(poseOf(is('waiting'), board)).toMatchObject({ action: 'raise', facing: 'sw' });
  });
});

describe('the whiteboard', () => {
  it('counts the tasks by how far they are', () => {
    const tasks = ['todo', 'ready', 'in_progress', 'blocked', 'review', 'done', 'cancelled'] as const;
    expect(workOf(tasks.map(status => ({ status })))).toEqual({ todo: 2, doing: 3, done: 1 });
  });
});

describe('the wheel', () => {
  const turn = (deltaY: number, more = {}) => ({ deltaY, deltaMode: 0, zoom: false, ...more });

  it('steps once for a notch, then rests however much more it turns', () => {
    const wheel = new Wheel();
    const steps = Array.from({ length: 60 }, (_, i) => wheel.turn(turn(30), i * 16)).filter(Boolean);
    // About a second of a trackpad
    expect(steps).toEqual(['down', 'down', 'down']);
  });

  it('counts lines and pinches, and starts again when turned back', () => {
    expect(new Wheel().turn(turn(-3, { deltaMode: 1 }), 0)).toBe('up');
    expect(new Wheel().turn(turn(8, { zoom: true }), 0)).toBe('down');
    const wheel = new Wheel();
    expect([wheel.turn(turn(50), 0), wheel.turn(turn(-50), 1), wheel.turn(turn(-20), 2)]).toEqual([
      undefined,
      undefined,
      'up',
    ]);
  });
});

describe('the stack', () => {
  it('stands the lobby on the street, with the basement below it', () => {
    const { bases, top, height } = stack(5, 2);
    expect(bases).toEqual([-2 * STOREY, -STOREY, 0, STOREY, 2 * STOREY]);
    expect(top).toBeLessThan(bases[0]!);
    expect(top + height).toBeGreaterThan(bases.at(-1)!);
  });

  it('lights a window per person, those at work first, as far as there are windows', () => {
    const people = Array.from({ length: WINDOWS + 4 }, (_, i) => worker(`w${i}`, 'a', { status: i < 12 ? 'idle' : 'working' }));
    const floor = floorById(build({ projects: [project('a', 1)], workers: people }), 'project-a')!;
    const { lights, look } = storeyOf(floor);
    expect(look).toBe('storey');
    expect(lights).toHaveLength(WINDOWS);
    expect(lights.slice(0, 3)).toEqual(['working', 'working', 'idle']);
  });
});

describe('the meters', () => {
  const used = (share: number | undefined) =>
    ({ budget: { limit: {}, spent: share === undefined ? [] : [{ scope: 'project tokens', used: share * 100, limit: 100 }] } }) as unknown as Usage;
  const frames = (share: number | undefined, more: Partial<Project> = {}) =>
    metersOf([{ ...project('a', 1), ...more }], new Map([['a', used(share)]])).map(m => m.frame);

  it('light up with the budget used, amber when it is near and red when it is gone', () => {
    expect([undefined, 0, 0.3, 0.5, 0.79, 0.8, 1, 3].flatMap(s => frames(s))).toEqual([
      'meter', 'meter-ok-0', 'meter-ok-1', 'meter-ok-2', 'meter-ok-3', 'meter-near', 'meter-full', 'meter-full',
    ]);
    // The office may warn sooner
    expect(frames(0.5, { budget: { tokens: 100, warned: true } })).toEqual(['meter-near']);
    // Not known yet
    expect(metersOf([project('a', 1)], new Map()).map(m => m.frame)).toEqual(['meter']);
  });

  it('go by the limit that runs out first', () => {
    const usage = { budget: { limit: {}, spent: [{ scope: 'project tokens', used: 1, limit: 100 }, { scope: 'worker tokens', used: 100, limit: 100 }] } };
    expect(metersOf([project('a', 1)], new Map([['a', usage as unknown as Usage]]))[0]?.level).toBe('full');
  });

  it('keep those that run out when not all fit, in the order of the floors', () => {
    const projects = Array.from({ length: 14 }, (_, i) => project(`p${i}`, 1));
    const meters = metersOf(projects, new Map([['p12', used(1)], ['p3', used(0.9)]]));
    expect(meters).toHaveLength(ROWS.meters.most);
    expect(meters.map(m => m.project)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p12']);
    expect(hungOn('meters', { tray: 0, thinking: false, note: false, undeliverable: 0, plaques: 3, meters })[9]).toEqual({ frame: 'meter-full', opens: 'meters:p12' });
  });
});

describe('the boxes in the archive', () => {
  const at = (n: number, status: Project['status'] = 'archived') => ({
    ...project(`p${n}`, 1, status),
    name: `Project ${n}`,
    updatedAt: new Date(Date.UTC(2026, 0, n + 1)).toISOString(),
  });

  it('are one per archived project, the last one first', () => {
    const projects = [at(1), at(3), at(2), at(4, 'completed')];
    expect(archivedOf(projects).map(p => p.id)).toEqual(['p3', 'p2', 'p1']);
    expect(cratesOf(projects)[0]).toEqual({ opens: 'crates:p3', name: 'Project 3', frame: 'crate' });
  });

  it('are the last ones archived when not all fit', () => {
    const crates = cratesOf(Array.from({ length: 25 }, (_, n) => at(n)));
    expect(crates).toHaveLength(ROWS.crates.most);
    expect(crates.at(-1)).toMatchObject({ opens: 'crates:p7' });
  });
});

describe('the benches', () => {
  const task = (at: number, outcome: 'passed' | 'failed' | 'not_run', fields: Partial<Task> = {}, required = true) =>
    ({
      id: `T${at}`,
      status: 'review',
      checkRun: { at: `2026-01-0${at}`, bounces: 0, results: [{ id: 'tests', command: 'npm test', required, outcome }] },
      ...fields,
    }) as unknown as Task;

  it('say how the last checks went, unless a task still fails', () => {
    expect(verdictOf([{ status: 'todo' } as Task])).toBe('none');
    expect(verdictOf([task(1, 'not_run'), task(2, 'passed')])).toBe('passed');
    expect(verdictOf([task(1, 'passed'), task(2, 'not_run')])).toBe('unsure');
    expect(verdictOf([task(1, 'failed', {}, false)])).toBe('unsure');
    expect(verdictOf([task(1, 'failed'), task(2, 'passed')])).toBe('failed');
    expect(verdictOf([task(1, 'failed', { status: 'cancelled' }), task(2, 'passed')])).toBe('passed');
    expect(checkedOf([task(1, 'passed'), task(2, 'passed')]).map(t => t.id)).toEqual(['T2', 'T1']);
  });

  it('keep those with something that fails when not all fit, then those with checks', () => {
    const projects = Array.from({ length: 15 }, (_, i) => project(`p${i}`, 1));
    const tasks = new Map([['p14', [task(1, 'failed')]], ['p13', [task(1, 'passed')]]]);
    const benches = benchesOf(projects, tasks);
    expect(benches).toHaveLength(ROWS.benches.most);
    expect(benches.slice(-2)).toMatchObject([
      { opens: 'benches:p13', frame: 'test-passed' },
      { opens: 'benches:p14', frame: 'test-failed' },
    ]);
    const passed = new Map(projects.map((p, i) => [p.id, [task(1, i === 14 ? 'failed' : 'passed')]]));
    expect(benchesOf(projects, passed).at(-1)).toMatchObject({ opens: 'benches:p14' });
  });

  it("don't look unchecked when the tasks can't be loaded", () => {
    const benches = benchesOf([project('p1', 1), project('p2', 2)], new Map(), new Map([['p1', new Error('down')]]));
    expect(benches).toMatchObject([{ frame: 'test-unsure', name: expect.stringContaining("can't be loaded") }, { frame: 'test-none' }]);
  });
});

describe('the shelves of the library', () => {
  it('have a book per playbook, and a binder per project with notes, as far as they fit', () => {
    const playbooks = Array.from({ length: 30 }, (_, i) => ({ id: `b${i}`, title: `Book ${i}` }) as Playbook);
    expect(booksOf(playbooks)).toHaveLength(ROWS.playbooks.most);
    expect(booksOf(playbooks)[4]).toEqual({ opens: 'playbooks:b4', name: 'Book 4', frame: 'book-1' });

    const projects = [project('a', 1), project('b', 1), project('c', 1)];
    const notes = new Map([['a', []], ['b', [{ id: 'w1' } as Notes]]]);
    expect(bindersOf(projects, notes).map(b => b.opens)).toEqual(['notes:b']);
    // Not the same as no notes
    const binders = bindersOf(projects, notes, new Map([['c', new Error('down')]]));
    expect(binders).toMatchObject([{ opens: 'notes:b' }, { opens: 'notes:c', name: expect.stringContaining("can't be loaded") }]);
  });
});

describe('the racks', () => {
  const backend = (id: string) => ({ id }) as Backend;
  const status = (backends: Record<string, number>, ...down: string[]) =>
    ({ scheduler: { backends, faults: down.map(id => ({ backend: id, failure: { reason: 'key refused' } })) } }) as unknown as OfficeStatus;

  it('show which backend works, and which is not used and why', () => {
    expect(racksOf([backend('a'), backend('b'), backend('c')], status({ a: 0, b: 2 }, 'c'))).toEqual([
      { opens: 'racks:a', name: 'a', frame: 'rack' },
      { opens: 'racks:b', name: 'b', frame: 'rack-busy' },
      { opens: 'racks:c', name: 'c: key refused', frame: 'rack-down' },
    ]);
    expect(racksOf([backend('a')], undefined)).toMatchObject([{ frame: 'rack' }]);
  });

  it('keep those that are not used when not all fit', () => {
    const racks = racksOf(Array.from({ length: 9 }, (_, i) => backend(`b${i}`)), status({}, 'b8'));
    expect(racks).toHaveLength(ROWS.racks.most);
    expect(racks.at(-1)).toMatchObject({ opens: 'racks:b8' });
  });
});

describe('the drawers', () => {
  const position = (id: string, name: string) => ({ id, name }) as Position;
  const person = (id: string, more: Partial<Person>) => ({ id, name: id, role: 'worker', status: 'idle', ...more }) as Person;

  it('are filed by name, and ajar while someone holds the position', () => {
    const positions = [position('tester', 'QA Engineer'), position('ceo', 'Chief Executive Officer'), position('coder', 'Developer')];
    const people = [person('w1', { position: 'coder' }), person('ceo', { role: 'ceo', position: undefined })];
    expect(drawersOf(positions, people)).toEqual([
      { opens: 'drawers:ceo', name: 'Chief Executive Officer', frame: 'drawer-held' },
      { opens: 'drawers:coder', name: 'Developer', frame: 'drawer-held' },
      { opens: 'drawers:tester', name: 'QA Engineer', frame: 'drawer' },
    ]);
  });

  it('keep those that are held when not all fit', () => {
    const positions = Array.from({ length: 30 }, (_, i) => position(`p${i}`, `P${String(i).padStart(2, '0')}`));
    const drawers = drawersOf(positions, [person('w1', { position: 'p29' })]);
    expect(drawers).toHaveLength(ROWS.drawers.most);
    expect(drawers.at(-1)).toMatchObject({ opens: 'drawers:p29' });
  });
});

describe('the art', () => {
  const read = (file: string) =>
    JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../public/office', file), 'utf8'));

  it('has every part the building is drawn from', () => {
    const { frames } = read('sprites/building.json') as { frames: Record<string, unknown> };
    const lit = ['front', 'side'].flatMap(f => ['working', 'waiting', 'paused', 'idle'].map(s => `window-${f}-${s}`));
    const parts = ['storey', 'lobby', 'basement', 'roof', 'roof-person', 'outline', 'ground', 'skyline', ...lit];
    expect(Object.keys(frames)).toEqual(expect.arrayContaining(parts));
  });

  interface MapObject {
    name: string;
    type: string;
    x: number;
    y: number;
    properties: Array<{ name: string; value: string }>;
  }
  const objects = (map: string) =>
    (read(`maps/${map}.tmj`) as { layers: Array<{ objects?: MapObject[] }> }).layers.flatMap(l => l.objects ?? []);
  const places = (map: string) => objects(map).filter(o => o.type === 'place' || o.type === 'seat');

  it('has places for people on every map', () => {
    expect(places('lounge').length).toBeGreaterThanOrEqual(8);
    expect(places('penthouse')).toHaveLength(1);
    for (const { map, desks } of PROJECT_MAPS) {
      expect(places(map).slice(0, BOARD_PLACES).every(p => p.name === 'manager')).toBe(true);
      expect(places(map).filter(p => p.type === 'seat')).toHaveLength(desks);
    }
  });

  it('keeps every place where it was on a bigger floor', () => {
    const where = (map: string) => places(map).map(p => `${p.name} ${p.x},${p.y}`);
    PROJECT_MAPS.slice(1).forEach(({ map }, i) => {
      const smaller = where(PROJECT_MAPS[i]!.map);
      expect(where(map).slice(0, smaller.length)).toEqual(smaller);
    });
  });

  it('opens only what there is a panel for', () => {
    for (const floor of ['project', 'lobby', 'penthouse', 'accounting', 'hr', 'archive', 'engine', 'lab', 'library']) {
      const opens = objects(floor).flatMap(o => o.properties.filter(p => p.name === 'opens').map(p => p.value));
      const things = Object.entries(THINGS).filter(([, t]) => t.on === floor);
      expect([...new Set(opens)].sort()).toEqual(things.map(([id]) => id).sort());
    }
  });

  it('has every look of the things that change', () => {
    const { frames } = read('sprites/furniture.json') as { frames: Record<string, { footprint: unknown }> };
    const looks = [0, 1, 2, 3, 4, 5, 6, 9].flatMap(n => [
      ...framesOf({ tray: n, thinking: n > 0, note: n > 0, undeliverable: n, plaques: 0, requests: n, unready: n > 0, proposals: n, delivered: n, facts: n, routines: n === 0 ? 'none' : n > 1 ? 'stopped' : 'on' }),
    ]);
    // One is drawn in the place of the other
    for (const [name, look] of looks) expect(frames[look]?.footprint).toEqual(frames[name]!.footprint);
    expect(new Set(looks.map(([, look]) => look)).size).toBe(31);
    expect(framesOf(undefined)).toEqual(framesOf({ tray: 0, thinking: false, note: false, undeliverable: 0, plaques: 0 }));
    expect(Object.keys(frames)).toEqual(expect.arrayContaining(['plaque', 'crate', ...METER_FRAMES, ...DRAWER_FRAMES, ...RACK_FRAMES, ...BENCH_FRAMES, ...BOOK_FRAMES, ...SIGN_FRAMES]));
    for (const frame of SIGN_FRAMES) expect(frames[frame]?.footprint).toEqual(frames['sign-go-none']!.footprint);
  });

  it('says on the floor sign whether the project goes on, and how much of its budget is gone', () => {
    const used = (n: number) => ({ budget: { limit: {}, spent: [{ scope: 'project tokens', limit: 100, used: n }] } }) as unknown as Usage;
    const sign = (status: string, usage?: Usage, warned = false) => signOf({ status, budget: { warned } } as unknown as Project, usage);
    expect(sign('executing')).toBe('sign-go-none');
    expect(sign('planning', used(10))).toBe('sign-go-ok');
    // The office warned sooner than usual
    expect(sign('executing', used(10), true)).toBe('sign-go-near');
    expect(sign('paused', used(85))).toBe('sign-paused-near');
    expect(sign('paused', used(102))).toBe('sign-paused-full');
    for (const status of ['draft', 'completed', 'failed', 'cancelled', 'archived']) expect(sign(status)).toBe('sign-off-none');
    const statuses = ['executing', 'paused', 'completed'];
    expect(statuses.flatMap(s => [undefined, used(1), used(85), used(100)].map(u => sign(s, u)))).toEqual(SIGN_FRAMES);
  });

  it('has every pose, marker and part that a state asks for', () => {
    const { meta } = read('chars/worker.json') as { meta: { frameTags: Array<{ name: string }> } };
    const tags = new Set(meta.frameTags.map(t => t.name));
    const { frames } = read('sprites/furniture.json') as { frames: Record<string, unknown> };
    const missing = ['project', 'penthouse'].flatMap(map =>
      places(map).flatMap(p => {
        const facing = p.properties.find(x => x.name === 'facing')!.value as Place['facing'];
        const place = { kind: p.name === 'manager' ? 'manager' : 'worker', facing, seated: p.type === 'seat' } as const;
        return ['working', 'waiting', 'paused', 'idle', 'hired'].flatMap(status => {
          const pose = poseOf({ status } as Person, place);
          const tag = `${pose.action}-${sprite(pose.facing).drawn}`;
          return tags.has(tag) ? [] : [`${map} ${status}: ${tag}`];
        });
      })
    );
    expect(missing).toEqual([]);
    const parts = ['chair', 'chair-back', 'chair-turned', 'screen', 'note-0', 'note-1', 'note-2', 'pallet', 'box', 'mark-working-off'];
    expect(Object.keys(frames)).toEqual(expect.arrayContaining([...parts, ...MARKERS.map(m => `mark-${m}`)]));
  });
});
