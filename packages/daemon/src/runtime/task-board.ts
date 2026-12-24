/**
 * The task board over office.db: the rules of who may change what, readiness
 * by dependencies, handing ready tasks to their owners and telling the
 * project manager about blocked and submitted work. Everything here is
 * mechanical; no model is asked.
 */

import { AIOfficeError, NotFoundError } from '@ai-office/core/errors';
import { InvalidTransition } from '@ai-office/core/lifecycle';
import { newId } from '@ai-office/core/ids';
import { wrapExternal } from '@ai-office/core/external-content';
import { Logger } from '@ai-office/core/logger';
import { isProjectManager } from '@ai-office/core/roles';
import {
  CheckResult,
  CheckRun,
  MAX_CHECK_BOUNCES,
  NO_CHECKS,
  checkLine,
  failedChecks,
  renderChecks,
  renderDefinitions,
} from '@ai-office/core/checks';
import { CHECKS_FILE } from '@ai-office/core/config/checks';
import type { Address, Message } from '@ai-office/core/message';
import type { MessageBus } from '@ai-office/core/message-bus';
import type { CheckEventResult, EventSink } from '@ai-office/core/events';
import { ProjectDocument } from '@ai-office/core/project-document';
import {
  CLOSED_TASK_STATUSES,
  NewTask,
  Task,
  TaskActor,
  TaskBoard,
  TaskChanges,
  TaskStatus,
  TaskSubmission,
  noteForModel,
  renderBoard,
} from '@ai-office/core/tasks';
import type { Project, ProjectId } from '@ai-office/core/types';
import {
  LoopCounts,
  TaskRecord,
  TaskRepository,
} from '../store/repositories/tasks';
import type { OfficeDatabase } from '../store/office-database';
import type { WorkerRecord } from '../store/repositories/workers';
import { emitSafely } from './event-bus';
import type { TaskChecks } from './task-checks';
import { notifyUser } from './user-notices';

export interface TaskBoardDeps {
  database: OfficeDatabase;
  messageBus: MessageBus;
  events: EventSink;
  project: (id: ProjectId) => Project | undefined;
  /** Runs the checks of a task that is handed in; without it, none do. */
  checks?: TaskChecks | undefined;
  /** The lessons for a position (ADR-025), sent along with its tasks. */
  lessons?: LessonsFor | undefined;
}

/** What earlier reviews taught a position, in a project's folder. */
export type LessonsFor = (position: string, projectRoot: string) => string[];

/** What a worker may do with its task, by the status the task is in. */
const WORKER_MOVES = {
  start: { from: ['ready', 'blocked'], to: 'in_progress' },
  block: { from: ['ready', 'in_progress', 'review'], to: 'blocked' },
  submit: { from: ['ready', 'in_progress', 'blocked'], to: 'review' },
} as const satisfies Record<
  string,
  { from: readonly TaskStatus[]; to: TaskStatus }
>;

/** What a manager can do with a blocked task that can't go back again. */
export const INSTEAD_OF_HAND_BACK =
  "Give it to someone else with task_assign; or, if what it asks for is there already or it is too big, cancel it with status 'cancelled' and add what is still missing as smaller tasks with task_create.";

/** Statuses a PM can set that leave a pending hand-out with its owner. */
const STILL_HANDED_OUT: readonly TaskStatus[] = ['in_progress', 'blocked'];
/** How often a review may send one task back. */
export const MAX_SEND_BACKS = 1;
/** How often a manager may try to pass a task whose checks fail. */
const MAX_REFUSALS = 3;
/** How often a task goes back to an owner whose turn ended without it. */
export const MAX_CARRY_ONS = 2;
/**
 * How often a blocked task goes back to the same owner, with nothing handed
 * in and no other task done in between.
 */
export const MAX_HAND_BACKS = 2;
/** A file its owner writes counts for a task in these. */
const WORKED_ON: readonly TaskStatus[] = ['ready', 'in_progress', 'blocked'];

/**
 * Refuse a status a manager may not set. A small model holding work to a
 * standard it can't check reopens accepted tasks and resets ones being
 * worked on, which would get around the send-back limit.
 */
function managerMove(task: TaskRecord, to: NonNullable<TaskChanges['status']>) {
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

export class TaskBoardService implements TaskBoard {
  /** One change at a time: ids, dependencies and hand-outs stay consistent. */
  private queue: Promise<unknown> = Promise.resolve();
  /** Files written per task (`project/task`); in memory, for reviews. */
  private readonly written = new Map<string, Set<string>>();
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
  /** Tasks whose checks are running, as `project/task`. */
  private readonly checking = new Set<string>();
  /**
   * Projects whose counts were read back from the database. The counts and
   * carry-ons above are saved with their tasks, so a restart keeps them.
   */
  private readonly restored = new Set<ProjectId>();

  constructor(private readonly deps: TaskBoardDeps) {}

  create(actor: TaskActor, input: NewTask): Promise<Task> {
    return this.change(actor.projectId, async tasks => {
      const manager = await this.manager(actor);
      const owner =
        input.owner === undefined
          ? undefined
          : await this.assignable(actor.projectId, input.owner);
      const checks = await this.namedChecks(actor.projectId, input.checks);
      const id = `T${await this.repo.nextNumber(actor.projectId)}`;
      const now = new Date().toISOString();
      const task: TaskRecord = {
        id,
        projectId: actor.projectId,
        workstream:
          input.workstream ??
          owner?.config.workstream ??
          manager.config.workstream,
        title: required('title', input.title),
        description: input.description.trim(),
        owner: owner?.id,
        status: 'todo',
        dependsOn: this.dependencies(tasks, id, input.dependsOn ?? []),
        definitionOfDone: required(
          'definition_of_done',
          input.definitionOfDone
        ),
        checks,
        createdBy: actor.workerId,
        createdAt: now,
        updatedAt: now,
      };
      tasks.push(task);
      await this.save(task);
      this.record(actor.workerId, task, undefined);
      return task;
    });
  }

  assign(actor: TaskActor, taskId: string, ownerRef: string): Promise<Task> {
    return this.change(actor.projectId, async tasks => {
      await this.manager(actor);
      const task = find(tasks, taskId);
      if (CLOSED_TASK_STATUSES.includes(task.status)) {
        throw new AIOfficeError(`Task ${task.id} is ${task.status}`);
      }
      const owner = await this.assignable(actor.projectId, ownerRef);
      if (task.owner === owner.id) return task;
      if (
        task.status === 'blocked' &&
        !this.mayHandBack(task.projectId, task.id, owner.id)
      ) {
        throw new AIOfficeError(
          `${task.id} went back to ${owner.config.name} ${MAX_HAND_BACKS} times already and was blocked again each time: give it to someone else, or cancel it with status 'cancelled' and add what is still missing as smaller tasks with task_create.`
        );
      }
      // Handing a task in review to someone else sends it back as well
      if (task.status === 'review') this.sendBack(actor.projectId, task.id);
      await this.withdraw(task);
      forgetBounces(task);
      // The new owner gets all its turns; what earlier owners got back counts
      this.carriedOn.delete(`${task.projectId}/${task.id}`);
      task.owner = owner.id;
      task.workstream ??= owner.config.workstream;
      // The new owner starts from the beginning
      const from = task.status;
      if (from !== 'todo') task.status = 'ready';
      await this.touch(actor.workerId, task, from);
      return task;
    });
  }

  async update(
    actor: TaskActor,
    taskId: string,
    changes: TaskChanges,
    signal?: AbortSignal
  ): Promise<Task> {
    if (changes.status === 'done') {
      await this.checkAgain(actor, taskId, signal);
    }
    let refused: string | undefined;
    const changed = await this.change(actor.projectId, async tasks => {
      await this.manager(actor);
      const task = find(tasks, taskId);
      const from = task.status;
      // Accepting or cancelling a closed task again changes nothing: not
      // saved, not logged. Any other status is checked, so that a refusal
      // says what to do instead
      if (changes.status === from && CLOSED_TASK_STATUSES.includes(from)) {
        return task;
      }
      if (changes.status !== undefined) managerMove(task, changes.status);
      const why = this.refusal(task, changes.status);
      if (why !== undefined) {
        refused = await this.refuse(actor, task, why);
        return task;
      }
      const handingBack =
        from === 'blocked' &&
        task.owner !== undefined &&
        (changes.status === 'ready' || changes.status === 'todo');
      if (
        handingBack &&
        !this.mayHandBack(task.projectId, task.id, task.owner)
      ) {
        refused = await this.refuseHandBack(task);
        return task;
      }
      // A small model deciding on a task copies the review, or the hand-in,
      // into it; what to fix belongs in the note, and the task stays the
      // record of what was asked
      const sendingBack =
        from === 'review' &&
        (changes.status === 'ready' || changes.status === 'todo');
      const closing =
        changes.status !== undefined &&
        CLOSED_TASK_STATUSES.includes(changes.status);
      const keepsSpec = sendingBack || closing;
      if (changes.title !== undefined && !keepsSpec) {
        task.title = required('title', changes.title);
      }
      if (changes.description !== undefined && !keepsSpec) {
        task.description = changes.description.trim();
      }
      if (changes.definitionOfDone !== undefined && !keepsSpec) {
        task.definitionOfDone = required(
          'definition_of_done',
          changes.definitionOfDone
        );
      }
      if (changes.dependsOn !== undefined) {
        task.dependsOn = this.dependencies(tasks, task.id, changes.dependsOn);
      }
      if (changes.note !== undefined) {
        task.note = changes.note;
        task.noteBy = undefined;
      }
      // Counted once nothing can refuse the change any more
      if (handingBack) this.handBack(task);
      if (sendingBack) {
        this.sendBack(actor.projectId, task.id);
        await this.remember(task, changes.note);
      }
      if (sendingBack || (from === 'blocked' && changes.status === 'ready')) {
        forgetBounces(task);
      }
      if (changes.status !== undefined) {
        // A hand-out the owner hasn't picked up is out of date now, unless
        // the task stays with its owner as it is. `ready` hands it out
        // again, if its dependencies allow it.
        if (!STILL_HANDED_OUT.includes(changes.status)) {
          await this.withdraw(task);
        }
        task.status = changes.status === 'ready' ? 'todo' : changes.status;
      }
      await this.touch(actor.workerId, task, from);
      return task;
    });
    // Thrown once the board is saved: a refusal may have blocked the task
    if (refused !== undefined) throw new AIOfficeError(refused);
    return changed;
  }

  /** The user calls off a task; its project manager hears of it. */
  cancel(projectId: ProjectId, taskId: string): Promise<Task> {
    return this.change(projectId, async tasks => {
      const task = find(tasks, taskId);
      if (CLOSED_TASK_STATUSES.includes(task.status)) {
        throw new InvalidTransition('task', task.status, 'cancel');
      }
      await this.withdraw(task);
      const from = task.status;
      task.status = 'cancelled';
      await this.touch('user', task, from);
      await this.tellManager(projectId, 'user', {
        subject: `Task ${task.id} cancelled: ${task.title}`,
        markdown: `The user cancelled task ${task.id}. Adjust the work that depends on it if needed.`,
        metadata: { taskId: task.id },
      });
      return task;
    });
  }

  /**
   * The user called off the project: its open tasks are cancelled. Works on
   * a project that has ended, which `change` refuses, and tells no manager.
   */
  cancelOpen(projectId: ProjectId): Promise<void> {
    const run = this.queue.then(async () => {
      const project = this.deps.project(projectId);
      if (project === undefined) return;
      const tasks = await this.tasksOf(projectId);
      const open = tasks.filter(t => !CLOSED_TASK_STATUSES.includes(t.status));
      if (open.length === 0) return;
      for (const task of open) {
        await this.withdraw(task);
        const from = task.status;
        task.status = 'cancelled';
        await this.touch('user', task, from);
      }
      await this.render(project, tasks);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  async list(projectId: ProjectId): Promise<Task[]> {
    return (await this.tasksOf(projectId)).map(publicTask);
  }

  async mine(actor: TaskActor): Promise<Task[]> {
    const tasks = await this.list(actor.projectId);
    return tasks.filter(t => t.owner === actor.workerId);
  }

  start(actor: TaskActor, taskId: string): Promise<Task> {
    return this.work(actor, taskId, 'start', undefined);
  }

  block(actor: TaskActor, taskId: string, reason: string): Promise<Task> {
    return this.work(actor, taskId, 'block', required('reason', reason));
  }

  /**
   * Hand a task in. Its checks run before the board changes, as they can take
   * minutes and the board makes one change at a time. A failed required check
   * leaves the task with its owner, a few times at most.
   */
  async submit(
    actor: TaskActor,
    taskId: string,
    summary: string,
    message?: TaskSubmission,
    signal?: AbortSignal
  ): Promise<Task> {
    const note = required('summary', summary);
    const results = await this.runChecks(
      actor.projectId,
      taskId,
      task => assertMove(task, actor, 'submit'),
      signal
    );
    return this.work(actor, taskId, 'submit', note, message, results);
  }

  /** The checks tasks can be judged by, for the manager that plans them. */
  async checksBrief(projectId: ProjectId): Promise<string> {
    const project = this.deps.project(projectId);
    if (this.deps.checks === undefined || project === undefined) return '';
    const offered = await this.deps.checks.offered(
      project,
      await this.members(projectId)
    );
    if (offered.length === 0) return '';
    const lines = offered.map(({ check, position }) => {
      const whose =
        position === undefined ? '' : `, for tasks of a ${position}`;
      return `${renderDefinitions([check])}${whose}`;
    });
    return `\n\nChecks run when a task is handed in. One that fails a required check goes straight back to its owner; you get the results with each task that is handed in:\n${lines.join('\n')}\n\nAll of them run for every task: leave \`checks\` out of task_create. Only for a task that can't pass yet, as it makes nothing they look at or needs other tasks first, give the ids of those it can pass, or ["${NO_CHECKS}"].\n\nThe required ones run once more on the result when you call project_complete, which is refused while one fails. Leaving a check out, or cancelling the task that fails it, only puts that off.`;
  }

  /**
   * Run the required checks on the result of a project, before its lead may
   * complete it. They run outside the queue of changes, as they can take
   * minutes.
   */
  async finalChecks(
    projectId: ProjectId,
    signal?: AbortSignal
  ): Promise<{ results: CheckResult[]; ofProject: string[] }> {
    const { checks } = this.deps;
    const project = this.deps.project(projectId);
    if (checks === undefined || project === undefined) {
      return { results: [], ofProject: [] };
    }
    const final = await checks.runRequired(
      project,
      await this.contributors(projectId),
      signal
    );
    if (final.results.length > 0) {
      emitSafely(this.deps.events, {
        type: 'project.checks',
        actor: 'system',
        projectId,
        data: {
          passed: !final.results.some(r => r.outcome === 'failed'),
          results: final.results.map(eventResult),
        },
      });
    }
    return final;
  }

  /** Check ids given to a new task: they must exist. */
  private async namedChecks(
    projectId: ProjectId,
    given: readonly string[] | undefined
  ): Promise<string[] | undefined> {
    const ids = [...new Set((given ?? []).map(id => id.trim()))].filter(
      id => id !== ''
    );
    // A model fills in an empty list where it means nothing by it
    if (ids.length === 0) return undefined;
    if (ids.length === 1 && ids[0] === NO_CHECKS) return [];
    const project = this.deps.project(projectId);
    const offered =
      this.deps.checks === undefined || project === undefined
        ? []
        : await this.deps.checks.offered(
            project,
            await this.members(projectId)
          );
    const known = offered.map(o => o.check.id);
    const unknown = ids.filter(id => !known.includes(id));
    if (unknown.length > 0) {
      throw new AIOfficeError(
        known.length === 0
          ? `There are no checks in this project: leave \`checks\` out.`
          : `No check ${unknown.join(', ')}. Checks: ${known.join(', ')}. Leave \`checks\` out for all of them, or give ["${NO_CHECKS}"] for none.`
      );
    }
    return ids;
  }

  /** Run a task's checks, outside the queue of changes. */
  private async runChecks(
    projectId: ProjectId,
    taskId: string,
    may: (task: TaskRecord) => void,
    signal?: AbortSignal
  ): Promise<CheckResult[]> {
    const { checks } = this.deps;
    const project = this.deps.project(projectId);
    // Without a project the change that follows says what is wrong
    if (checks === undefined || project === undefined) return [];
    const task = find(await this.tasksOf(projectId), taskId);
    may(task);
    const key = `${projectId}/${task.id}`;
    if (this.checking.has(key)) {
      throw new AIOfficeError(
        `The checks of ${task.id} are running already; wait for them.`
      );
    }
    this.checking.add(key);
    try {
      return await checks.run(project, await this.ownerOf(task), task, signal);
    } finally {
      this.checking.delete(key);
    }
  }

  private async ownerOf(task: Task): Promise<WorkerRecord | undefined> {
    return (await this.members(task.projectId)).find(w => w.id === task.owner);
  }

  /**
   * A manager accepts a task whose checks failed: they run again first, as
   * the user may have changed them, or mended what made them fail.
   */
  private async checkAgain(
    actor: TaskActor,
    taskId: string,
    signal: AbortSignal | undefined
  ): Promise<void> {
    const task = find(await this.tasksOf(actor.projectId), taskId);
    const run = task.checkRun;
    if (task.status !== 'review' || run === undefined) return;
    if (failedChecks(run).length === 0) return;
    await this.manager(actor);
    const results = await this.runChecks(
      actor.projectId,
      taskId,
      () => undefined,
      signal
    );
    await this.change(actor.projectId, async tasks => {
      const current = find(tasks, taskId);
      if (current.status !== 'review') return;
      const kept = results.map(result => stillFailed(run, result));
      this.saveRun(current, kept, run.bounces, false);
      await this.save(current);
    });
  }

  /**
   * Why a manager can't have its way with a task whose required checks
   * failed, if it can't: not accept it, nor send it back once more.
   */
  private refusal(
    task: TaskRecord,
    to: TaskChanges['status']
  ): string | undefined {
    const failed = failedChecks(task.checkRun);
    if (failed.length === 0) return undefined;
    const back = to === 'ready' || to === 'todo';
    const refused =
      to === 'done' ||
      (back &&
        task.status === 'review' &&
        !this.maySendBack(task.projectId, task.id));
    return refused
      ? `${task.id} can't be ${back ? 'sent back again' : 'accepted'}: ${failed.map(checkLine).join('; ')}. ${this.afterFailure(task)}`
      : undefined;
  }

  /**
   * Refuse a manager's decision. A submission it can't decide on wakes it
   * again and again, so after a few refusals the task is blocked, and the
   * user, who can mend the checks, hears of it.
   */
  private async refuse(
    actor: TaskActor,
    task: TaskRecord,
    why: string
  ): Promise<string> {
    if (task.status !== 'review') return why;
    const key = `${task.projectId}/${task.id}`;
    const times = (this.refused.get(key) ?? 0) + 1;
    this.refused.set(key, times);
    if (times < MAX_REFUSALS) {
      await this.saveCounts(task);
      return why;
    }
    this.refused.delete(key);
    const failed = failedChecks(task.checkRun);
    task.status = 'blocked';
    task.note = `Its checks keep failing: ${failed.map(checkLine).join('; ')}`;
    task.noteBy = undefined;
    await this.touch(actor.workerId, task, 'review');
    await notifyUser(this.deps.database.messages, {
      subject: `Task ${task.id} is stuck on its checks: ${task.title}`,
      markdown: `Its owner could not get these checks to pass, and the project manager can't accept it like this:\n\n${renderChecks(failed)}\n\nMend what makes them fail, or change them in ${CHECKS_FILE}. Then have the project manager hand it back to its owner, with \`ai-office message send pm:${task.projectId} "Hand ${task.id} back to its owner"\`, or call it off with \`ai-office task cancel ${task.id}\`.`,
      projectId: task.projectId,
      metadata: { projectId: task.projectId, taskId: task.id },
    });
    return `${task.id} is blocked now, as its checks keep failing, and the user has been told. Leave it until you hear from them; then hand it back to its owner with status 'ready'.`;
  }

  /** Count a blocked task that goes back to its owner, who starts afresh. */
  private handBack(task: TaskRecord): void {
    const key = handBackKey(task.projectId, task.id, task.owner);
    this.handedBack.set(key, (this.handedBack.get(key) ?? 0) + 1);
    this.carriedOn.delete(`${task.projectId}/${task.id}`);
  }

  /** A task was handed in, or closed: no owner's hand-backs count. */
  private startOver(task: TaskRecord): void {
    const prefix = `${task.projectId}/${task.id}/`;
    for (const key of this.handedBack.keys()) {
      if (key.startsWith(prefix)) this.handedBack.delete(key);
    }
    this.carriedOn.delete(`${task.projectId}/${task.id}`);
  }

  /**
   * Refuse to hand a blocked task to the same owner once more: a small model
   * does so for ever, and each round costs the owner's turns. The user hears
   * of it once.
   */
  private async refuseHandBack(task: TaskRecord): Promise<string> {
    const key = handBackKey(task.projectId, task.id, task.owner);
    const times = this.handedBack.get(key) ?? 0;
    if (times === MAX_HAND_BACKS) {
      this.handedBack.set(key, times + 1);
      const why = task.note === undefined ? '' : `\n\n> ${quoted(task.note)}`;
      await notifyUser(this.deps.database.messages, {
        subject: `Task ${task.id} is stuck: ${task.title}`,
        markdown: `Its owner got it back ${MAX_HAND_BACKS} times and it was blocked again each time, so the project manager can't hand it back once more.${why}\n\nThe project manager can give it to someone else, or replace it. To help its owner yourself, write to it with \`ai-office message send worker:${task.owner!} "<text>" --project ${task.projectId}\`; it can still take the task up and hand it in. Or call it off with \`ai-office task cancel ${task.id} --project ${task.projectId}\`.`,
        projectId: task.projectId,
        metadata: { projectId: task.projectId, taskId: task.id },
      });
      await this.saveCounts(task);
    }
    return `${task.id} went back to its owner ${MAX_HAND_BACKS} times and was blocked again each time: it can't go back once more. ${INSTEAD_OF_HAND_BACK}`;
  }

  /** What a manager can do with a task whose required checks failed. */
  private afterFailure(task: Task): string {
    if (task.status !== 'review') {
      return 'Give it to a worker with task_assign, or cancel it.';
    }
    const back = this.maySendBack(task.projectId, task.id)
      ? "Send it back with status 'ready' and a note on what to fix, or cancel it"
      : "It was sent back before and can't be again: cancel it";
    return `${back} and tell the user with escalate. Only the user can change the checks, in ${CHECKS_FILE}.`;
  }

  /** Keep a run with its task, and record it. */
  private saveRun(
    task: TaskRecord,
    results: CheckResult[],
    bounces: number,
    sentBack: boolean
  ): void {
    // Nothing applies any more: an earlier run says nothing about this one
    task.checkRun =
      results.length === 0
        ? undefined
        : { at: new Date().toISOString(), results, bounces };
    if (results.length === 0) return;
    emitSafely(this.deps.events, {
      type: 'task.checks',
      actor: 'system',
      projectId: task.projectId,
      data: {
        taskId: task.id,
        owner: task.owner,
        sentBack,
        results: results.map(eventResult),
      },
    });
  }

  /**
   * Keep what was wrong with a task, for the lessons drafted when the project
   * is completed (ADR-025). The task itself only has its last note.
   */
  private async remember(
    task: Task,
    note: string | undefined,
    checkId?: string
  ): Promise<void> {
    const position = (await this.ownerOf(task))?.config.position;
    if (position === undefined || note === undefined || note.trim() === '') {
      return;
    }
    try {
      await this.deps.database.lessonProposals.addReview({
        projectId: task.projectId,
        taskId: task.id,
        position,
        checkId,
        note: note.trim(),
      });
    } catch (error) {
      // The review is worth more than what is learned from it
      Logger.warn(`Could not keep what was wrong with ${task.id}`, {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * Count a review that sends a task back. A small model can hold work to a
   * standard it can't meet itself, e.g. counting syllables, for ever.
   */
  private sendBack(projectId: ProjectId, taskId: string): void {
    const key = `${projectId}/${taskId}`;
    const times = this.sentBack.get(key) ?? 0;
    if (times >= MAX_SEND_BACKS) {
      throw new AIOfficeError(
        `${taskId} was sent back ${times === 1 ? 'once' : `${times} times`} already. Accept it with status 'done' if it is good enough, or cancel it and tell the user with escalate.`
      );
    }
    this.sentBack.set(key, times + 1);
  }

  /**
   * A turn of the owner ended with its task still in progress, and nothing
   * would wake it again. The task goes back to it, twice at most; then it is
   * blocked, so that the manager hears of it.
   */
  async carryOn(
    actor: TaskActor,
    taskId: string,
    cutShort = false
  ): Promise<void> {
    const task = (await this.tasksOf(actor.projectId)).find(
      t => t.id === taskId && t.owner === actor.workerId
    );
    // Started, or handed out and never started
    if (task?.status !== 'in_progress' && task?.status !== 'ready') return;
    const key = `${actor.projectId}/${taskId}`;
    // Something queued will wake the owner for it already
    if (
      (await this.queued(task.messageId)) ||
      (await this.queued(this.carryOns.get(key)))
    ) {
      return;
    }
    const times = this.carriedOn.get(key) ?? 0;
    if (times >= MAX_CARRY_ONS) {
      await this.block(
        actor,
        taskId,
        cutShort
          ? `Its owner used ${times + 1} turns without handing it in; the last one was stopped at its limit on steps or tokens. It may be nearly done, or too big for one task: look at its files.`
          : `Its owner ended ${times + 1} turns without handing it in or saying what stops it.`
      );
      return;
    }
    this.carriedOn.set(key, times + 1);
    const id = newId();
    this.carryOns.set(key, id);
    await this.deps.messageBus.publish({
      id,
      from: `worker:${actor.workerId}`,
      to: `worker:${actor.workerId}`,
      intent: 'delegate',
      lane: 'task',
      subject: `Task ${taskId} (continued): ${task.title}`,
      markdown: `Task ${taskId} is not finished: ${task.title}\n\nDefinition of done: ${task.definitionOfDone}\n\n${cutShort ? CUT_SHORT : ''}Finish it and hand it in with task_submit, or say what stops you with task_block.${failures(task)}`,
      projectId: actor.projectId,
      metadata: { projectId: actor.projectId, taskId },
      createdAt: new Date().toISOString(),
    });
    await this.saveCounts(task);
  }

  /**
   * A message to a worker failed for good. If it was to work on a task, no
   * other message would wake its owner for it: the task is blocked, so that
   * the manager hears of it.
   */
  async ownerGaveUp(workerId: string, messageId: string): Promise<void> {
    const message = await this.deps.database.messages.get(messageId);
    const taskId = message?.metadata?.['taskId'];
    const projectId = message?.projectId;
    if (typeof taskId !== 'string' || projectId === undefined) return;
    const task = (await this.tasksOf(projectId)).find(
      t => t.id === taskId && t.owner === workerId
    );
    if (task?.status !== 'in_progress' && task?.status !== 'ready') return;
    // Handed out again since: that message will wake the owner
    if (
      (await this.queued(task.messageId)) ||
      (await this.queued(this.carryOns.get(`${projectId}/${taskId}`)))
    ) {
      return;
    }
    const error = shortened(message?.lastError ?? 'unknown');
    await this.block(
      { workerId, projectId },
      taskId,
      `The office blocked it: its owner's turns on it failed, and it won't be tried again (attempts: ${message?.attempts ?? 0}). Last error: ${error}`
    );
  }

  async noteWrite(actor: TaskActor, file: string): Promise<void> {
    const open = (await this.mine(actor)).filter(t =>
      WORKED_ON.includes(t.status)
    );
    // The task being worked on; a ready one only if none is started
    const started = open.filter(t => t.status === 'in_progress');
    for (const task of started.length > 0 ? started : open) {
      const key = `${actor.projectId}/${task.id}`;
      this.written.set(key, (this.written.get(key) ?? new Set()).add(file));
    }
  }

  writtenFor(projectId: ProjectId, taskId: string): readonly string[] {
    return [...(this.written.get(`${projectId}/${taskId}`) ?? [])];
  }

  /** Whether a review may still send the task back. */
  maySendBack(projectId: ProjectId, taskId: string): boolean {
    return (this.sentBack.get(`${projectId}/${taskId}`) ?? 0) < MAX_SEND_BACKS;
  }

  /** Whether a blocked task may still go back to `owner`. */
  mayHandBack(
    projectId: ProjectId,
    taskId: string,
    owner: string | undefined
  ): boolean {
    if (owner === undefined) return true;
    return (
      (this.handedBack.get(handBackKey(projectId, taskId, owner)) ?? 0) <
      MAX_HAND_BACKS
    );
  }

  /** Why a project can't be completed yet: its unfinished tasks. */
  async openTasks(projectId: ProjectId): Promise<Task[]> {
    const tasks = await this.list(projectId);
    return tasks.filter(t => !CLOSED_TASK_STATUSES.includes(t.status));
  }

  /**
   * Run `decide` on the board with no change to it in between: whatever it
   * concludes from the tasks still holds when it acts.
   */
  settle<T>(
    projectId: ProjectId,
    decide: (tasks: Task[]) => Promise<T>
  ): Promise<T> {
    const run = this.queue.then(async () =>
      decide((await this.tasksOf(projectId)).map(publicTask))
    );
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Hand out every ready task; used when a project starts executing. */
  dispatch(projectId: ProjectId): Promise<void> {
    return this.change(projectId, async () => undefined);
  }

  /**
   * A worker is gone: its unfinished tasks lose their owner and go back to
   * their manager.
   */
  async releaseOwner(workerId: string): Promise<void> {
    const open = await this.repo.openOf(workerId);
    for (const projectId of new Set(open.map(t => t.projectId))) {
      await this.change(projectId, async tasks => {
        const released = tasks.filter(
          t => t.owner === workerId && !CLOSED_TASK_STATUSES.includes(t.status)
        );
        for (const task of released) {
          await this.withdraw(task);
          const from = task.status;
          task.owner = undefined;
          task.status = 'todo';
          await this.touch('system', task, from);
        }
        const ids = released.map(t => t.id).join(', ');
        await this.tellManager(projectId, 'system', {
          subject: 'Tasks need a new owner',
          markdown: `A worker left the team. Assign these tasks again: ${ids}.`,
        });
      });
    }
  }

  private get repo() {
    return this.deps.database.tasks;
  }

  /**
   * A project's tasks. Their counts are read back first, so `maySendBack` and
   * `mayHandBack` can be asked once this has run.
   */
  private async tasksOf(projectId: ProjectId): Promise<TaskRecord[]> {
    if (!this.restored.has(projectId)) await this.restore(projectId);
    return this.repo.list(projectId);
  }

  private async restore(projectId: ProjectId): Promise<void> {
    const saved = await this.repo.loopCounts(projectId);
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
        this.handedBack.set(handBackKey(projectId, taskId, owner), times);
      }
    }
  }

  /** What is counted on a task now, as it is saved. */
  private countsOf(task: Task): LoopCounts | undefined {
    const key = `${task.projectId}/${task.id}`;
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

  private save(task: TaskRecord): Promise<void> {
    return this.repo.save(task, this.countsOf(task));
  }

  private saveCounts(task: Task): Promise<void> {
    return this.repo.saveCounts(task.projectId, task.id, this.countsOf(task));
  }

  private work(
    actor: TaskActor,
    taskId: string,
    move: keyof typeof WORKER_MOVES,
    note: string | undefined,
    submission?: TaskSubmission,
    results: CheckResult[] = []
  ): Promise<Task> {
    return this.change(actor.projectId, async tasks => {
      const task = find(tasks, taskId);
      assertMove(task, actor, move);
      const { to } = WORKER_MOVES[move];
      // A hand-out still queued for this task is out of date: its owner is
      // on it already, and would start it again after it is done
      await this.withdraw(task);
      const previous = task.status;
      if (move === 'submit') {
        // A new hand-in is a new review
        this.refused.delete(`${task.projectId}/${task.id}`);
        this.startOver(task);
        const bounces = task.checkRun?.bounces ?? 0;
        const sentBack =
          bounces < MAX_CHECK_BOUNCES &&
          results.some(r => r.required && r.outcome === 'failed');
        this.saveRun(task, results, sentBack ? bounces + 1 : bounces, sentBack);
        for (const failed of failedChecks(task.checkRun)) {
          await this.remember(task, renderChecks([failed]), failed.id);
        }
        if (sentBack) {
          task.status = 'in_progress';
          await this.touch(actor.workerId, task, previous);
          return task;
        }
      }
      task.status = to;
      const from = `worker:${actor.workerId}` as const;
      if (note !== undefined) {
        task.note = note;
        task.noteBy = from;
      }
      await this.touch(actor.workerId, task, previous);
      if (move !== 'start') {
        const verb = move === 'block' ? 'blocked' : 'submitted';
        // The worker's own words are material for the manager (ADR-024)
        const said =
          note === undefined ? '' : wrapExternal(note, 'worker', from);
        await this.tellManager(actor.projectId, from, {
          subject: `Task ${task.id} ${verb}: ${task.title}`,
          markdown:
            move === 'block'
              ? `Task ${task.id} is blocked: ${said}${failures(task)}`
              : (submission?.render(task) ??
                  `Task ${task.id} is ready for review.\n\n${said}`) +
                this.findings(task),
          metadata:
            submission === undefined
              ? { taskId: task.id }
              : {
                  template: 'task_submission',
                  fields: submission.fields,
                  taskId: task.id,
                },
        });
      }
      return task;
    });
  }

  /** What the checks found, for the reviewer of a task. */
  private findings(task: Task): string {
    if (task.checkRun === undefined) return '';
    const { results, bounces } = task.checkRun;
    const head = `\n\nChecks run when it was handed in:\n\n${renderChecks(results, { marked: true })}`;
    return failedChecks(task.checkRun).length === 0
      ? head
      : `${head}\n\nIts owner got it back ${bounces} times for failed checks and did not get them to pass. You can't accept it like this. ${this.afterFailure(task)}`;
  }

  /**
   * Apply a change to a project's board, then move tasks along: ready when
   * their dependencies are finished, and handed to their owner.
   */
  private change<T>(
    projectId: ProjectId,
    apply: (tasks: TaskRecord[]) => Promise<T>
  ): Promise<T> {
    const run = this.queue.then(async () => {
      const project = this.deps.project(projectId);
      if (project === undefined) {
        throw new NotFoundError('Project', projectId);
      }
      if (['completed', 'archived', 'cancelled'].includes(project.status)) {
        throw new AIOfficeError(`The project is ${project.status}`);
      }
      const tasks = await this.tasksOf(projectId);
      const result = await apply(tasks);
      await this.advance(project, tasks);
      await this.render(project, tasks);
      return (
        isTask(result) ? publicTask(find(tasks, result.id)) : result
      ) as T;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Readiness from dependencies, then hand-outs. */
  private async advance(project: Project, tasks: TaskRecord[]): Promise<void> {
    const closed = new Set(
      tasks.filter(t => CLOSED_TASK_STATUSES.includes(t.status)).map(t => t.id)
    );
    for (const task of tasks) {
      const met = task.dependsOn.every(id => closed.has(id));
      if (task.status === 'todo' && met) {
        task.status = 'ready';
        await this.touch('system', task, 'todo');
      } else if (task.status === 'ready' && !met) {
        await this.withdraw(task);
        task.status = 'todo';
        await this.touch('system', task, 'ready');
      }
    }
    if (project.status !== 'executing') return;
    for (const task of tasks) {
      if (task.status !== 'ready') continue;
      if (task.owner === undefined || task.messageId !== undefined) continue;
      await this.handOut(task);
    }
  }

  private async handOut(task: TaskRecord): Promise<void> {
    const messageId = newId();
    const checks = await this.checksNote(task);
    const lessons = await this.lessonsNote(task);
    const finished =
      task.dependsOn.length === 0
        ? ''
        : `\n\nIt builds on: ${task.dependsOn.join(', ')}.`;
    try {
      await this.deps.messageBus.publish({
        id: messageId,
        from: await this.managerAddress(task),
        to: `worker:${task.owner!}`,
        intent: 'delegate',
        lane: 'task',
        subject: `Task ${task.id}: ${task.title}`,
        markdown: `You are assigned task ${task.id}: ${task.title}\n\n${task.description}\n\nDefinition of done: ${task.definitionOfDone}${finished}${task.note === undefined ? '' : `\n\nNote: ${noteForModel(task)}`}${lessons}\n\nCall task_start('${task.id}') when you begin, task_submit when it meets its definition of done, or task_block if you can't go on.${checks}`,
        projectId: task.projectId,
        metadata: { projectId: task.projectId, taskId: task.id },
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      // Handed out at the next change of the board
      Logger.warn(`Could not hand out task ${task.id}`, {
        projectId: task.projectId,
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    task.messageId = messageId;
    await this.save(task);
  }

  /** What earlier reviews taught the position of the task's owner. */
  private async lessonsNote(task: TaskRecord): Promise<string> {
    const project = this.deps.project(task.projectId);
    const owner = await this.ownerOf(task);
    if (project === undefined || owner === undefined) return '';
    const lessons =
      this.deps.lessons?.(owner.config.position, project.rootDirectory) ?? [];
    return lessons.length === 0
      ? ''
      : `\n\nLessons from earlier reviews, for the parts of this task they fit:\n${lessons.map(l => `- ${l}`).join('\n')}`;
  }

  /** The checks the owner of a task will be judged by. */
  private async checksNote(task: TaskRecord): Promise<string> {
    const project = this.deps.project(task.projectId);
    if (this.deps.checks === undefined || project === undefined) return '';
    const checks = await this.deps.checks.applying(
      project,
      await this.ownerOf(task),
      task
    );
    return checks.length === 0
      ? ''
      : `\n\nThese checks run when you hand it in, and a failed one means it isn't finished:\n${renderDefinitions(checks)}${failures(task)}`;
  }

  /** Whether a message is queued and not yet taken. */
  private async queued(id: string | undefined): Promise<boolean> {
    if (id === undefined) return false;
    return (await this.deps.database.messages.get(id))?.status === 'pending';
  }

  /**
   * Take back a hand-out, or a carry-on, the owner has not started on. One a
   * turn has taken is left to that turn.
   */
  private async withdraw(task: TaskRecord): Promise<void> {
    const key = `${task.projectId}/${task.id}`;
    const carryOn = this.carryOns.get(key);
    if (carryOn !== undefined) {
      await this.deps.database.messages.setStatus(carryOn, 'cancelled', [
        'pending',
      ]);
      this.carryOns.delete(key);
    }
    if (task.messageId === undefined) return;
    await this.deps.database.messages.setStatus(task.messageId, 'cancelled', [
      'pending',
    ]);
    task.messageId = undefined;
  }

  private async managerAddress(task: Task): Promise<Address> {
    const managers = (await this.members(task.projectId)).filter(w =>
      isProjectManager(w.config)
    );
    const own =
      managers.find(
        w =>
          task.workstream !== undefined &&
          w.config.workstream === task.workstream
      ) ??
      managers.find(w => w.config.lead === true) ??
      managers[0];
    return own === undefined ? 'ceo' : `worker:${own.id}`;
  }

  private async tellManager(
    projectId: ProjectId,
    from: string,
    message: Pick<Message, 'subject' | 'markdown' | 'metadata'>
  ): Promise<void> {
    try {
      await this.deps.messageBus.publish({
        id: newId(),
        from: from === 'system' ? 'ceo' : (from as Address),
        to: `pm:${projectId}`,
        intent: 'inform',
        ...message,
        projectId,
        metadata: { ...message.metadata, projectId },
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      Logger.warn('Could not tell the project manager', {
        projectId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async members(projectId: ProjectId): Promise<WorkerRecord[]> {
    return (await this.deps.database.workers.listActive()).filter(
      w => w.config.current_project === projectId
    );
  }

  /**
   * The project's workers, and those who left it after a task of theirs was
   * accepted: the result is their work too.
   */
  private async contributors(projectId: ProjectId): Promise<WorkerRecord[]> {
    const members = await this.members(projectId);
    const owners = new Set(
      (await this.repo.list(projectId))
        .filter(t => t.status === 'done')
        .map(t => t.owner)
    );
    for (const member of members) owners.delete(member.id);
    const gone = (await this.deps.database.workers.list()).filter(w =>
      owners.has(w.id)
    );
    return [...members, ...gone];
  }

  private async manager(actor: TaskActor): Promise<WorkerRecord> {
    const record = (await this.members(actor.projectId)).find(
      w => w.id === actor.workerId
    );
    if (record === undefined || !isProjectManager(record.config)) {
      throw new AIOfficeError(
        'Only a project manager of the project can do that'
      );
    }
    return record;
  }

  /** The worker of the project meant by an id or a name. */
  private async assignable(
    projectId: ProjectId,
    ref: string
  ): Promise<WorkerRecord> {
    const workers = (await this.members(projectId)).filter(
      w => !isProjectManager(w.config)
    );
    const target = ref.replace(/^worker:/, '').toLowerCase();
    const found =
      workers.find(w => w.id.toLowerCase() === target) ??
      workers.find(w => w.config.name.toLowerCase() === target);
    if (found === undefined) {
      const names = workers.map(w => `${w.config.name} ('${w.id}')`);
      throw new AIOfficeError(
        `No worker "${ref}" in this project. Workers: ${names.join(', ') || 'none'}`
      );
    }
    return found;
  }

  /** Dependencies that exist and don't lead back to the task. */
  private dependencies(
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

  private async touch(
    actor: string,
    task: TaskRecord,
    from: TaskStatus | undefined
  ): Promise<void> {
    task.updatedAt = new Date().toISOString();
    // A closed task keeps no counts; they are forgotten once that is saved
    const closed = CLOSED_TASK_STATUSES.includes(task.status);
    if (task.status === 'done') {
      await this.deps.database.db.transaction(async tx => {
        const repo = new TaskRepository(tx);
        await repo.save(task);
        await repo.forgetHandBacks(task.projectId);
      });
    } else if (closed) {
      await this.repo.save(task);
    } else {
      await this.save(task);
    }
    if (closed) {
      // Reviews of it are over
      const key = `${task.projectId}/${task.id}`;
      this.written.delete(key);
      this.sentBack.delete(key);
      this.refused.delete(key);
      this.carriedOn.delete(key);
      this.startOver(task);
    }
    if (task.status === 'done') {
      // What another task waited for may be there now
      for (const other of this.handedBack.keys()) {
        if (other.startsWith(`${task.projectId}/`)) {
          this.handedBack.delete(other);
        }
      }
    }
    this.record(actor, task, from);
  }

  private record(
    actor: string,
    task: Task,
    from: TaskStatus | undefined
  ): void {
    const workerActor =
      actor === 'system' || actor === 'user' ? actor : `worker:${actor}`;
    emitSafely(this.deps.events, {
      type: from === undefined ? 'task.created' : 'task.updated',
      actor: workerActor,
      projectId: task.projectId,
      data: { taskId: task.id, from, to: task.status, owner: task.owner },
    });
  }

  /** Show the board in project.md. */
  private async render(project: Project, tasks: Task[]): Promise<void> {
    try {
      const names = new Map(
        (await this.deps.database.workers.list()).map(w => [
          w.id,
          w.config.name,
        ])
      );
      await new ProjectDocument(project.rootDirectory).update(doc =>
        doc.set(
          'Tasks',
          renderBoard(tasks, id => names.get(id) ?? id)
        )
      );
    } catch (error) {
      Logger.warn('Could not show the board in project.md', {
        projectId: project.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

/** The key of a task's hand-backs to one owner. */
function handBackKey(
  projectId: ProjectId,
  taskId: string,
  owner: string | undefined
): string {
  return `${projectId}/${taskId}/${owner ?? ''}`;
}

/** Said to an owner whose last turn was stopped, so it doesn't start over. */
const CUT_SHORT =
  "Your last turn was stopped at its limit before you handed it in. Go on from where you were and don't start over: if the work already meets the definition of done, hand it in first.\n\n";

/** A result for the event log, without its output. */
function eventResult(result: CheckResult): CheckEventResult {
  return {
    id: result.id,
    outcome: result.outcome,
    required: result.required,
    exitCode: result.exitCode,
    durationMs: result.durationMs,
  };
}

function find(tasks: readonly TaskRecord[], id: string): TaskRecord {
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

/** Throws unless `actor` may do this with the task. */
function assertMove(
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

/**
 * A check that failed, and can't run just now, still failed: without its
 * sandbox a task isn't better. One the user changed is judged as it is now.
 */
function stillFailed(run: CheckRun, now: CheckResult): CheckResult {
  const before = failedChecks(run).find(
    r => r.id === now.id && r.command === now.command && r.image === now.image
  );
  return before !== undefined && now.required && now.outcome === 'not_run'
    ? before
    : now;
}

/** A task starts over with its owner, or a new one. */
function forgetBounces(task: TaskRecord): void {
  if (task.checkRun !== undefined) {
    task.checkRun = { ...task.checkRun, bounces: 0 };
  }
}

/** What failed the last time, for an owner that has the task back. */
function failures(task: Task): string {
  const failed = failedChecks(task.checkRun);
  return failed.length === 0
    ? ''
    : `\n\nWhen it was last handed in, these checks failed:\n\n${renderChecks(failed, { marked: true })}`;
}

/** Text as the lines of a markdown quote, after its first `> `. */
/** Most of an error that a task's note keeps; the user's notice has it all. */
const MAX_NOTED_ERROR = 500;

function shortened(error: string): string {
  const text = error.trim();
  return text.length <= MAX_NOTED_ERROR
    ? text
    : `${text.slice(0, MAX_NOTED_ERROR - 1)}…`;
}

function quoted(text: string): string {
  return text.trim().replace(/\n/g, '\n> ');
}

function required(field: string, value: string): string {
  const text = value.trim();
  if (text === '') throw new AIOfficeError(`${field} must not be empty`);
  return text;
}

function isTask(value: unknown): value is Task {
  return typeof value === 'object' && value !== null && 'dependsOn' in value;
}

function publicTask({ messageId: _, ...task }: TaskRecord): Task {
  return task;
}
