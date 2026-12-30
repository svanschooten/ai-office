/**
 * The task board over office.db: the rules of who may change what, readiness
 * by dependencies, handing ready tasks to their owners and telling the
 * project manager about blocked and submitted work. Everything here is
 * mechanical; no model is asked.
 */

import {
  AIOfficeError,
  ConflictError,
  NotFoundError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import {
  ENDED_PROJECT_STATES,
  InvalidTransition,
  type ProjectState,
} from '@svanschooten/ai-office-core/lifecycle';
import { newId } from '@svanschooten/ai-office-core/ids';
import { wrapExternal } from '@svanschooten/ai-office-core/external-content';
import { Logger } from '@svanschooten/ai-office-core/logger';
import {
  CheckResult,
  MAX_CHECK_BOUNCES,
  checkLine,
  failedChecks,
  renderChecks,
} from '@svanschooten/ai-office-core/checks';
import type { MessageBus } from '@svanschooten/ai-office-core/message-bus';
import type { EventSink } from '@svanschooten/ai-office-core/events';
import { ProjectDocument } from '@svanschooten/ai-office-core/project-document';
import {
  CLOSED_TASK_STATUSES,
  NewTask,
  RunAgain,
  Task,
  TaskActor,
  TaskBoard,
  TaskChanges,
  TaskRun,
  TaskStatus,
  TaskSubmission,
  noteForModel,
  renderBoard,
} from '@svanschooten/ai-office-core/tasks';
import type { TaskReturn } from '@svanschooten/ai-office-core/save-points';
import type { Project, ProjectId } from '@svanschooten/ai-office-core/types';
import type { SavePointRecord } from '../store/repositories/save-points';
import { TaskRecord, TaskRepository } from '../store/repositories/tasks';
import type { OfficeDatabase } from '../store/office-database';
import { emitSafely } from './event-bus';
import type { TaskChecks } from './task-checks';
import { BoardChecks } from './tasks/checks';
import { BoardCheckpoints } from './tasks/checkpoints';
import { MAX_HAND_BACKS, TaskCounts } from './tasks/counts';
import { LessonsFor, TaskMessages } from './tasks/messages';
import { TaskRuns, runLines } from './tasks/runs';
import { StuckRuns, outputNote, runAgain } from './tasks/reruns';
import { TaskReviews, failures } from './tasks/reviews';
import {
  WORKER_MOVES,
  applicable,
  assertMove,
  dependencies,
  find,
  forgetBounces,
  isTask,
  managerMove,
  publicTask,
  required,
  stillFailed,
} from './tasks/rules';
import { changeAsked, changeTitle } from './tasks/user-change';
import { againNote, returning, takenBack } from './tasks/take-back';
import { TaskTeam } from './tasks/team';

export interface TaskBoardDeps {
  database: OfficeDatabase;
  messageBus: MessageBus;
  events: EventSink;
  project: (id: ProjectId) => Project | undefined;
  /** The most checkpoints a plan may propose; none when unset. */
  maxProposed?: (() => number) | undefined;
  /** Runs the checks of a task that is handed in; without it, none do. */
  checks?: TaskChecks | undefined;
  /** The lessons for a position (ADR-025), sent along with its tasks. */
  lessons?: LessonsFor | undefined;
  /** Told after each change whether nothing goes on before the user answers. */
  waitsForUser?: ((projectId: ProjectId, waits: boolean) => void) | undefined;
  /** What the office does about a small job, which has no manager. */
  jobs?: JobSteps | undefined;
}

export interface JobSteps {
  /** Its worker handed it in, and its checks pass. */
  done(projectId: ProjectId): Promise<void>;
  /** Its worker can't go on. */
  stopped(task: Task): Promise<void>;
}

/** Statuses a PM can set that leave a pending hand-out with its owner. */
const STILL_HANDED_OUT: readonly TaskStatus[] = ['in_progress', 'blocked'];
/** How often a task goes back to an owner whose turn ended without it. */
const MAX_CARRY_ONS = 2;
/** When a small job is done, for its worker. */
const JOB_DONE =
  'All that the user asks for is done, and nothing else is changed. The summary you hand in is what the user reads: it says what you did and where it is. If the user asks for an answer instead of a file, the summary is that answer, in full.';

/** Where a small job goes when it is handed in: nobody reviews it. */
const jobStatus = (failed: readonly CheckResult[]): TaskStatus =>
  failed.length === 0 ? 'done' : 'blocked';

/** A file its owner writes counts for a task in these. */
const WORKED_ON: readonly TaskStatus[] = ['ready', 'in_progress', 'blocked'];

export class TaskBoardService implements TaskBoard {
  /** One change at a time: ids, dependencies and hand-outs stay consistent. */
  private queue: Promise<unknown> = Promise.resolve();
  /** Files written per task (`project/task`); in memory, for reviews. */
  private readonly written = new Map<string, Set<string>>();
  /** The commands run per task, kept likewise. */
  private readonly runs = new Map<string, TaskRuns>();
  /** The blocked tasks whose command failed. */
  private readonly stuck = new StuckRuns();

  private readonly counts: TaskCounts;
  private readonly team: TaskTeam;
  private readonly checks: BoardChecks;
  private readonly reviews: TaskReviews;
  private readonly messages: TaskMessages;
  readonly checkpoints: BoardCheckpoints;

  constructor(private readonly deps: TaskBoardDeps) {
    this.counts = new TaskCounts(deps.database);
    this.team = new TaskTeam(deps.database);
    this.checks = new BoardChecks(deps, this.team);
    this.reviews = new TaskReviews(deps.database, this.counts, this.team);
    this.messages = new TaskMessages(deps, this.team, this.checks, this.counts);
    this.checkpoints = new BoardCheckpoints({
      ...deps,
      messages: this.messages,
      team: this.team,
      change: (projectId, apply) => this.change(projectId, apply),
      addTask: (projectId, task) => this.addForUser(projectId, task),
    });
  }

  create(actor: TaskActor, input: NewTask): Promise<Task> {
    return this.change(actor.projectId, async tasks => {
      const manager = await this.team.manager(actor);
      const owner =
        input.owner === undefined
          ? undefined
          : await this.team.assignable(actor.projectId, input.owner);
      const checks = await this.checks.named(actor.projectId, input.checks);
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
        dependsOn: dependencies(tasks, id, input.dependsOn ?? []),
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

  /**
   * Give a small job to its worker: put it on the board, or hand over what is
   * still open of it. It can be done again.
   */
  giveJob(
    projectId: ProjectId,
    workerId: string,
    description: string
  ): Promise<void> {
    return this.change(projectId, async tasks => {
      // What was called off is of before it was a job
      if (tasks.every(t => t.status === 'cancelled')) {
        const now = new Date().toISOString();
        const task: TaskRecord = {
          id: `T${await this.repo.nextNumber(projectId)}`,
          projectId,
          title: changeTitle(description),
          description,
          owner: workerId,
          status: 'todo',
          dependsOn: [],
          definitionOfDone: JOB_DONE,
          createdBy: 'user',
          createdAt: now,
          updatedAt: now,
        };
        tasks.push(task);
        await this.save(task);
        this.record('user', task, undefined);
        return;
      }
      for (const task of tasks) {
        if (CLOSED_TASK_STATUSES.includes(task.status)) continue;
        if (task.owner === workerId) continue;
        const from = task.status;
        task.owner = workerId;
        if (from !== 'blocked') task.status = 'todo';
        this.counts.forgetCarryOns(task);
        await this.touch('system', task, from);
      }
    });
  }

  /** The user helps a small job on that stopped. False when it had not. */
  goOnWithJob(
    projectId: ProjectId,
    note: string | undefined
  ): Promise<boolean> {
    return this.change(projectId, async tasks => {
      const stopped = tasks.filter(t => t.status === 'blocked');
      for (const task of stopped) {
        await this.messages.withdraw(task);
        this.counts.forget(task);
        forgetBounces(task);
        task.status = 'todo';
        task.note =
          note === undefined
            ? 'The user asks you to try again.'
            : `The user answers: ${note}`;
        task.noteBy = undefined;
        await this.touch('user', task, 'blocked');
      }
      return stopped.length > 0;
    });
  }

  assign(actor: TaskActor, taskId: string, ownerRef: string): Promise<Task> {
    return this.change(actor.projectId, async tasks => {
      await this.team.manager(actor);
      const task = find(tasks, taskId);
      if (CLOSED_TASK_STATUSES.includes(task.status)) {
        throw new AIOfficeError(`Task ${task.id} is ${task.status}`);
      }
      const owner = await this.team.assignable(actor.projectId, ownerRef);
      if (task.owner === owner.id) return task;
      if (
        task.status === 'blocked' &&
        !this.counts.mayHandBack(task, owner.id)
      ) {
        throw new AIOfficeError(
          `${task.id} went back to ${owner.config.name} ${MAX_HAND_BACKS} times already and was blocked again each time: give it to someone else, or cancel it with status 'cancelled' and add what is still missing as smaller tasks with task_create.`
        );
      }
      // Handing a task in review to someone else sends it back as well
      if (task.status === 'review') this.counts.sendBack(task);
      await this.messages.withdraw(task);
      forgetBounces(task);
      // The new owner gets all its turns; what earlier owners got back counts
      this.counts.forgetCarryOns(task);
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
    const checks = await this.checks.named(actor.projectId, changes.checks);
    const ran =
      changes.status === 'done'
        ? await this.checkAgain(actor, taskId, checks, signal)
        : undefined;
    let refused: string | undefined;
    const changed = await this.change(actor.projectId, async tasks => {
      await this.team.manager(actor);
      const task = find(tasks, taskId);
      const from = task.status;
      // Accepting or cancelling a closed task again changes nothing: not
      // saved, not logged. Any other status is checked, so that a refusal
      // says what to do instead
      if (changes.status === from && CLOSED_TASK_STATUSES.includes(from)) {
        return task;
      }
      if (changes.status !== undefined) managerMove(task, changes.status);
      // Before anything is refused for a check that no longer applies
      if (!CLOSED_TASK_STATUSES.includes(from)) {
        this.judge(task, checks, from === 'review' ? ran : undefined);
      }
      const why = this.reviews.refusal(task, changes.status);
      if (why !== undefined) {
        refused = await this.reviews.refuse(task, why, () =>
          this.touch(actor.workerId, task, from)
        );
        // What the checks found now is why it is refused
        await this.save(task);
        return task;
      }
      const handingBack =
        from === 'blocked' &&
        task.owner !== undefined &&
        (changes.status === 'ready' || changes.status === 'todo');
      if (handingBack && !this.counts.mayHandBack(task, task.owner)) {
        refused = await this.reviews.refuseHandBack(task);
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
        task.dependsOn = dependencies(tasks, task.id, changes.dependsOn);
      }
      if (changes.note !== undefined) {
        task.note = changes.note;
        task.noteBy = undefined;
      }
      // Counted once nothing can refuse the change any more
      if (handingBack) this.counts.handBack(task);
      if (sendingBack) {
        this.counts.sendBack(task);
        await this.reviews.remember(task, changes.note);
      }
      if (sendingBack || (from === 'blocked' && changes.status === 'ready')) {
        forgetBounces(task);
      }
      if (changes.status !== undefined) {
        // A hand-out the owner hasn't picked up is out of date now, unless
        // the task stays with its owner as it is. `ready` hands it out
        // again, if its dependencies allow it.
        if (!STILL_HANDED_OUT.includes(changes.status)) {
          await this.messages.withdraw(task);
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

  /**
   * Judge a task by other checks, if any are given, and by what they found
   * now. What dropped ones found is forgotten; the required ones still run
   * when the project is completed. The caller saves the task.
   */
  private judge(
    task: TaskRecord,
    checks: string[] | undefined,
    ran: CheckResult[] | undefined
  ): void {
    if (checks !== undefined) task.checks = checks;
    const run = task.checkRun;
    if (ran !== undefined) {
      const results = applicable(task, ran).map(result =>
        run === undefined ? result : stillFailed(run, result)
      );
      this.checks.saveRun(task, results, run?.bounces ?? 0, false);
    } else if (checks !== undefined && run !== undefined) {
      const results = applicable(task, run.results);
      task.checkRun = results.length === 0 ? undefined : { ...run, results };
    }
  }

  /** The user calls off a task; its project manager hears of it. */
  async cancel(projectId: ProjectId, taskId: string): Promise<Task> {
    const cancelled = await this.change(projectId, async tasks => {
      const task = find(tasks, taskId);
      if (CLOSED_TASK_STATUSES.includes(task.status)) {
        throw new InvalidTransition('task', task.status, 'cancel');
      }
      if (
        this.isJob(projectId) &&
        !tasks.some(other => other.status === 'done')
      ) {
        throw new ConflictError(
          `${task.id} is all there is of this small job. Call the job off instead: ai-office project cancel ${projectId}`
        );
      }
      await this.messages.withdraw(task);
      const from = task.status;
      task.status = 'cancelled';
      await this.touch('user', task, from);
      await this.messages.tellManager(projectId, 'user', {
        subject: `Task ${task.id} cancelled: ${task.title}`,
        markdown: `The user cancelled task ${task.id}. Adjust the work that depends on it if needed.`,
        metadata: { taskId: task.id },
      });
      return task;
    });
    // A change that is called off: the job is as done as it was
    if (this.isJob(projectId)) await this.deps.jobs?.done(projectId);
    return cancelled;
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
        await this.messages.withdraw(task);
        const from = task.status;
        task.status = 'cancelled';
        await this.touch('user', task, from);
      }
      await this.render(project, tasks);
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Put the change that the user asks for in a completed project on the board,
   * and tell its manager. As an open task it can't be forgotten: the project
   * isn't complete before it is closed. `goOn` makes the project run again.
   */
  askForChange(
    projectId: ProjectId,
    change: string,
    goOn: () => Promise<void>,
    /** Who does it, in a small job: it has no manager to give it out. */
    owner?: string
  ): Promise<Task> {
    return this.change(
      projectId,
      async tasks => {
        const task = await this.addForUser(projectId, {
          title: changeTitle(change),
          description: `The user looked at the finished ${this.isJob(projectId) ? 'job' : 'project'}, and asks for this change:\n\n${change}`,
          owner,
          definitionOfDone:
            'All that the user asks for here is in the result, and what worked before still works.',
        });
        await goOn();
        tasks.push(task);
        await this.messages.tellManager(
          projectId,
          'system',
          {
            subject: `The user asks for a change: ${task.title}`,
            markdown: changeAsked(
              task.id,
              change,
              await this.team.members(projectId)
            ),
            metadata: { taskId: task.id },
          },
          'delegate'
        );
        return task;
      },
      ['completed']
    );
  }

  /** A task of the user's, which the manager still has to give to someone. */
  private async addForUser(
    projectId: ProjectId,
    task: Pick<TaskRecord, 'title' | 'description' | 'definitionOfDone'> & {
      owner?: string | undefined;
    }
  ): Promise<TaskRecord> {
    const now = new Date().toISOString();
    const added: TaskRecord = {
      ...task,
      id: `T${await this.repo.nextNumber(projectId)}`,
      projectId,
      status: 'todo',
      dependsOn: [],
      createdBy: 'user',
      createdAt: now,
      updatedAt: now,
    };
    await this.save(added);
    this.record('user', added, undefined);
    return added;
  }

  /**
   * The files of a project went back to a save point: its tasks go along, and
   * its manager and their owners hear of it. Doing it again changes nothing.
   */
  takeBack(
    projectId: ProjectId,
    point: Pick<SavePointRecord, 'id' | 'createdAt' | 'board'>
  ): Promise<TaskReturn[]> {
    const then = new Map(point.board.map(task => [task.id, task]));
    return this.change(projectId, async tasks => {
      const changes = returning(tasks, point.board);
      const team = await this.team.members(projectId);
      const back = new Map(changes.map(({ id, to }) => [id, to]));
      const unowned: string[] = [];
      const reviews: TaskRecord[] = [];
      for (const task of tasks) {
        const { id, status: from } = task;
        // One that was handed out already is told of again, too
        const told = from === 'ready' && task.messageId !== undefined;
        const waits = from === 'review' && !back.has(id);
        if (!back.has(id) && !told && !waits) continue;
        const to = back.get(id) ?? (told ? 'todo' : from);
        await this.messages.withdraw(task);
        await this.messages.withdrawNews(task);
        this.counts.forget(task);
        // What was written and run for it is gone, too
        this.written.delete(`${projectId}/${id}`);
        this.runs.delete(`${projectId}/${id}`);
        const was = to === 'todo' ? undefined : then.get(id);
        task.status = to;
        task.checkRun = was?.checkRun;
        task.note =
          to === 'todo' ? againNote(point.id, point.createdAt) : was?.note;
        task.noteBy = was?.noteBy;
        // Who made it may have left since it was accepted
        if (to !== 'done' && !team.some(w => w.id === task.owner)) {
          task.owner = undefined;
          unowned.push(id);
        }
        if (to === 'review') reviews.push(task);
        await this.touch('user', task, from);
      }
      await this.checkpoints.takenBack(projectId, tasks);
      await this.messages.tellManager(projectId, 'user', {
        subject: `The project went back to save point ${point.id}`,
        markdown: takenBack(
          point.id,
          point.createdAt,
          changes,
          unowned,
          reviews
        ),
        metadata: { savePoint: point.id },
      });
      return changes;
    });
  }

  /** The checks tasks can be judged by, for the manager that plans them. */
  checksBrief(projectId: ProjectId): Promise<string> {
    return this.checks.brief(projectId);
  }

  /**
   * The user finds the scripts a check runs right as they are now. Gives
   * those that were changed; no task shows them as changed any more.
   */
  acceptScripts(projectId: ProjectId, checkId: string): Promise<string[]> {
    const run = this.queue.then(async () => {
      const files = await this.checks.acceptScripts(projectId, checkId);
      for (const task of await this.tasksOf(projectId)) {
        const results = task.checkRun?.results ?? [];
        if (!results.some(r => r.id === checkId && r.changed !== undefined)) {
          continue;
        }
        task.checkRun = {
          ...task.checkRun!,
          results: results.map(r =>
            r.id === checkId ? { ...r, changed: undefined } : r
          ),
        };
        await (CLOSED_TASK_STATUSES.includes(task.status)
          ? this.repo.save(task)
          : this.save(task));
      }
      return files;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Run the required checks on the result of a project. */
  finalChecks(
    projectId: ProjectId,
    signal?: AbortSignal
  ): Promise<{ results: CheckResult[]; ofProject: string[] }> {
    return this.checks.final(projectId, signal);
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

  async block(
    actor: TaskActor,
    taskId: string,
    reason: string,
    signal?: AbortSignal
  ): Promise<Task> {
    const why = required('reason', reason);
    await this.refreshRun(actor, taskId, signal);
    return this.work(actor, taskId, 'block', why);
  }

  /**
   * How the failed command of a task ends now, if it failed before files were
   * written: its manager decides by it. Outside the queue of changes, as it
   * can take a minute.
   */
  private async refreshRun(
    actor: TaskActor,
    taskId: string,
    signal: AbortSignal | undefined
  ): Promise<void> {
    const runs = this.runs.get(`${actor.projectId}/${taskId}`);
    const failing = runs?.failing;
    if (runs === undefined || failing?.changedSince !== true) return;
    const mine = await this.mine(actor);
    if (!mine.some(t => t.id === taskId && WORKED_ON.includes(t.status))) {
      return;
    }
    const now = await runAgain(failing, signal);
    if (now === undefined || now === failing) return;
    if (runs.failing === failing) runs.note(now);
  }

  async recheckBlocked(actor: TaskActor, signal?: AbortSignal): Promise<void> {
    const { projectId } = actor;
    for (const { taskId, run, told } of await this.stuck.mended(
      projectId,
      signal
    )) {
      await this.settle(projectId, async tasks => {
        const task = tasks.find(t => t.id === taskId);
        if (task?.status !== 'blocked') return;
        const key = `${projectId}/${taskId}`;
        const runs = this.runsOf(key);
        runs.note(run);
        await this.messages.replace(told);
        // The message that is taken back said it: it may be about more
        const why = noteForModel(task);
        const reason =
          why === undefined ? '' : ` It was blocked with this reason: ${why}`;
        const id = await this.messages.tellManager(projectId, 'system', {
          subject: `Task ${taskId} still blocked: ${task.title}`,
          markdown: `Task ${taskId} is still blocked, but the command that failed for it succeeds now. Files were changed since, and the office ran it again.${this.lastRun(task, 'manager')}\n\nThis replaces what you heard before of that command.${reason}\n\nIf nothing else stops the task, hand it back to its owner with task_update status 'ready', and a note that the command succeeds and the task can be handed in.`,
          metadata: { taskId },
        });
        // Another of its commands may have failed, too
        this.stuck.add(key, runs.failing, id);
      });
    }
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
    const results = await this.checks.run(
      actor.projectId,
      async () => {
        const task = find(await this.tasksOf(actor.projectId), taskId);
        assertMove(task, actor, 'submit');
        return task;
      },
      signal
    );
    const task = await this.work(
      actor,
      taskId,
      'submit',
      note,
      message,
      results
    );
    // After the board let go of it, as the project is completed on the board
    if (task.status === 'done') await this.deps.jobs?.done(actor.projectId);
    return task;
  }

  /**
   * A manager accepts a task: checks that failed run again first, as the user
   * may have changed them, or mended what made them fail. So do checks it is
   * judged by since it was handed in, which never ran on it.
   */
  private async checkAgain(
    actor: TaskActor,
    taskId: string,
    checks: string[] | undefined,
    signal: AbortSignal | undefined
  ): Promise<CheckResult[] | undefined> {
    const judged = async () => {
      const task = find(await this.tasksOf(actor.projectId), taskId);
      return checks === undefined ? task : { ...task, checks };
    };
    const task = await judged();
    if (task.status !== 'review') return undefined;
    const found = applicable(task, task.checkRun?.results ?? []);
    const neverRan = (task.checks ?? []).some(
      id => !found.some(result => result.id === id)
    );
    const failed =
      task.checkRun !== undefined &&
      failedChecks({ ...task.checkRun, results: found }).length > 0;
    if (!neverRan && !failed) return undefined;
    await this.team.manager(actor);
    return this.checks.run(actor.projectId, judged, signal);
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
    // Something queued will wake the owner for it already
    if (await this.messages.waiting(task)) return;
    const times = this.counts.timesCarriedOn(task);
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
    const id = newId();
    this.counts.carryOn(task, id);
    await this.messages.carryOn(
      task,
      actor.workerId,
      id,
      cutShort,
      this.lastRun(task, 'owner')
    );
    await this.counts.save(task);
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
    if (await this.messages.waiting(task)) return;
    const error = shortened(message?.lastError ?? 'unknown');
    await this.block(
      { workerId, projectId },
      taskId,
      `The office blocked it: its owner's turns on it failed, and it won't be tried again (attempts: ${message?.attempts ?? 0}). Last error: ${error}`
    );
  }

  async noteWrite(actor: TaskActor, file: string): Promise<void> {
    for (const key of await this.workedOn(actor)) {
      this.written.set(key, (this.written.get(key) ?? new Set()).add(file));
      this.runs.get(key)?.wrote();
    }
    this.stuck.changed(actor.projectId);
  }

  async noteRun(
    actor: TaskActor,
    run: Pick<TaskRun, 'command' | 'exitCode' | 'timedOut' | 'scratch'>,
    again?: RunAgain
  ): Promise<void> {
    for (const key of await this.workedOn(actor)) {
      const by = `worker:${actor.workerId}`;
      this.runsOf(key).note({ ...run, by, changedSince: false, again });
    }
    // It may have written files, too
    this.stuck.changed(actor.projectId);
  }

  /** The keys of the tasks a worker is on; a ready one only if none is started. */
  private async workedOn(actor: TaskActor): Promise<string[]> {
    const open = (await this.mine(actor)).filter(t =>
      WORKED_ON.includes(t.status)
    );
    const started = open.filter(t => t.status === 'in_progress');
    return (started.length > 0 ? started : open).map(
      task => `${actor.projectId}/${task.id}`
    );
  }

  private runsOf(key: string): TaskRuns {
    let runs = this.runs.get(key);
    if (runs === undefined) this.runs.set(key, (runs = new TaskRuns()));
    return runs;
  }

  private lastRun(task: Task, reader: 'owner' | 'manager' = 'manager'): string {
    return runLines(this.runs.get(`${task.projectId}/${task.id}`), reader);
  }

  writtenFor(projectId: ProjectId, taskId: string): readonly string[] {
    return [...(this.written.get(`${projectId}/${taskId}`) ?? [])];
  }

  /** Whether a review may still send the task back. */
  maySendBack(projectId: ProjectId, taskId: string): boolean {
    return this.counts.maySendBack({ projectId, id: taskId });
  }

  /** Whether a blocked task may still go back to `owner`. */
  mayHandBack(
    projectId: ProjectId,
    taskId: string,
    owner: string | undefined
  ): boolean {
    return this.counts.mayHandBack({ projectId, id: taskId }, owner);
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
    const run = this.queue.then(async () => {
      const decided = await decide(
        (await this.tasksOf(projectId)).map(publicTask)
      );
      // It may have reached a checkpoint
      await this.noteWaiting(projectId);
      return decided;
    });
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
          await this.messages.withdraw(task);
          const from = task.status;
          task.owner = undefined;
          task.status = 'todo';
          await this.touch('system', task, from);
        }
        const ids = released.map(t => t.id).join(', ');
        await this.messages.tellManager(projectId, 'system', {
          subject: 'Tasks need a new owner',
          markdown: `A worker left the team. Assign these tasks again: ${ids}.`,
        });
      });
    }
  }

  /** Say whether the project only waits for the user now. */
  async noteWaiting(projectId: ProjectId): Promise<void> {
    if (this.deps.waitsForUser === undefined) return;
    const atWork = this.deps.project(projectId)?.status === 'executing';
    this.deps.waitsForUser(
      projectId,
      atWork && (await this.onlyWaits(projectId))
    );
  }

  private async onlyWaits(projectId: ProjectId): Promise<boolean> {
    if (!this.isJob(projectId)) return this.checkpoints.onlyWaits(projectId);
    // Nobody but the user helps the worker of a small job on
    const open = (await this.repo.list(projectId)).filter(
      t => !CLOSED_TASK_STATUSES.includes(t.status)
    );
    return open.length > 0 && open.every(t => t.status === 'blocked');
  }

  /** Whether the project is a small job, which has no project manager. */
  private isJob(projectId: ProjectId): boolean {
    return this.deps.project(projectId)?.kind === 'job';
  }

  private get repo() {
    return this.deps.database.tasks;
  }

  /**
   * A project's tasks. Their counts are read back first, so `maySendBack` and
   * `mayHandBack` can be asked once this has run.
   */
  private async tasksOf(projectId: ProjectId): Promise<TaskRecord[]> {
    await this.counts.restore(projectId);
    return this.repo.list(projectId);
  }

  private save(task: TaskRecord): Promise<void> {
    return this.repo.save(task, this.counts.of(task));
  }

  private work(
    actor: TaskActor,
    taskId: string,
    move: keyof typeof WORKER_MOVES,
    note: string | undefined,
    submission?: TaskSubmission,
    ran: CheckResult[] = []
  ): Promise<Task> {
    return this.change(actor.projectId, async tasks => {
      const task = find(tasks, taskId);
      assertMove(task, actor, move);
      const results = applicable(task, ran);
      const { to } = WORKER_MOVES[move];
      // A hand-out still queued for this task is out of date: its owner is
      // on it already, and would start it again after it is done
      await this.messages.withdraw(task);
      const previous = task.status;
      if (move === 'submit') {
        // A new hand-in is a new review
        this.counts.forgetRefusals(task);
        this.counts.startOver(task);
        const bounces = task.checkRun?.bounces ?? 0;
        const sentBack =
          bounces < MAX_CHECK_BOUNCES &&
          results.some(r => r.required && r.outcome === 'failed');
        this.checks.saveRun(
          task,
          results,
          sentBack ? bounces + 1 : bounces,
          sentBack
        );
        for (const failed of failedChecks(task.checkRun)) {
          await this.reviews.remember(task, renderChecks([failed]), failed.id);
        }
        if (sentBack) {
          task.status = 'in_progress';
          await this.touch(actor.workerId, task, previous);
          return task;
        }
      }
      const job = this.isJob(actor.projectId);
      const failed = failedChecks(task.checkRun);
      task.status = job && to === 'review' ? jobStatus(failed) : to;
      const from = `worker:${actor.workerId}` as const;
      if (note !== undefined) {
        task.note = note;
        task.noteBy = from;
      }
      if (job && move === 'submit' && failed.length > 0) {
        task.note = `Its checks keep failing: ${failed.map(checkLine).join('; ')}`;
        task.noteBy = undefined;
      }
      await this.touch(actor.workerId, task, previous);
      if (job) {
        if (task.status === 'blocked') await this.deps.jobs?.stopped(task);
        return task;
      }
      if (move !== 'start') {
        const verb = move === 'block' ? 'blocked' : 'submitted';
        // The worker's own words are material for the manager (ADR-024)
        const said =
          note === undefined ? '' : wrapExternal(note, 'worker', from);
        const key = `${task.projectId}/${task.id}`;
        const messageId = await this.messages.tellManager(
          actor.projectId,
          from,
          {
            subject: `Task ${task.id} ${verb}: ${task.title}`,
            markdown:
              move === 'block'
                ? `Task ${task.id} is blocked: ${said}${this.lastRun(task)}${outputNote(this.runs.get(key)?.failing)}${failures(task)}`
                : (submission?.render(task) ??
                    `Task ${task.id} is ready for review.\n\n${said}`) +
                  this.lastRun(task) +
                  this.reviews.findings(task),
            metadata:
              submission === undefined
                ? { taskId: task.id }
                : {
                    template: 'task_submission',
                    fields: submission.fields,
                    taskId: task.id,
                  },
          }
        );
        if (move === 'block')
          this.stuck.add(key, this.runs.get(key)?.failing, messageId);
      }
      return task;
    });
  }

  /**
   * Apply a change to a project's board, then move tasks along: ready when
   * their dependencies are finished, and handed to their owner.
   */
  private change<T>(
    projectId: ProjectId,
    apply: (tasks: TaskRecord[]) => Promise<T>,
    /** Ended, and changed all the same. */
    allowed: readonly ProjectState[] = []
  ): Promise<T> {
    const run = this.queue.then(async () => {
      const project = this.deps.project(projectId);
      if (project === undefined) {
        throw new NotFoundError('Project', projectId);
      }
      if (
        ENDED_PROJECT_STATES.includes(project.status) &&
        !allowed.includes(project.status)
      ) {
        throw new AIOfficeError(`The project is ${project.status}`);
      }
      const tasks = await this.tasksOf(projectId);
      const result = await apply(tasks);
      await this.advance(project, tasks);
      await this.noteWaiting(projectId);
      await this.render(project, tasks);
      return (
        isTask(result) ? publicTask(find(tasks, result.id)) : result
      ) as T;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Readiness from dependencies and checkpoints, then hand-outs. */
  private async advance(project: Project, tasks: TaskRecord[]): Promise<void> {
    const closed = new Set(
      tasks.filter(t => CLOSED_TASK_STATUSES.includes(t.status)).map(t => t.id)
    );
    const held = await this.checkpoints.advance(project, tasks);
    for (const task of tasks) {
      const met =
        task.dependsOn.every(id => closed.has(id)) &&
        (!held.has(task.id) || (await this.isTaken(task)));
      if (task.status === 'todo' && met) {
        task.status = 'ready';
        await this.touch('system', task, 'todo');
      } else if (task.status === 'ready' && !met) {
        await this.messages.withdraw(task);
        task.status = 'todo';
        await this.touch('system', task, 'ready');
      }
    }
    if (project.status !== 'executing') return;
    for (const task of tasks) {
      if (task.status !== 'ready') continue;
      if (task.owner === undefined || task.messageId !== undefined) continue;
      const messageId = await this.messages.handOut(task);
      if (messageId === undefined) continue;
      task.messageId = messageId;
      await this.save(task);
    }
  }

  /** Whether its owner has a turn on it already, which goes on. */
  private async isTaken(task: TaskRecord): Promise<boolean> {
    return (
      task.status === 'ready' &&
      task.messageId !== undefined &&
      !(await this.messages.waiting(task))
    );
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
    if (task.status !== 'blocked') {
      this.stuck.forget(`${task.projectId}/${task.id}`);
    }
    if (closed) {
      this.written.delete(`${task.projectId}/${task.id}`);
      this.runs.delete(`${task.projectId}/${task.id}`);
      this.counts.close(task);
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
    // It has no document, and its folder may hold that of a project
    if (project.kind === 'job') return;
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
        error: errorMessage(error),
      });
    }
  }
}

/** Most of an error that a task's note keeps; the user's notice has it all. */
const MAX_NOTED_ERROR = 500;

function shortened(error: string): string {
  const text = error.trim();
  return text.length <= MAX_NOTED_ERROR
    ? text
    : `${text.slice(0, MAX_NOTED_ERROR - 1)}…`;
}
