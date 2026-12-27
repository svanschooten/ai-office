import type { ApiEvent, Project, SnapshotWorker } from '@svanschooten/ai-office-contract';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/api/client', () => ({ api: {} }));
const { CatchUp } = await import('@/api/live');
import { Breaks, REST_AFTER, isBare, reactionTo, takesAir } from '@/office/behaviour';
import { toolIcon } from '@/office/bubbles';
import { buildingOf, floorById, moves, personById } from '@/office/model';
import { Walkable } from '@/office/path';
import { poseOf } from '@/office/poses';

const event = (type: string, data: object, worker_id?: string) => ({ type, data, worker_id, seq: 1, ts: '' }) as ApiEvent;

describe('a break', () => {
  const idle = { id: 'a', status: 'idle' };
  const at = (now: number, breaks: Breaks, status = 'idle') => [...breaks.update({ workers: [{ ...idle, status }], projects: [] }, now, [])];

  it('begins after a minute of nothing to do, and starts over after work', () => {
    const breaks = new Breaks();
    expect(at(0, breaks, 'working')).toEqual([]);
    expect(at(1000, breaks)).toEqual([]);
    expect(at(1000 + REST_AFTER - 1, breaks)).toEqual([]);
    expect(at(1000 + REST_AFTER, breaks)).toEqual(['a']);
    expect(at(2000 + REST_AFTER, breaks, 'working')).toEqual([]);
    expect(at(3000 + REST_AFTER, breaks)).toEqual([]);
  });

  it('has begun already for those idle when the page opens, less who just worked', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    const events = [{ ...event('turn.finished', {}, 'b'), ts: '2026-01-01T11:59:30Z' }];
    const resting = new Breaks().update({ workers: [idle, { id: 'b', status: 'idle' }], projects: [] }, now, events);
    expect([...resting]).toEqual(['a']);
  });

  it('waits for the events that tell since when someone is idle', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    const breaks = new Breaks();
    const workers = [idle, { id: 'b', status: 'idle' }, { id: 'c', status: 'working' }];
    expect(breaks.update({ workers, projects: [] }, now, undefined).size).toBe(0);
    workers[2]!.status = 'idle';
    expect(breaks.update({ workers, projects: [] }, now + 100, undefined).size).toBe(0);
    const events = [{ ...event('turn.finished', {}, 'b'), ts: '2026-01-01T11:59:30Z' }];
    // It saw the third stop itself
    expect([...breaks.update({ workers, projects: [] }, now + 200, events)]).toEqual(['a']);
    expect([...breaks.update({ workers, projects: [] }, now + 30_000, events)]).toEqual(['a', 'b']);
  });

  it('is not counted from before the team left the meeting table', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    const workers = [{ ...idle, projectId: 'p' }];
    const at = (breaks: Breaks, status: Project['status'], after: number, events: ApiEvent[] = []) =>
      breaks.update({ workers, projects: [{ id: 'p', status }] }, now + after, events).size;
    const breaks = new Breaks();
    expect(at(breaks, 'awaiting_plan_approval', 0)).toBe(0);
    expect(at(breaks, 'awaiting_plan_approval', 10 * REST_AFTER)).toBe(0);
    expect(at(breaks, 'executing', 10 * REST_AFTER + 1)).toBe(0);
    expect(at(breaks, 'executing', 11 * REST_AFTER + 1)).toBe(1);
    // Nor when the page opens just after that
    const left = { ...event('project.status_changed', { from: 'awaiting_plan_approval', to: 'executing' }), project_id: 'p', ts: '2026-01-01T11:59:30Z' };
    expect(at(new Breaks(), 'executing', 0, [left])).toBe(0);
    expect(at(new Breaks(), 'executing', 0, [{ ...left, project_id: 'q' }])).toBe(1);
  });

  const office = (status: Project['status'], more: Partial<SnapshotWorker> = {}, outside: string[] = []) =>
    buildingOf(
      {
        projects: [{ id: 'p', name: 'P', status, createdAt: '2026-01-01' } as Project],
        workers: [
          { id: 'w', name: 'W', role: 'worker', status: 'idle', projectId: 'p', ...more },
          { id: 'm', name: 'M', role: 'project_manager', status: 'idle', projectId: 'p' },
        ] as SnapshotWorker[],
        resting: new Set(['w', 'm']),
        outside: new Set(outside),
      },
      { admin: true }
    );
  const ids = (building: ReturnType<typeof office>, floor: string) => ({
    people: floorById(building, floor)!.people.map(p => p.id),
    away: floorById(building, floor)!.away.map(p => p.id),
  });

  it('is in the lounge, for workers; their floor still knows them', () => {
    const building = office('executing');
    expect(ids(building, 'project-p')).toEqual({ people: ['m'], away: ['w'] });
    expect(ids(building, 'lounge')).toEqual({ people: ['w'], away: [] });
    expect(building.people).toHaveLength(2);
    expect(personById(building, 'w')?.project?.id).toBe('p');
  });

  it('is on the roof for one in three, others each day', () => {
    const day = (n: number) => new Date(2026, 0, n);
    const out = (n: number) => Array.from({ length: 90 }, (_, i) => `worker-${i}`).filter(id => takesAir(id, day(n)));
    for (const n of [1, 2, 3]) expect(out(n).length).toBeGreaterThan(15);
    expect(new Set([...out(1), ...out(2), ...out(3)]).size).toBe(90);
    // Also into the next month
    expect(new Set([...out(30), ...out(31), ...out(32)]).size).toBe(90);
    // The whole day the same ones
    expect(takesAir('w', new Date(2026, 0, 5, 0, 1))).toBe(takesAir('w', new Date(2026, 0, 5, 23, 59)));

    const building = office('executing', {}, ['w', 'm']);
    expect(ids(building, 'roof').people).toEqual(['w']);
    expect(ids(building, 'lounge').people).toEqual([]);
    expect(ids(building, 'project-p')).toEqual({ people: ['m'], away: ['w'] });
    expect(ids(office('executing', { status: 'working' }, ['w']), 'roof').people).toEqual([]);
  });

  it('ends with work, and waits while the team is at the meeting table', () => {
    expect(ids(office('executing', { status: 'working' }), 'project-p').away).toEqual([]);
    for (const status of ['planning', 'awaiting_plan_approval'] as const) {
      expect(ids(office(status), 'project-p').away).toEqual([]);
    }
  });

  it('is on a sofa, at a game or with a mug, unless they are not idle', () => {
    const pose = (rest: 'sit' | 'mug' | 'play', status = 'idle') =>
      poseOf({ status } as Parameters<typeof poseOf>[0], { kind: 'worker', facing: 'sw', seated: false, rest }).action;
    expect([pose('sit'), pose('mug'), pose('play')]).toEqual(['sit', 'mug', 'write']);
    expect([pose('sit', 'paused'), pose('mug', 'paused')]).toEqual(['sit', 'idle']);
  });
});

describe('what an event looks like', () => {
  const here = new Set(['a', 'b']);
  const sent = (from: string, to: string) => reactionTo(event('message.sent', { messageId: 'm', from, to, subject: 'S' }), here);

  it('is a visit on the same floor, and a letter otherwise', () => {
    expect(sent('worker:a', 'worker:b')).toEqual({ kind: 'visit', from: 'a', to: 'b', text: 'S', message: 'm' });
    expect(sent('worker:a', 'user')).toEqual({ kind: 'letter', from: 'a' });
    expect(sent('ceo', 'worker:b')).toEqual({ kind: 'letter', to: 'b' });
    expect(sent('worker:elsewhere', 'ceo')).toBeUndefined();
    expect(sent('worker:a', 'worker:a')).toBeUndefined();
  });

  it('is a tool over who used it', () => {
    const call = (who: string, ok: boolean) => reactionTo(event('tool.call', { tool: 'read_file', ok }, who), here);
    expect(call('a', false)).toEqual({ kind: 'tool', who: 'a', tool: 'read_file', ok: false });
    expect(call('elsewhere', true)).toBeUndefined();
    expect(toolIcon('read_file')).not.toBe(toolIcon('some_mcp_tool'));
  });

  it('is nothing for the rest', () => {
    expect(reactionTo(event('turn.started', {}, 'a'), here)).toBeUndefined();
    expect(reactionTo(event('message.sent', {}), here)).toBeUndefined();
  });

  it('knows a subject that tells nothing', () => {
    expect(['', 'Note', 'Re: Note', 'Question from Ada'].every(isBare)).toBe(true);
    expect(['Task 3: Note', 'Notes on the port', 'Status report'].some(isBare)).toBe(false);
  });
});

describe('events after a reconnect', () => {
  it('are new once those missed have come', () => {
    const caught = new CatchUp(0);
    expect([10, 20, 400].map(t => caught.isNew(t))).toEqual([false, false, false]);
    expect(caught.isNew(1500)).toBe(true);
    expect(caught.isNew(1510)).toBe(true);
  });

  it('are new after a while in an office that is never quiet', () => {
    const caught = new CatchUp(0);
    const seen = Array.from({ length: 12 }, (_, i) => caught.isNew((i + 1) * 500));
    expect(seen.indexOf(true)).toBe(9);
  });
});

describe('the notes on the whiteboard', () => {
  it('move from column to column, but new ones do not', () => {
    const work = (todo: number, doing: number, done: number) => ({ todo, doing, done });
    expect(moves(work(2, 0, 0), work(1, 1, 0))).toEqual([{ from: 0, to: 1 }]);
    expect(moves(work(0, 1, 0), work(0, 0, 1))).toEqual([{ from: 1, to: 2 }]);
    expect(moves(work(1, 0, 0), work(3, 0, 0))).toEqual([]);
    expect(moves(work(1, 1, 0), work(0, 1, 1))).toEqual([{ from: 0, to: 2 }]);
  });
});

describe('the way across a floor', () => {
  it('goes around things, with few corners', () => {
    const floor = new Walkable(6, 6, [{ x: 2, y: 0, w: 1, d: 4 }]);
    const way = floor.path({ x: 0.75, y: 0.75 }, { x: 4.75, y: 0.75 })!;
    expect(way[0]).toEqual({ x: 0.75, y: 0.75 });
    expect(way.at(-1)).toEqual({ x: 4.75, y: 0.75 });
    expect(Math.max(...way.map(p => p.y))).toBeGreaterThan(4);
    expect(way).toHaveLength(4);
  });

  it('is none when things are in between, or nothing is free', () => {
    expect(new Walkable(6, 6, [{ x: 2, y: 0, w: 1, d: 6 }]).path({ x: 1, y: 1 }, { x: 5, y: 1 })).toBeUndefined();
    const full = new Walkable(2, 2, [{ x: 0, y: 0, w: 2, d: 2 }]);
    expect(full.path({ x: 0, y: 0 }, { x: 1, y: 1 })).toBeUndefined();
    expect(full.beside({ x: 1, y: 1 })).toBeUndefined();
  });

  const read = (file: string) =>
    JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../public/office', file), 'utf8'));
  it.each(['project', 'project-16', 'project-22', 'lobby', 'penthouse', 'lounge', 'roof'])('leads from the elevator to every place: %s', name => {
    const { frames } = read('sprites/furniture.json');
    const map = read(`maps/${name}.tmj`);
    const objects = (
      map.layers.find((l: { name: string }) => l.name === 'objects').objects as Array<{
        name: string; type: string; x: number; y: number; properties: Array<{ name: string; value: string }>;
      }>
    ).map(o => ({
      ...o,
      x: o.x / map.tileheight,
      y: o.y / map.tileheight,
      ...frames[o.properties.find(p => p.name === 'sprite')?.value ?? '']?.footprint,
    }));
    const onWall = ['whiteboard', 'elevator', 'directory', 'front door', 'floor sign'];
    const floor = new Walkable(map.width, map.height, objects.filter(o => 'w' in o && !onWall.includes(o.name)) as never);
    const door = objects.find(o => o.type === 'door')!;
    const places = objects.filter(o => ['place', 'seat', 'meeting', 'entrance'].includes(o.type));
    expect(places.length).toBeGreaterThan(name === 'lobby' || name === 'penthouse' ? 0 : 7);
    expect(places.filter(p => floor.path(door, p) === undefined)).toEqual([]);
    if (name.startsWith('project')) expect(objects.filter(o => o.type === 'meeting')).toHaveLength(8);
  });
});
