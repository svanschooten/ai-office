import type { CeoState, InboxItem, Project, SnapshotWorker, StaffRequest } from '@ai-office/contract';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildingOf, floorById, nextFloor, type OfficeData, type Person } from '@/office/model';
import { outfitOf, placePeople, type Place } from '@/office/seats';
import { Wheel } from '@/office/wheel';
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
        { id: 'm1', senderName: 'Ada', text: `Which port?\nMore`, projectId: 'a' } as InboxItem,
        { id: 'm2', senderName: 'CEO', text: 'x'.repeat(200) } as InboxItem,
      ],
    });
    const texts = (id: string) => floorById(building, id)?.waiting.map(w => w.text);
    expect(texts('project-a')).toEqual(['A: team to approve', 'Ada: Which port?']);
    expect(texts('project-b')).toEqual(['B: plan to approve', '2 × tester requested']);
    expect(texts('penthouse')).toHaveLength(5);
    expect(texts('penthouse')!.every(t => t.length < 100)).toBe(true);
  });

  it('locks the admin floors for other tokens', () => {
    const access = (admin: boolean) =>
      Object.fromEntries(build({}, admin).floors.map(f => [f.kind, f.access]));
    expect(access(false)).toMatchObject({ hr: 'locked', archive: 'locked', engine: 'locked', lobby: 'open' });
    expect(access(true)).toMatchObject({ hr: 'soon', archive: 'soon', engine: 'soon', lobby: 'open' });
  });
});

describe('the elevator', () => {
  const building = build({ projects: [project('a', 1), project('b', 2)] });
  const next = (from: string | undefined, up: boolean) => nextFloor(building, from, up)?.id;

  it('passes the floors that can not be visited', () => {
    expect(next('project-b', true)).toBe('penthouse');
    expect(next('project-a', true)).toBe('project-b');
    expect(next('project-a', false)).toBe('lounge');
  });

  it('stops at the ends, and starts in the lobby', () => {
    expect(next('penthouse', true)).toBeUndefined();
    expect(next('lobby', false)).toBeUndefined();
    expect(next(undefined, true)).toBe('lobby');
  });
});

describe('places on a floor', () => {
  const place = (kind: Place['kind'], x: number): Place => ({ kind, x, y: 0, facing: 'se' });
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

  it('gives a worker the same outfit every time', () => {
    expect(outfitOf('worker-1', 3)).toBe(outfitOf('worker-1', 3));
    expect(new Set(Array.from({ length: 30 }, (_, i) => outfitOf(`worker-${i}`, 3))).size).toBe(3);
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

describe('the art', () => {
  const read = (file: string) =>
    JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../public/office', file), 'utf8'));

  it('has every part the building is drawn from', () => {
    const { frames } = read('sprites/building.json') as { frames: Record<string, unknown> };
    const lit = ['front', 'side'].flatMap(f => ['working', 'waiting', 'paused', 'idle'].map(s => `window-${f}-${s}`));
    const parts = ['storey', 'lobby', 'basement', 'roof', 'scaffold', 'outline', 'ground', 'skyline', ...lit];
    expect(Object.keys(frames)).toEqual(expect.arrayContaining(parts));
  });

  it('has places for people on every map', () => {
    for (const map of ['project', 'room']) {
      const { layers } = read(`maps/${map}.tmj`) as { layers: Array<{ objects?: Array<{ type: string }> }> };
      expect(layers.flatMap(l => l.objects ?? []).filter(o => o.type === 'place').length).toBeGreaterThanOrEqual(8);
    }
  });
});
