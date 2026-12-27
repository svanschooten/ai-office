import { describe, expect, it, vi } from 'vitest';
import type { Task, TaskBoard } from '@svanschooten/ai-office-core/tasks';
import { createTaskTools } from '../../../src/agents/worker/task-tools';

/** A board holding one task, T1, in the given status. */
function boardWith(status: Task['status']) {
  const task = {
    id: 'T1',
    projectId: 'p1',
    title: 'poem',
    description: 'Write a poem',
    definitionOfDone: 'A poem',
    status,
    owner: 'worker-ada',
    dependsOn: [],
  } as unknown as Task;
  return {
    list: vi.fn(async () => [task]),
    update: vi.fn(async () => ({ ...task, status: 'done' })),
    writtenFor: vi.fn(() => []),
  } as unknown as TaskBoard & { update: ReturnType<typeof vi.fn> };
}

function taskUpdate(board: TaskBoard) {
  const tools = createTaskTools({
    config: { id: 'worker-lead', name: 'Lea', current_project: 'p1' },
    board: () => board,
    templates: {} as never,
  });
  return tools.task_update() as unknown as {
    execute: (input: object) => Promise<{ result: string }>;
  };
}

describe('task_update', () => {
  it('says so when a task is already in the status it is given', async () => {
    for (const status of ['done', 'cancelled'] as const) {
      const board = boardWith(status);
      const { result } = await taskUpdate(board).execute({
        task_id: 'T1',
        status,
      });
      expect(result).toBe(
        `T1 was already ${status}: nothing changed. A ${status} task needs nothing more; task_list shows what still waits for you.`
      );
      expect(board.update).not.toHaveBeenCalled();
    }
  });

  it('accepts a task in review as before', async () => {
    const board = boardWith('review');
    const { result } = await taskUpdate(board).execute({
      task_id: 'T1',
      status: 'done',
    });
    expect(board.update).toHaveBeenCalledOnce();
    expect(result).toContain('T1 [done] poem');
  });
});
