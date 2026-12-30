/**
 * The board when a project's files go back to a save point (ADR-029): "done"
 * would be wrong for work that is gone.
 */
import type { TaskReturn } from '@svanschooten/ai-office-core/save-points';
import {
  noteForModel,
  type Task,
  type TaskStatus,
} from '@svanschooten/ai-office-core/tasks';
import type { TaskAt } from '../../store/repositories/save-points';

/**
 * Statuses that come back with the work. Not `blocked`: the message it waited
 * for was dealt with long ago.
 */
const COME_BACK: readonly TaskStatus[] = ['review', 'done'];
/** Nobody is on it, so there is nothing to start again. */
const NOT_STARTED: readonly TaskStatus[] = ['todo', 'ready'];

/** What a save point keeps of the board. */
export function boardAt(tasks: readonly TaskAt[]): TaskAt[] {
  return tasks.map(({ id, status, note, noteBy, checkRun }) => ({
    id,
    status,
    note,
    noteBy,
    checkRun,
  }));
}

/**
 * The tasks whose status changes. One that was in progress or blocked starts
 * again, as its owner has to be told; one cancelled since stays so, as that
 * was decided and not made.
 */
export function returning(
  now: readonly Pick<Task, 'id' | 'title' | 'status'>[],
  then: readonly TaskAt[]
): TaskReturn[] {
  const was = new Map(then.map(task => [task.id, task.status]));
  return now.flatMap(({ id, title, status }) => {
    if (status === 'cancelled') return [];
    const before = was.get(id);
    const to =
      before !== undefined && COME_BACK.includes(before) ? before : 'todo';
    const same =
      to === status || (to === 'todo' && NOT_STARTED.includes(status));
    return same ? [] : [{ id, title, from: status, to }];
  });
}

/** What the owner of a task that starts again reads with it. */
export function againNote(savePoint: string, at: string): string {
  return `The project's files went back to how they were at ${at} (save point ${savePoint}). What was done for this task after that is gone, also if you remember doing it: look at the files before you begin.`;
}

/** What the project manager is told. */
export function takenBack(
  savePoint: string,
  at: string,
  tasks: readonly TaskReturn[],
  unowned: readonly string[],
  reviews: readonly Pick<Task, 'id' | 'title' | 'note' | 'noteBy'>[]
): string {
  const lines = (list: readonly TaskReturn[]) =>
    list.map(t => `- ${t.id} ${t.title} (was ${t.from})`).join('\n');
  const open = tasks.filter(t => t.to === 'todo');
  const done = tasks.filter(t => t.to === 'done');
  return [
    `The user took the project back to save point ${savePoint}: its files are as they were at ${at}. Work done after that is gone.`,
    ...(open.length === 0
      ? []
      : [
          `These tasks are open again, and go to their owners once their dependencies are met:\n${lines(open)}`,
        ]),
    ...(unowned.length === 0
      ? []
      : [
          `The owner of ${unowned.join(', ')} left the team: assign ${unowned.length === 1 ? 'it' : 'them'} to someone else.`,
        ]),
    ...(done.length === 0
      ? []
      : [`These tasks are done again, as their work is back:\n${lines(done)}`]),
    ...reviews.map(
      task =>
        `${task.id} ${task.title} waits for your review, as it did then: decide on it with task_update.${task.note === undefined ? '' : ` It was handed in with: ${noteForModel(task)}`}`
    ),
    'Look at what is there before you plan on. Only repeat what the project still needs.',
  ].join('\n\n');
}
