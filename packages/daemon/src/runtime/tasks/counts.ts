/**
 * How often each task went round: sent back by a review, refused, handed back
 * or carried on. A small model goes round for ever, so each has a limit. They
 * are saved with their tasks, so a restart keeps them.
 */

import { AIOfficeError } from '@svanschooten/ai-office-core/errors';
import type { Task } from '@svanschooten/ai-office-core/tasks';
import type { ProjectId } from '@svanschooten/ai-office-core/types';
import type { OfficeDatabase } from '../../store/office-database';
import type { LoopCounts, TaskRecord } from '../../store/repositories/tasks';

/** How often a review may send one task back. */
const MAX_SEND_BACKS = 1;

/**
 * How often a blocked task goes back to the same owner, with nothing handed
 * in and no other task done in between.
 */
export const MAX_HAND_BACKS = 2;

/** What names a task. */
type TaskKey = Pick<Task, 'projectId' | 'id'>;

export class TaskCounts {
  /** How often a review sent a task back, per `project/task`. */
  private readonly sentBack = new Map<string, number>();
  /** How often a manager was refused a task with failed checks, per `project/task`. */
  private readonly refused = new Map<string, number>();
  /** How often a task went back to an owner who stopped, per `project/task`. */
  private readonly carriedOn = new Map<string, number>();
  /**
   * How often a blocked task went back to an owner, per `project/task/owner`.
   * A new owner doesn't clear it: a task passed round its owners ends too.
   */
  private readonly handedBack = new Map<string, number>();
  /** The carry-on message last sent for a task, by project and task. */
  private readonly carryOns = new Map<string, string>();
  /**
   * Projects whose counts were read back from the database. The counts and
   * carry-ons above are saved with their tasks, so a restart keeps them.
   */
  private readonly restored = new Set<ProjectId>();

  constructor(private readonly database: OfficeDatabase) {}

  /** Read a project's counts back, once. */
  async restore(projectId: ProjectId): Promise<void> {
    if (this.restored.has(projectId)) return;
    const saved = await this.database.tasks.loopCounts(projectId);
    // Another caller was first, and may have counted on since
    if (this.restored.has(projectId)) return;
    this.restored.add(projectId);
    for (const [taskId, counts] of saved) {
      const key = `${projectId}/${taskId}`;
      const { sentBack, refused, carriedOn, carryOn, handedBack } = counts;
      if (sentBack !== undefined) this.sentBack.set(key, sentBack);
      if (refused !== undefined) this.refused.set(key, refused);
      if (carriedOn !== undefined) this.carriedOn.set(key, carriedOn);
      if (carryOn !== undefined) this.carryOns.set(key, carryOn);
      for (const [owner, times] of Object.entries(handedBack ?? {})) {
        this.handedBack.set(`${key}/${owner}`, times);
      }
    }
  }

  /** What is counted on a task now, as it is saved. */
  of(task: Task): LoopCounts | undefined {
    const key = keyOf(task);
    const prefix = `${key}/`;
    const handedBack = [...this.handedBack]
      .filter(([other]) => other.startsWith(prefix))
      .map(([other, times]) => [other.slice(prefix.length), times] as const);
    const counts: LoopCounts = {
      sentBack: this.sentBack.get(key),
      refused: this.refused.get(key),
      carriedOn: this.carriedOn.get(key),
      carryOn: this.carryOns.get(key),
      handedBack:
        handedBack.length === 0 ? undefined : Object.fromEntries(handedBack),
    };
    return Object.values(counts).some(v => v !== undefined)
      ? counts
      : undefined;
  }

  save(task: Task): Promise<void> {
    return this.database.tasks.saveCounts(
      task.projectId,
      task.id,
      this.of(task)
    );
  }

  /**
   * Count a review that sends a task back. A small model can hold work to a
   * standard it can't meet itself, e.g. counting syllables, for ever.
   */
  sendBack(task: Task): void {
    const key = keyOf(task);
    const times = this.sentBack.get(key) ?? 0;
    if (times >= MAX_SEND_BACKS) {
      throw new AIOfficeError(
        `${task.id} was sent back ${times === 1 ? 'once' : `${times} times`} already. Accept it with status 'done' if it is good enough, or cancel it and tell the user with escalate.`
      );
    }
    this.sentBack.set(key, times + 1);
  }

  /** Whether a review may still send the task back. */
  maySendBack(task: TaskKey): boolean {
    return (this.sentBack.get(keyOf(task)) ?? 0) < MAX_SEND_BACKS;
  }

  /** Count a refused decision on a task; how many there are now. */
  refuse(task: Task): number {
    const key = keyOf(task);
    const times = (this.refused.get(key) ?? 0) + 1;
    this.refused.set(key, times);
    return times;
  }

  /** Forget the refused decisions: the next hand-in is a new review. */
  forgetRefusals(task: Task): void {
    this.refused.delete(keyOf(task));
  }

  /** Whether a blocked task may still go back to `owner`. */
  mayHandBack(task: TaskKey, owner: string | undefined): boolean {
    return (
      owner === undefined || this.handBacksTo(task, owner) < MAX_HAND_BACKS
    );
  }

  /** How often a blocked task went back to `owner`. */
  handBacksTo(task: TaskKey, owner: string | undefined): number {
    return this.handedBack.get(handBackKey(task, owner)) ?? 0;
  }

  /** Count one more hand-back to the owner of a task. */
  countHandBack(task: Task): void {
    this.handedBack.set(
      handBackKey(task, task.owner),
      this.handBacksTo(task, task.owner) + 1
    );
  }

  /** Count a blocked task that goes back to its owner, who starts afresh. */
  handBack(task: TaskRecord): void {
    this.countHandBack(task);
    this.forgetCarryOns(task);
  }

  /** How often a task went back to an owner who stopped. */
  timesCarriedOn(task: Task): number {
    return this.carriedOn.get(keyOf(task)) ?? 0;
  }

  /** Count a carry-on, sent as the message `messageId`. */
  carryOn(task: Task, messageId: string): void {
    this.carriedOn.set(keyOf(task), this.timesCarriedOn(task) + 1);
    this.carryOns.set(keyOf(task), messageId);
  }

  /** An owner that starts afresh gets all its turns. */
  forgetCarryOns(task: Task): void {
    this.carriedOn.delete(keyOf(task));
  }

  /** The carry-on message last sent for a task. */
  carryOnMessage(task: Task): string | undefined {
    return this.carryOns.get(keyOf(task));
  }

  forgetCarryOnMessage(task: Task): void {
    this.carryOns.delete(keyOf(task));
  }

  /** A task was handed in, or closed: no owner's hand-backs count. */
  startOver(task: TaskRecord): void {
    const prefix = `${keyOf(task)}/`;
    for (const key of this.handedBack.keys()) {
      if (key.startsWith(prefix)) this.handedBack.delete(key);
    }
    this.forgetCarryOns(task);
  }

  /** The work on a task is gone: it begins as a new one. */
  forget(task: TaskRecord): void {
    this.sentBack.delete(keyOf(task));
    this.refused.delete(keyOf(task));
    this.startOver(task);
  }

  /** A closed task keeps no counts: reviews of it are over. */
  close(task: TaskRecord): void {
    this.forget(task);
    if (task.status !== 'done') return;
    // What another task waited for may be there now
    for (const other of this.handedBack.keys()) {
      if (other.startsWith(`${task.projectId}/`)) {
        this.handedBack.delete(other);
      }
    }
  }
}

function keyOf(task: TaskKey): string {
  return `${task.projectId}/${task.id}`;
}

/** The key of a task's hand-backs to one owner. */
function handBackKey(task: TaskKey, owner: string | undefined): string {
  return `${keyOf(task)}/${owner ?? ''}`;
}
