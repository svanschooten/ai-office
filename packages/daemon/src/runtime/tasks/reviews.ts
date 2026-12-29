/**
 * What a manager may decide on a task that was handed in or blocked: why it
 * is refused, when it is refused too often, and what is kept of a review.
 */

import {
  NO_CHECKS,
  changedScripts,
  checkLine,
  failedChecks,
  renderChecks,
} from '@svanschooten/ai-office-core/checks';
import { CHECKS_FILE } from '@svanschooten/ai-office-core/config/checks';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { Task, TaskChanges } from '@svanschooten/ai-office-core/tasks';
import type { OfficeDatabase } from '../../store/office-database';
import type { TaskRecord } from '../../store/repositories/tasks';
import { notifyUser } from '../user-notices';
import { MAX_HAND_BACKS, TaskCounts } from './counts';
import type { TaskTeam } from './team';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

/** What a manager can do with a blocked task that can't go back again. */
export const INSTEAD_OF_HAND_BACK =
  "Give it to someone else with task_assign; or, if what it asks for is there already or it is too big, cancel it with status 'cancelled' and add what is still missing as smaller tasks with task_create.";

/** What a manager does about checks that don't fit a task. */
const OTHER_CHECKS = `If the task makes nothing they look at, or can't pass them before other tasks are done, name the checks it can pass with task_update, or checks ["${NO_CHECKS}"]`;

/** How often a manager may try to pass a task whose checks fail. */
const MAX_REFUSALS = 3;

export class TaskReviews {
  constructor(
    private readonly database: OfficeDatabase,
    private readonly counts: TaskCounts,
    private readonly team: TaskTeam
  ) {}

  /**
   * Why a manager can't have its way with a task whose required checks
   * failed, if it can't: not accept it, nor send it back once more.
   */
  refusal(task: TaskRecord, to: TaskChanges['status']): string | undefined {
    const failed = failedChecks(task.checkRun);
    if (failed.length === 0) return undefined;
    const back = to === 'ready' || to === 'todo';
    const refused =
      to === 'done' ||
      (back && task.status === 'review' && !this.counts.maySendBack(task));
    return refused
      ? `${task.id} can't be ${back ? 'sent back again' : 'accepted'}: ${failed.map(checkLine).join('; ')}. ${this.afterFailure(task)}`
      : undefined;
  }

  /**
   * Refuse a manager's decision. A submission it can't decide on wakes it
   * again and again, so after a few refusals the task is blocked, and the
   * user, who can mend the checks, hears of it. `blocked` saves the task then.
   */
  async refuse(
    task: TaskRecord,
    why: string,
    blocked: () => Promise<void>
  ): Promise<string> {
    if (task.status !== 'review') return why;
    if (this.counts.refuse(task) < MAX_REFUSALS) {
      await this.counts.save(task);
      return why;
    }
    this.counts.forgetRefusals(task);
    const failed = failedChecks(task.checkRun);
    task.status = 'blocked';
    task.note = `Its checks keep failing: ${failed.map(checkLine).join('; ')}`;
    task.noteBy = undefined;
    await blocked();
    await notifyUser(this.database.messages, {
      notify: { kind: 'problems', text: 'A task is stuck on its checks' },
      subject: `Task ${task.id} is stuck on its checks: ${task.title}`,
      markdown: `Its owner could not get these checks to pass, and the project manager can't accept it like this:\n\n${renderChecks(failed)}\n\nMend what makes them fail, or change them in ${CHECKS_FILE}. If this task was never meant to pass them, the project manager can take them off it. Then have the project manager hand it back to its owner, with \`ai-office message send pm:${task.projectId} "Hand ${task.id} back to its owner"\`, or call it off with \`ai-office task cancel ${task.id}\`.`,
      projectId: task.projectId,
      metadata: { projectId: task.projectId, taskId: task.id },
    });
    return `${task.id} is blocked now, as its checks keep failing, and the user has been told. ${OTHER_CHECKS}, and hand it back to its owner with status 'ready'. Otherwise leave it until you hear from the user.`;
  }

  /**
   * Refuse to hand a blocked task to the same owner once more: a small model
   * does so for ever, and each round costs the owner's turns. The user hears
   * of it once.
   */
  async refuseHandBack(task: TaskRecord): Promise<string> {
    if (this.counts.handBacksTo(task, task.owner) === MAX_HAND_BACKS) {
      this.counts.countHandBack(task);
      const why = task.note === undefined ? '' : `\n\n> ${quoted(task.note)}`;
      await notifyUser(this.database.messages, {
        notify: {
          kind: 'problems',
          text: 'A task is stuck, and its project manager can not help it',
        },
        subject: `Task ${task.id} is stuck: ${task.title}`,
        markdown: `Its owner got it back ${MAX_HAND_BACKS} times and it was blocked again each time, so the project manager can't hand it back once more.${why}\n\nThe project manager can give it to someone else, or replace it. To help its owner yourself, write to it with \`ai-office message send worker:${task.owner!} "<text>" --project ${task.projectId}\`; it can still take the task up and hand it in. Or call it off with \`ai-office task cancel ${task.id} --project ${task.projectId}\`.`,
        projectId: task.projectId,
        metadata: { projectId: task.projectId, taskId: task.id },
      });
      await this.counts.save(task);
    }
    return `${task.id} went back to its owner ${MAX_HAND_BACKS} times and was blocked again each time: it can't go back once more. ${INSTEAD_OF_HAND_BACK}`;
  }

  /** What a manager can do with a task whose required checks failed. */
  private afterFailure(task: Task): string {
    if (task.status !== 'review') {
      return `${OTHER_CHECKS}. Otherwise give it to a worker with task_assign, or cancel it.`;
    }
    const back = this.counts.maySendBack(task)
      ? "Send it back with status 'ready' and a note on what to fix, or cancel it"
      : "It was sent back before and can't be again: cancel it";
    return `${OTHER_CHECKS}. Otherwise: ${back} and tell the user with escalate. Only the user can change what a check does, in ${CHECKS_FILE}.`;
  }

  /** What the checks found, for the reviewer of a task. */
  findings(task: Task): string {
    if (task.checkRun === undefined) return '';
    const { results, bounces } = task.checkRun;
    const head = `\n\nChecks run when it was handed in:\n\n${renderChecks(results, { marked: true })}${changedScripts(results)}`;
    return failedChecks(task.checkRun).length === 0
      ? head
      : `${head}\n\nIts owner got it back ${bounces} times for failed checks and did not get them to pass. You can't accept it like this. ${this.afterFailure(task)}`;
  }

  /**
   * Keep what was wrong with a task, for the lessons drafted when the project
   * is completed (ADR-025). The task itself only has its last note.
   */
  async remember(
    task: Task,
    note: string | undefined,
    checkId?: string
  ): Promise<void> {
    const position = (await this.team.ownerOf(task))?.config.position;
    if (position === undefined || note === undefined || note.trim() === '') {
      return;
    }
    try {
      await this.database.lessonProposals.addReview({
        projectId: task.projectId,
        taskId: task.id,
        position,
        checkId,
        note: note.trim(),
      });
    } catch (error) {
      // The review is worth more than what is learned from it
      Logger.warn(`Could not keep what was wrong with ${task.id}`, {
        error: errorMessage(error),
      });
    }
  }
}

/** What failed the last time, for an owner that has the task back. */
export function failures(task: Task): string {
  const failed = failedChecks(task.checkRun);
  return failed.length === 0
    ? ''
    : `\n\nWhen it was last handed in, these checks failed:\n\n${renderChecks(failed, { marked: true })}`;
}

function quoted(text: string): string {
  return text.trim().replace(/\n/g, '\n> ');
}
