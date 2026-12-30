import type { ApiEvent } from '@svanschooten/ai-office-contract';
import { describe, expect, it } from 'vitest';
import { keys, staleAfter } from '@/api/keys';

const event = (type: string, project_id?: string, actor = 'worker:w1'): ApiEvent =>
  ({ seq: 1, ts: '', type, actor, data: {}, ...(project_id ? { project_id } : {}) }) as ApiEvent;

const keysOf = (type: string, project?: string) =>
  staleAfter(event(type, project)).map(s => ({ key: s.queryKey, exact: s.exact === true }));

describe('staleAfter', () => {
  it('reads the calls that wait anew, which are under the inbox, when a connection says something', () => {
    expect(staleAfter(event('connection.call', 'p1')).map(s => s.queryKey)).toContainEqual(keys.inbox);
    expect(keys.connectionCalls.slice(0, keys.inbox.length)).toEqual([...keys.inbox]);
  });

  it('refreshes the tasks of the project a task event is about, and what holds them', () => {
    expect(keysOf('task.updated', 'p1')).toEqual([
      { key: keys.tasks('p1'), exact: true },
      { key: keys.checkpoints('p1'), exact: true },
    ]);
  });

  it('refreshes all projects when it does not say which', () => {
    expect(keysOf('task.updated')).toEqual([{ key: keys.projects, exact: false }]);
  });

  it('refreshes the inbox and the threads on a message', () => {
    expect(keysOf('message.sent', 'p1')).toEqual([
      { key: keys.inbox, exact: false },
      { key: keys.mail, exact: false },
      { key: keys.threads('p1'), exact: false },
    ]);
  });

  it('refreshes the chats of the workers a message went between', () => {
    const sent = (from: string, to: string) =>
      staleAfter({ ...event('message.sent'), data: { from, to } } as ApiEvent).filter(s => s.queryKey[0] === 'workers');
    expect(sent('user', 'worker:w1')).toEqual([{ queryKey: keys.chat('w1'), exact: true }]);
    expect(sent('worker:w1', 'worker:w2')).toHaveLength(2);
    expect(sent('ceo', 'user')).toEqual([{ queryKey: keys.chat('ceo'), exact: true }]);
  });

  it("refreshes a worker's chat when its turn starts, and its history too when it ends", () => {
    const turn = (type: string) => staleAfter({ ...event(type), worker_id: 'w1' } as ApiEvent);
    const chat = { queryKey: keys.chat('w1'), exact: true };
    expect(turn('turn.started')).toContainEqual(chat);
    expect(turn('turn.started')).not.toContainEqual({ queryKey: keys.history('w1') });
    expect(turn('turn.finished')).toEqual(expect.arrayContaining([chat, { queryKey: keys.history('w1') }]));
  });

  it('refreshes the memory and the inbox on a memory event, and the memory with the settings', () => {
    const memory = { key: keys.memory, exact: false };
    expect(keysOf('memory.proposed')).toEqual([memory, { key: keys.inbox, exact: false }]);
    expect(keysOf('config.reloaded')).toContainEqual(memory);
  });

  it('refreshes the lessons, and the inbox that names drafts, on a lesson event', () => {
    expect(keysOf('lesson.approved', 'p1')).toEqual([
      { key: keys.lessons, exact: false },
      { key: keys.inbox, exact: false },
    ]);
    const lessons = { key: keys.lessons, exact: false };
    expect(keysOf('project.deleted', 'p1')).toContainEqual(lessons);
    expect(keysOf('project.created', 'p1')).not.toContainEqual(lessons);
  });

  it('refreshes the workers on a worker event', () => {
    expect(keysOf('worker.status_changed', 'p1')).toContainEqual({ key: keys.snapshot, exact: true });
  });

  it('refreshes the project list alone on a project event, not every project', () => {
    const stale = keysOf('project.status_changed', 'p1');
    expect(stale).toContainEqual({ key: keys.projects, exact: true });
    expect(stale).toContainEqual({ key: keys.project('p1'), exact: false });
    expect(stale).not.toContainEqual({ key: keys.projects, exact: false });
  });

  it("refreshes a project's record, not its board or messages, on a budget event", () => {
    expect(keysOf('budget.warning', 'p1')).toEqual([
      { key: keys.usage, exact: false },
      // Its project says whether the office warned
      { key: keys.snapshot, exact: true },
      { key: keys.project('p1'), exact: true },
    ]);
  });

  it('refreshes what one project used after its model call, not that of every project', () => {
    expect(keysOf('llm.call', 'p1')).toEqual([
      { key: keys.usageOf(undefined), exact: true },
      { key: keys.usageOf('p1'), exact: true },
    ]);
    expect(keysOf('llm.call')).toEqual([{ key: keys.usage, exact: false }]);
    expect(keysOf('project.updated', 'p1')).toContainEqual({ key: keys.usageOf('p1'), exact: true });
    expect(keysOf('config.updated')).toContainEqual({ key: keys.usage, exact: false });
  });

  it('leaves the snapshot alone when a turn starts, and refreshes it when it ends', () => {
    expect(keysOf('turn.started')).toEqual([{ key: keys.status, exact: true }]);
    expect(keysOf('turn.finished')).toContainEqual({ key: keys.snapshot, exact: true });
  });

  it("refreshes the snapshot when the CEO's turn starts: its state is in it", () => {
    expect(staleAfter(event('turn.started', 'p1', 'ceo'))).toContainEqual({
      queryKey: keys.snapshot,
      exact: true,
    });
  });

  it('refreshes the office when the CEO moved to another model', () => {
    const changed = (file: string) =>
      staleAfter({ ...event('config.updated'), data: { file } } as ApiEvent);
    const snapshot = { queryKey: keys.snapshot, exact: true };
    expect(changed('ceo.yaml')).toContainEqual(snapshot);
    expect(changed('ceo.yaml')).toContainEqual({ queryKey: keys.status, exact: true });
    expect(changed('config.yaml')).not.toContainEqual(snapshot);
  });

  it('refreshes nothing for its own audit records', () => {
    expect(staleAfter(event('api.mutation'))).toEqual([]);
  });

  it('refreshes the settings pages when a file changes', () => {
    const stale = staleAfter(event('config.updated'));
    expect(stale).toContainEqual({ queryKey: ['config'] });
  });

  it("leaves the daemon's settings schema alone when a file changes", () => {
    // Prefix matching: ['config'] would refresh any key under it
    expect(keys.settingsSchema[0]).not.toBe('config');
  });

  it('refreshes the settings and the office once it restarted', () => {
    expect(staleAfter(event('office.restarted'))).toEqual(
      expect.arrayContaining([{ queryKey: ['config'] }, { queryKey: keys.status, exact: true }])
    );
    expect(staleAfter(event('office.restarting'))).toEqual([
      { queryKey: keys.status, exact: true },
    ]);
  });
});
