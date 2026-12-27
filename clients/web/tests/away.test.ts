import type { ApiEvent, Project } from '@svanschooten/ai-office-contract';
import { describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getEvents: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
const { eventsSince, happenedIn } = await import('@/office/away');

const projects = [
  { id: 'p1', name: 'Atlas', status: 'executing' },
  { id: 'p2', name: 'Blog', status: 'completed' },
  { id: 'p3', name: 'Old', status: 'archived' },
] as Project[];
const event = (type: string, project_id: string | undefined, data: unknown, worker_id?: string) =>
  ({ seq: 1, ts: '', actor: 'system', type, data, project_id, worker_id }) as ApiEvent;
const task = (taskId: string, to: string, project = 'p1') => event('task.updated', project, { taskId, to });
const texts = (...events: ApiEvent[]) => happenedIn(events, projects).map(h => `${h.kind}: ${h.text}`);

describe('what happened while the user was away', () => {
  it('counts a task by how it ended, once', () => {
    expect(texts(task('a', 'done'), task('b', 'done'), task('b', 'in_progress'), task('a', 'done'))).toEqual(['finished: Atlas: 1 task done']);
    expect(texts(task('a', 'review'))).toEqual([]);
  });

  it('tells of projects by their last state, and leads to the floors there are', () => {
    const to = (id: string, state: string) => event('project.status_changed', id, { to: state });
    const happened = happenedIn([to('p1', 'failed'), to('p1', 'executing'), to('p2', 'completed'), to('p3', 'failed'), to('p9', 'completed')], projects);
    expect(happened).toEqual([
      { kind: 'finished', text: 'Blog is completed', completed: 'p2', to: { floor: 'project-p2' } },
      { kind: 'finished', text: 'A project that is gone is completed' },
      { kind: 'failed', text: 'Old failed' },
    ]);
  });

  it('tells of what went wrong, less what is right again', () => {
    expect(
      texts(
        event('message.failed', 'p1', { dead: true }),
        event('message.failed', 'p1', { reason: 'again later' }),
        event('budget.exceeded', 'p1', {}),
        event('backend.unavailable', undefined, { backend: 'a', reason: 'no credit' }),
        event('backend.unavailable', undefined, { backend: 'b', reason: 'x' }),
        event('backend.resumed', undefined, { backend: 'b' })
      )
    ).toEqual(['failed: Atlas used up its budget', 'failed: a can’t be used: no credit', 'failed: A message could not be delivered']);
  });

  it('leads to the one message that could not be delivered, or to all of them', () => {
    const lost = (messageId: string) => event('message.failed', 'p1', { dead: true, messageId });
    expect(happenedIn([lost('a')], projects)[0]!.to).toEqual({ floor: 'lobby', message: 'a' });
    expect(happenedIn([lost('a'), lost('b')], projects)[0]!.to).toEqual({ floor: 'lobby', thing: 'mail' });
  });

  it('names who came and went, a few of them', () => {
    const hired = (n: number) => Array.from({ length: n }, (_, i) => event('worker.hired', 'p1', { name: `W${i}` }, `w${i}`));
    expect(texts(...hired(1), event('worker.terminated', 'p1', { name: 'Bo' }, 'x'))).toEqual(['people: W0 was hired', 'people: Bo left']);
    expect(texts(...hired(6))).toEqual(['people: W0, W1, W2 and 3 others were hired']);
  });
});

describe('what is read of the events', () => {
  /** A daemon with these events. */
  const log = (all: ApiEvent[]) =>
    api.getEvents.mockReset().mockImplementation(async (q: { since: number; cursor?: string; limit?: number; last?: number; types: string }) => {
      const found = all.filter(e => e.seq > Number(q.cursor ?? q.since) && q.types.split(',').includes(e.type));
      if (q.last !== undefined) return { items: found.slice(-q.last) };
      const items = found.slice(0, q.limit);
      return { items, ...(found.length > items.length ? { nextCursor: String(items.at(-1)!.seq) } : {}) };
    });
  const steps = (n: number) => Array.from({ length: n }, (_, i) => ({ ...task(`t${i % 5}`, 'in_progress'), seq: i + 1 }));

  it('is all of them, after the last one seen', async () => {
    log(steps(300));
    const { events, more } = await eventsSince(100);
    expect([events.length, events[0]!.seq, more]).toEqual([200, 101, false]);
  });

  it('is also how it ended, when there are too many', async () => {
    const late = [
      { ...event('backend.unavailable', undefined, { backend: 'a', reason: 'down' }), seq: 3001 },
      { ...event('project.status_changed', 'p2', { to: 'completed' }), seq: 3002 },
    ];
    log([...steps(3000), ...late]);
    const { events, more } = await eventsSince(0);
    expect(more).toBe(true);
    expect(events.map(e => e.seq)).toEqual([...new Set(events.map(e => e.seq))].sort((a, b) => a - b));
    expect(texts(...events)).toEqual(['finished: Blog is completed', 'failed: a can’t be used: down']);
  });
});
