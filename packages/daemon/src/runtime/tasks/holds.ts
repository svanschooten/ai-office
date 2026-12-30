/**
 * Which tasks wait for which checkpoint (ADR-030). Looks at nothing but the
 * tasks and the checkpoints, so that the board can ask it at every change.
 */
import {
  isPlaced,
  type Checkpoint,
} from '@svanschooten/ai-office-core/checkpoints';
import {
  CLOSED_TASK_STATUSES,
  type Task,
} from '@svanschooten/ai-office-core/tasks';

type Known = Pick<Task, 'id' | 'dependsOn' | 'status'>;

export const isClosed = (task: Pick<Task, 'status'>): boolean =>
  CLOSED_TASK_STATUSES.includes(task.status);

/** The tasks a checkpoint is for, with all that those build on. */
export function neededFor(
  after: readonly string[],
  tasks: readonly Known[]
): Set<string> {
  const byId = new Map(tasks.map(t => [t.id, t]));
  const needed = new Set<string>();
  const add = (id: string) => {
    if (needed.has(id)) return;
    needed.add(id);
    byId.get(id)?.dependsOn.forEach(add);
  };
  after.forEach(add);
  return needed;
}

/** Whether all the tasks it is for are finished. */
export const isReached = (
  { status, after }: Checkpoint,
  tasks: readonly Known[]
): boolean =>
  status === 'placed' &&
  tasks.filter(t => after.includes(t.id)).every(isClosed);

/**
 * The checkpoints in the order they come: one whose tasks are all needed for
 * another is before that one, and else the lowest number is first. So the
 * first of them never waits for another, and two can't wait for each other.
 */
function inOrder(
  checkpoints: readonly Checkpoint[],
  tasks: readonly Known[]
): { checkpoint: Checkpoint; needed: Set<string> }[] {
  let left = checkpoints.map(checkpoint => ({
    checkpoint,
    needed: neededFor(checkpoint.after, tasks),
  }));
  const partOf = (a: Set<string>, b: Set<string>) =>
    a.size < b.size && [...a].every(id => b.has(id));
  const ordered: typeof left = [];
  while (left.length > 0) {
    // There always is one: "part of" never goes round in a circle
    const next = left.find(
      one => !left.some(other => partOf(other.needed, one.needed))
    )!;
    ordered.push(next);
    left = left.filter(one => one !== next);
  }
  return ordered;
}

/**
 * The unfinished tasks that can't start, each with the checkpoints it waits
 * for. A checkpoint that nobody placed yet holds them all: what is for it, and
 * what comes after, isn't known.
 */
export function holds(
  checkpoints: readonly Checkpoint[],
  tasks: readonly Known[]
): Map<string, string[]> {
  const held = new Map<string, string[]>();
  const hold = (task: Known, by: Checkpoint) =>
    held.set(task.id, [...(held.get(task.id) ?? []), by.id]);
  const open = tasks.filter(t => !isClosed(t));
  const active = checkpoints.filter(
    c => c.approval && c.status !== 'passed' && c.status !== 'proposed'
  );
  for (const checkpoint of active) {
    const all =
      (isPlaced(checkpoint.kind) && checkpoint.status === 'open') ||
      (checkpoint.kind === 'cost' && checkpoint.status === 'waiting');
    if (all) open.forEach(task => hold(task, checkpoint));
  }
  const free = new Set<string>();
  const placed = active.filter(
    c => isPlaced(c.kind) && c.status !== 'open' && c.after.length > 0
  );
  for (const { checkpoint, needed } of inOrder(placed, tasks)) {
    needed.forEach(id => free.add(id));
    for (const task of open) {
      if (free.has(task.id) || checkpoint.meanwhile.includes(task.id)) continue;
      hold(task, checkpoint);
    }
  }
  return held;
}
