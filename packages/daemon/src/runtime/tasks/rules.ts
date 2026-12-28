/**
 * The rules of the task board that look at nothing but the tasks: who may
 * move a task where, and what a task may depend on.
 */

import {
  AIOfficeError,
  NotFoundError,
} from '@svanschooten/ai-office-core/errors';
import {
  CHECKS_FILE_RESULT,
  CheckResult,
  CheckRun,
  failedChecks,
} from '@svanschooten/ai-office-core/checks';
import {
  CLOSED_TASK_STATUSES,
  Task,
  TaskActor,
  TaskChanges,
  TaskStatus,
} from '@svanschooten/ai-office-core/tasks';
import type { TaskRecord } from '../../store/repositories/tasks';

/** What a worker may do with its task, by the status the task is in. */
export const WORKER_MOVES = {
  start: { from: ['ready', 'blocked'], to: 'in_progress' },
  block: { from: ['ready', 'in_progress', 'review'], to: 'blocked' },
  submit: { from: ['ready', 'in_progress', 'blocked'], to: 'review' },
} as const satisfies Record<
  string,
  { from: readonly TaskStatus[]; to: TaskStatus }
>;

/**
 * Refuse a status a manager may not set. A small model holding work to a
 * standard it can't check reopens accepted tasks and resets ones being
 * worked on, which would get around the send-back limit.
 */
export function managerMove(
  task: TaskRecord,
  to: NonNullable<TaskChanges['status']>
) {
  const from = task.status;
  if (CLOSED_TASK_STATUSES.includes(from)) {
    throw new AIOfficeError(
      `${task.id} is ${from} and stays so. If more work is needed, create a new task with task_create.`
    );
  }
  // A task with no owner is never handed in: the manager settles it
  if (to === 'done' && from !== 'review' && task.owner !== undefined) {
    throw new AIOfficeError(
      `${task.id} isn't handed in yet (it is ${from}). It comes to you for review when its owner submits it; cancel it with status 'cancelled' if it isn't needed.`
    );
  }
  const handBack = to === 'ready' || to === 'todo';
  if (
    handBack &&
    task.owner !== undefined &&
    (from === 'ready' || from === 'in_progress')
  ) {
    throw new AIOfficeError(
      `${task.id} is with its owner already (${from}). It comes back to you when it is submitted or blocked; to tell its owner something, use notify_worker. If its owner is stuck, give it to someone else with task_assign, or cancel it with status 'cancelled'.`
    );
  }
}

/** Throws unless `actor` may do this with the task. */
export function assertMove(
  task: TaskRecord,
  actor: TaskActor,
  move: keyof typeof WORKER_MOVES
): void {
  if (task.owner !== actor.workerId) {
    throw new AIOfficeError(`Task ${task.id} is not assigned to you`);
  }
  const from: readonly TaskStatus[] = WORKER_MOVES[move].from;
  if (!from.includes(task.status)) {
    throw new AIOfficeError(
      `You can't ${move} task ${task.id} while it is ${task.status}`
    );
  }
}

/** Dependencies that exist and don't lead back to the task. */
export function dependencies(
  tasks: readonly TaskRecord[],
  id: string,
  wanted: readonly string[]
): string[] {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const result = Array.from(new Set(wanted.map(d => d.trim().toUpperCase())));
  const reaches = (from: string, seen: Set<string>): boolean => {
    if (from === id) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return byId.get(from)?.dependsOn.some(d => reaches(d, seen)) ?? false;
  };
  for (const dependency of result) {
    if (dependency !== id && !byId.has(dependency)) {
      throw new AIOfficeError(`No task ${dependency} to depend on`);
    }
    if (reaches(dependency, new Set())) {
      throw new AIOfficeError(
        `Task ${id} can't depend on ${dependency}: that is a cycle`
      );
    }
  }
  return result;
}

export function find(tasks: readonly TaskRecord[], id: string): TaskRecord {
  const wanted = id.trim().toUpperCase();
  const task = tasks.find(t => t.id === wanted);
  if (task === undefined) throw new TaskNotFound(id, tasks);
  return task;
}

/** Names the tasks there are, so a model that guessed can correct itself. */
class TaskNotFound extends NotFoundError {
  constructor(id: string, tasks: readonly TaskRecord[]) {
    super('Task', id);
    const known =
      tasks.length === 0
        ? 'The board has no tasks yet.'
        : `Task IDs look like T1; this board has: ${tasks
            .map(t => `${t.id} (${t.status})`)
            .join(', ')}.`;
    this.message = `${this.message}. ${known}`;
  }
}

/**
 * A check that failed, and can't run just now, still failed: without its
 * sandbox a task isn't better. One the user changed is judged as it is now.
 */
export function stillFailed(run: CheckRun, now: CheckResult): CheckResult {
  const before = failedChecks(run).find(
    r => r.id === now.id && r.command === now.command && r.image === now.image
  );
  return before !== undefined && now.required && now.outcome === 'not_run'
    ? before
    : now;
}

/** The results that count for a task: its checks may change as they run. */
export function applicable(
  task: Pick<Task, 'checks'>,
  results: CheckResult[]
): CheckResult[] {
  const { checks } = task;
  if (checks === undefined || results.length === 0) return results;
  // Without checks a task says nothing about a file that can't be read
  return checks.length === 0
    ? []
    : results.filter(r => checks.includes(r.id) || r.id === CHECKS_FILE_RESULT);
}

/** A task starts over with its owner, or a new one. */
export function forgetBounces(task: TaskRecord): void {
  if (task.checkRun !== undefined) {
    task.checkRun = { ...task.checkRun, bounces: 0 };
  }
}

export function required(field: string, value: string): string {
  const text = value.trim();
  if (text === '') throw new AIOfficeError(`${field} must not be empty`);
  return text;
}

export function isTask(value: unknown): value is Task {
  return typeof value === 'object' && value !== null && 'dependsOn' in value;
}

export function publicTask({ messageId: _, ...task }: TaskRecord): Task {
  return task;
}
