import type { ApiEvent } from '@ai-office/contract';
import { describe, expect, it } from 'vitest';
import { keys, staleAfter } from '@/api/keys';

const event = (type: string, project_id?: string): ApiEvent =>
  ({ seq: 1, ts: '', type, actor: 'ceo', data: {}, ...(project_id ? { project_id } : {}) }) as ApiEvent;

describe('staleAfter', () => {
  it('refreshes the tasks of the project a task event is about', () => {
    expect(staleAfter(event('task.updated', 'p1'))).toEqual([keys.tasks('p1')]);
  });

  it('refreshes all projects when it does not say which', () => {
    expect(staleAfter(event('task.updated'))).toEqual([keys.projects]);
  });

  it('refreshes the inbox and the threads on a message', () => {
    expect(staleAfter(event('message.sent', 'p1'))).toEqual([keys.inbox, keys.threads('p1')]);
  });

  it('refreshes the workers on a worker event', () => {
    expect(staleAfter(event('worker.status_changed', 'p1'))).toContainEqual(keys.snapshot);
  });

  it('refreshes nothing for its own audit records', () => {
    expect(staleAfter(event('api.mutation'))).toEqual([]);
  });
});
