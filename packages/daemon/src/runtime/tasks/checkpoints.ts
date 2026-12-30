/**
 * The checkpoints of a project (ADR-030), as its task board keeps them: which
 * tasks one is for, when it is reached and what the user answers. All changes
 * go through the board, one at a time, so what is held follows at once.
 */
import {
  CHECKPOINT_TEXTS,
  checkpointOf,
  isPlaced,
  type Checkpoint,
  type CheckpointChanges,
  type CheckpointPlacer,
  type CheckpointView,
  type NewCheckpoint,
  type ProposedCheckpoint,
} from '@svanschooten/ai-office-core/checkpoints';
import {
  AIOfficeError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import type { ManagerRef } from '@svanschooten/ai-office-core/services';
import type { EventSink } from '@svanschooten/ai-office-core/events';
import type { TaskActor } from '@svanschooten/ai-office-core/tasks';
import { nonEmpty } from '@svanschooten/ai-office-core/text';
import type { Project, ProjectId } from '@svanschooten/ai-office-core/types';
import type { OfficeDatabase } from '../../store/office-database';
import type { TaskRecord } from '../../store/repositories/tasks';
import { emitSafely } from '../event-bus';
import { notifyUser } from '../user-notices';
import {
  canGoOn,
  couldFollow,
  holds,
  isClosed,
  isReached,
  neededFor,
  toPlaceNow,
} from './holds';
import type { TaskMessages } from './messages';
import { find } from './rules';
import type { TaskTeam } from './team';
import { changeAtCheckpoint } from './user-change';

export interface BoardCheckpointsDeps {
  database: OfficeDatabase;
  events: EventSink;
  messages: TaskMessages;
  team: TaskTeam;
  project: (id: ProjectId) => Project | undefined;
  maxProposed?: (() => number) | undefined;
  /** Change the board, after which its tasks move along. */
  change: <T>(
    projectId: ProjectId,
    apply: (tasks: TaskRecord[]) => Promise<T>
  ) => Promise<T>;
  /** Put what the user asks for on the board. */
  addTask: (
    projectId: ProjectId,
    task: Pick<TaskRecord, 'title' | 'description' | 'definitionOfDone'>
  ) => Promise<TaskRecord>;
}

/** The most a project can have; each one unanswered can hold it up. */
export const MAX_CHECKPOINTS = 20;

const quoted = ({ id, text }: Checkpoint) => `${id} ("${text}")`;

/** What a manager declared, which waits for the user. */
export interface AskedToComplete {
  manager: ManagerRef;
  summary: string;
}

const completionKey = (projectId: ProjectId) => `completion:${projectId}`;

export class BoardCheckpoints implements CheckpointPlacer {
  constructor(private readonly deps: BoardCheckpointsDeps) {}

  private get repo() {
    return this.deps.database.checkpoints;
  }

  // What the board asks, while it has its turn

  /**
   * Reach those whose tasks are finished, and say which tasks wait: by task,
   * the checkpoints it waits for.
   */
  async advance(
    project: Project,
    tasks: readonly TaskRecord[]
  ): Promise<Map<string, string[]>> {
    const checkpoints = await this.repo.list(project.id);
    if (checkpoints.length === 0) return new Map();
    // More to do: the manager has to say again that the project is complete
    if (!tasks.every(isClosed)) {
      await this.forgetCompletion(project.id);
      await this.resultChanged(project.id, checkpoints);
    }
    if (project.status === 'executing') {
      for (const checkpoint of checkpoints) {
        if (!isReached(checkpoint, tasks)) continue;
        await this.reach(project, checkpoint);
      }
    }
    return holds(checkpoints, tasks);
  }

  /**
   * There is work after the user was asked about the result, or answered: they
   * see it again with that, when the project is completed.
   */
  async resultChanged(
    projectId: ProjectId,
    checkpoints?: readonly Checkpoint[]
  ): Promise<void> {
    for (const checkpoint of checkpoints ?? (await this.repo.list(projectId))) {
      const { kind, status } = checkpoint;
      if (kind !== 'result') continue;
      if (status !== 'waiting' && status !== 'passed') continue;
      checkpoint.status = 'open';
      await this.repo.save(checkpoint);
      this.record(checkpoint, 'reopened');
    }
  }

  /** Whether the user approved the final result, as it is now. */
  async resultApproved(projectId: ProjectId): Promise<boolean> {
    return (await this.repo.list(projectId)).some(
      c => c.kind === 'result' && c.approval && c.status === 'passed'
    );
  }

  /**
   * The tasks went back to an earlier state: a checkpoint is open again when
   * a task for it is.
   */
  async takenBack(
    projectId: ProjectId,
    tasks: readonly TaskRecord[]
  ): Promise<void> {
    for (const checkpoint of await this.repo.list(projectId)) {
      const { status, after } = checkpoint;
      if (status !== 'waiting' && status !== 'passed') continue;
      if (!tasks.some(t => after.includes(t.id) && !isClosed(t))) continue;
      checkpoint.status = 'placed';
      await this.repo.save(checkpoint);
      this.record(checkpoint, 'reopened');
    }
  }

  /**
   * The manager wants to complete the project, whose tasks are all finished:
   * why it can't yet, if so. What was never reached is asked about now, and
   * the office completes the project once the user has approved it all.
   */
  async atTheEnd(
    projectId: ProjectId,
    asked?: AskedToComplete
  ): Promise<string | undefined> {
    const project = this.deps.project(projectId);
    if (project === undefined) return undefined;
    const checkpoints = await this.repo.list(projectId);
    for (const checkpoint of checkpoints) {
      const { kind, status, approval, rounds } = checkpoint;
      if (
        kind === 'cost' ||
        status === 'waiting' ||
        status === 'passed' ||
        status === 'proposed'
      ) {
        continue;
      }
      // Told of already, by the project being completed; and after the last
      // milestone there is no next one to say anything about
      if (!approval || (kind === 'milestones' && rounds > 0)) {
        checkpoint.status = 'passed';
        await this.repo.save(checkpoint);
      } else {
        await this.reach(project, checkpoint);
      }
    }
    const waits = waitsAt(checkpoints);
    if (waits !== undefined && asked !== undefined) {
      await this.deps.database.state.set(
        completionKey(projectId),
        JSON.stringify(asked)
      );
    }
    return waits;
  }

  /** What the manager declared, once nothing waits for the user any more. */
  async completionToFinish(
    projectId: ProjectId
  ): Promise<AskedToComplete | undefined> {
    const stored = await this.completionAsked(projectId);
    if (stored === '') return undefined;
    if ((await this.waiting(projectId)) !== undefined) return undefined;
    return JSON.parse(stored) as AskedToComplete;
  }

  async forgetCompletion(projectId: ProjectId): Promise<void> {
    if ((await this.completionAsked(projectId)) === '') return;
    await this.deps.database.state.set(completionKey(projectId), '');
  }

  private async completionAsked(projectId: ProjectId): Promise<string> {
    return (await this.deps.database.state.get(completionKey(projectId))) ?? '';
  }

  /** The office could not complete the project after all: the manager may. */
  async notCompleted(projectId: ProjectId, why: string): Promise<void> {
    await this.deps.messages.tellManager(
      projectId,
      'system',
      {
        subject: 'The user approved it, and the project is not completed',
        markdown: `The user approved the work, but the project could not be completed: ${why}\n\nSee to that, then call project_complete again.`,
      },
      'delegate'
    );
  }

  /** What a project waits for the user at, for a manager; unset for nothing. */
  async waiting(projectId: ProjectId): Promise<string | undefined> {
    return waitsAt(await this.repo.list(projectId));
  }

  /**
   * Whether nothing goes on before the user answers. There may be work left
   * that doesn't wait for them.
   */
  async onlyWaits(projectId: ProjectId): Promise<boolean> {
    const checkpoints = await this.repo.list(projectId);
    if (!checkpoints.some(c => c.status === 'waiting')) return false;
    const tasks = await this.deps.database.tasks.list(projectId);
    return canGoOn(checkpoints, tasks).length === 0;
  }

  /** Whether the manager has a use for the tool that places them. */
  async toPlace(projectId: ProjectId): Promise<boolean> {
    return (await this.repo.list(projectId)).some(
      ({ kind, status }) =>
        isPlaced(kind) && (status === 'open' || status === 'placed')
    );
  }

  /** The same, only when open tasks wait for that. */
  async overdue(projectId: ProjectId): Promise<string | undefined> {
    if (this.deps.project(projectId)?.status !== 'executing') return undefined;
    if (toPlaceNow(await this.repo.list(projectId)).length === 0) {
      return undefined;
    }
    const tasks = await this.deps.database.tasks.list(projectId);
    return tasks.every(isClosed) ? undefined : this.unplaced(projectId);
  }

  /**
   * What the manager is told while nobody said where one is, for those whose
   * turn it is and those that hold nothing.
   */
  private async unplaced(projectId: ProjectId): Promise<string | undefined> {
    const checkpoints = await this.repo.list(projectId);
    const now = toPlaceNow(checkpoints);
    const open = checkpoints.filter(
      c =>
        now.includes(c) ||
        (!c.approval && isPlaced(c.kind) && c.status === 'open')
    );
    if (open.length === 0) return undefined;
    const held = now.length > 0;
    return (
      `The user wants to look at the work at ${open.map(quoted).join(' and ')}. ` +
      `Say which tasks must be finished for it, with checkpoint_place, once those are on the board.` +
      (held ? ' No task is handed out before that.' : '') +
      orAfter(now, checkpoints)
    );
  }

  /** What the manager is told of a task it made or changed. */
  async noteOn(projectId: ProjectId, taskId: string): Promise<string> {
    const unplaced = await this.unplaced(projectId);
    if (unplaced !== undefined) return unplaced;
    const checkpoints = await this.repo.list(projectId);
    if (checkpoints.length === 0) return '';
    const tasks = await this.deps.database.tasks.list(projectId);
    const waits = holds(checkpoints, tasks).get(taskId);
    if (waits !== undefined) {
      return `${taskId} waits: it is handed out once the user has approved checkpoint ${waits.join(' and ')}. If the work for that checkpoint needs it, add it with checkpoint_place.`;
    }
    return waitsAt(checkpoints) ?? '';
  }

  /** What a manager that starts, or plans, is told of all of them. */
  async brief(projectId: ProjectId, planning = false): Promise<string> {
    const active = (await this.repo.list(projectId)).filter(
      c => c.status !== 'passed' && c.status !== 'proposed'
    );
    if (active.length === 0) return '';
    const lines = active.map(
      c =>
        `- ${c.id}: ${c.text}${c.approval ? '' : ' (they only want to be told)'}`
    );
    const what = `\n\nThe user wants to look at the work at these checkpoints:\n${lines.join('\n')}`;
    if (planning) {
      return `${what}\n\nPlan the work so that each has a clear moment, and say in the plan where it is. The office asks the user when it is reached; you don't have to.`;
    }
    const unplaced = active.filter(
      c => isPlaced(c.kind) && c.status === 'open'
    );
    if (unplaced.length === 0) return what;
    const now = toPlaceNow(active);
    const open = unplaced.filter(c => now.includes(c) || !c.approval);
    const later = unplaced.filter(c => !open.includes(c));
    const held = now.length > 0;
    return [
      what,
      open.length === 0
        ? ''
        : `\n\nSay for ${open.map(c => c.id).join(' and ')} which tasks must be finished for it, with checkpoint_place, once those are on the board.`,
      held
        ? " No task is handed out before that. All other tasks wait for the user's answer, those you make later too; name those that can go on without it in 'meanwhile'."
        : '',
      orAfter(now, active),
      open.some(c => c.kind === 'milestones')
        ? ' Of the milestones, place the first one now: you are asked for the next one after it.'
        : '',
      later.length === 0
        ? ''
        : `\n\nIf ${later.map(c => c.id).join(' or ')} comes earlier in the work than the one before, place it now as well, and let the tasks that follow it depend on those it is for: until then it holds nothing. Else its tasks can wait until the user has answered the one before: you are asked for them then.`,
    ].join('');
  }

  // What the manager does

  mayPropose(projectId: ProjectId): number {
    const project = this.deps.project(projectId);
    return project?.status === 'planning' ? this.most(project) : 0;
  }

  private most(project: Project): number {
    return project.maxCheckpoints ?? this.deps.maxProposed?.() ?? 0;
  }

  /** With the plan, for the user to keep, change or drop. */
  propose(
    actor: TaskActor,
    proposed: readonly ProposedCheckpoint[]
  ): Promise<CheckpointView[]> {
    const { projectId } = actor;
    return this.deps.change(projectId, async tasks => {
      const { config, id } = await this.deps.team.manager(actor);
      if (config.lead === false) {
        throw new AIOfficeError(
          'Only the lead project manager can propose checkpoints'
        );
      }
      const project = this.deps.project(projectId);
      if (project?.status !== 'planning') {
        throw new AIOfficeError(
          'Checkpoints are proposed with the plan, before the user has it'
        );
      }
      const max = this.most(project);
      if (proposed.length > max) {
        throw new AIOfficeError(
          `This plan may propose ${max === 0 ? 'no checkpoints' : `${max} at most`}. If it needs more, say so and why in the plan: the user can add them`
        );
      }
      const all = await this.repo.list(projectId);
      const kept = all.filter(c => c.status !== 'proposed');
      const added: Checkpoint[] = [];
      for (const { when, reason } of proposed) {
        const checkpoint = made(projectId, checkpointOf(when));
        requireNew(checkpoint, [...kept, ...added]);
        requireRoom([...kept, ...added]);
        const number = (await this.repo.nextNumber(projectId)) + added.length;
        added.push({
          ...checkpoint,
          id: `C${number}`,
          status: 'proposed',
          reason: words(reason, 'reason', 'must say why'),
        });
      }
      for (const old of all) {
        if (old.status === 'proposed') await this.repo.drop(projectId, old.id);
      }
      for (const checkpoint of added) {
        await this.repo.save(checkpoint);
        this.record(checkpoint, 'proposed', { actor: `worker:${id}` });
      }
      return added.map(c => view(c, [...kept, ...added], tasks));
    });
  }

  /** What the manager is told of proposing them; empty when it can't. */
  proposeBrief(projectId: ProjectId): string {
    const max = this.mayPropose(projectId);
    if (max === 0) return '';
    return `\n\nWhere being wrong would cost much of the work after it, the user can look before that goes on: often at the design or the outline. Propose ${max === 1 ? 'one such checkpoint' : `up to ${max} such checkpoints`} with checkpoint_propose before you submit the plan. A small project needs none.`;
  }

  /** The user approved the plan, with what it still proposes. */
  async planApproved(projectId: ProjectId): Promise<void> {
    await this.deps.change(projectId, async () => {
      for (const checkpoint of await this.repo.list(projectId)) {
        if (checkpoint.status !== 'proposed') continue;
        checkpoint.status = 'open';
        await this.repo.save(checkpoint);
        this.record(checkpoint, 'added');
      }
    });
  }

  /**
   * Say which tasks one is for. Made stricter afterwards, never looser. One
   * that was added while the work ran holds it all, until this says that it
   * comes after another; its tasks may be named later then.
   */
  place(
    actor: TaskActor,
    id: string,
    after: readonly string[],
    meanwhile: readonly string[],
    comesAfter?: string
  ): Promise<CheckpointView> {
    return this.deps.change(actor.projectId, async tasks => {
      await this.deps.team.manager(actor);
      const checkpoint = await this.get(actor.projectId, id);
      if (!isPlaced(checkpoint.kind)) {
        throw new AIOfficeError(
          `${checkpoint.id} has no tasks: the office sees by itself when it is reached`
        );
      }
      if (checkpoint.status === 'proposed') {
        throw new AIOfficeError(
          `${checkpoint.id} counts once the user has approved the plan`
        );
      }
      if (checkpoint.status !== 'open' && checkpoint.status !== 'placed') {
        throw new AIOfficeError(
          `${checkpoint.id} was reached already: ${checkpoint.status === 'waiting' ? 'wait for the answer of the user' : 'the user has answered it'}`
        );
      }
      const other = nonEmpty(comesAfter?.trim());
      if (other !== undefined) {
        const all = await this.repo.list(actor.projectId);
        comeAfter(checkpoint, (await this.get(actor.projectId, other)).id, all);
        if (after.length === 0) {
          await this.repo.save(checkpoint);
          return this.view(checkpoint, tasks);
        }
      }
      const forIt = known(tasks, after);
      const onward = known(tasks, meanwhile);
      if (checkpoint.status === 'placed') {
        const loose = onward.filter(t => !checkpoint.meanwhile.includes(t));
        if (loose.length > 0) {
          throw new AIOfficeError(
            `${loose.join(', ')} can't go on any more: only the user can let more work go on before ${checkpoint.id}. You can add tasks to 'after'.`
          );
        }
        checkpoint.after = [...new Set([...checkpoint.after, ...forIt])];
      } else {
        if (forIt.length === 0) {
          throw new AIOfficeError(
            `Name the tasks that must be finished for ${checkpoint.id} in 'after'`
          );
        }
        checkpoint.after = forIt;
      }
      checkpoint.meanwhile = onward;
      requireWork(tasks, checkpoint);
      checkpoint.status = 'placed';
      await this.repo.save(checkpoint);
      return this.view(checkpoint, tasks);
    });
  }

  // What the user does

  async list(projectId: ProjectId): Promise<CheckpointView[]> {
    const checkpoints = await this.repo.list(projectId);
    const tasks = await this.deps.database.tasks.list(projectId);
    return checkpoints.map(c => view(c, checkpoints, tasks));
  }

  /** Refuse those that can't be added together, for a project to be made. */
  static check(inputs: readonly NewCheckpoint[]): void {
    const seen: Checkpoint[] = [];
    for (const input of inputs) {
      const checkpoint = made('', input);
      requireNew(checkpoint, seen);
      seen.push({ ...checkpoint, id: `C${seen.length + 1}` });
    }
  }

  async add(
    projectId: ProjectId,
    input: NewCheckpoint
  ): Promise<CheckpointView> {
    const checkpoint = made(projectId, input);
    return this.deps.change(projectId, async tasks => {
      const all = await this.repo.list(projectId);
      requireRoom(all);
      requireNew(checkpoint, all);
      checkpoint.id = `C${await this.repo.nextNumber(projectId)}`;
      const toAsk = isPlaced(checkpoint.kind) && this.underWay(projectId);
      // It may belong before those there are: nothing goes past it unasked
      checkpoint.early = toAsk && checkpoint.approval;
      await this.repo.save(checkpoint);
      this.record(checkpoint, 'added');
      if (toAsk) {
        await this.deps.messages.tellManager(
          projectId,
          'system',
          {
            subject: `A new checkpoint: ${checkpoint.id}`,
            markdown: (await this.brief(projectId)).trim(),
            metadata: { checkpoint: checkpoint.id },
          },
          'delegate'
        );
      }
      return this.view(checkpoint, tasks);
    });
  }

  edit(
    projectId: ProjectId,
    id: string,
    changes: CheckpointChanges
  ): Promise<CheckpointView> {
    return this.deps.change(projectId, async tasks => {
      const checkpoint = await this.get(projectId, id);
      requireUnanswered(checkpoint);
      const { text, amount, approval, after, meanwhile } = changes;
      if (
        checkpoint.status === 'open' &&
        isPlaced(checkpoint.kind) &&
        this.underWay(projectId) &&
        (text !== undefined ||
          (approval === true && !checkpoint.approval) ||
          (after !== undefined && checkpoint.comesAfter !== undefined))
      ) {
        // Where it comes is said anew, as for one that is added
        checkpoint.early = true;
        checkpoint.comesAfter = undefined;
      }
      // What the user changed is theirs, and stays when the plan is revised
      if (checkpoint.status === 'proposed') checkpoint.status = 'open';
      if (text !== undefined) {
        if (checkpoint.kind !== 'own') {
          throw new ValidationError(
            'text',
            'is only for one in your own words'
          );
        }
        checkpoint.text = words(text);
      }
      if (amount !== undefined) {
        if (checkpoint.kind !== 'cost') {
          throw new ValidationError('amount', 'is only for an amount of money');
        }
        checkpoint.amount = amount;
        checkpoint.text = spent(amount);
        checkpoint.status = 'open';
      }
      if (after !== undefined || meanwhile !== undefined) {
        if (!isPlaced(checkpoint.kind)) {
          throw new ValidationError(
            after === undefined ? 'meanwhile' : 'after',
            'is not for this kind: the office sees by itself when it is reached'
          );
        }
        if (after !== undefined) checkpoint.after = known(tasks, after);
        if (checkpoint.after.length === 0) {
          throw new ValidationError('after', 'must name a task');
        }
        if (meanwhile !== undefined) {
          checkpoint.meanwhile = known(tasks, meanwhile);
        }
        // Looked at again: the tasks may be finished, or not any more
        checkpoint.status = 'placed';
      }
      if (approval !== undefined) checkpoint.approval = approval;
      const goesOn = !checkpoint.approval && checkpoint.status === 'waiting';
      const before = toPlaceNow(await this.repo.list(projectId));
      if (goesOn) pass(checkpoint);
      await this.repo.save(checkpoint);
      this.record(checkpoint, 'changed');
      if (goesOn) {
        const finished = tasks.every(isClosed);
        await this.goOn(checkpoint, 'The user no longer waits at', finished);
      } else {
        await this.askForNew(checkpoint, before, tasks);
      }
      return this.view(checkpoint, tasks);
    });
  }

  drop(projectId: ProjectId, id: string): Promise<void> {
    return this.deps.change(projectId, async tasks => {
      const checkpoint = await this.get(projectId, id);
      requireUnanswered(checkpoint);
      const before = toPlaceNow(await this.repo.list(projectId));
      await this.repo.drop(projectId, checkpoint.id);
      this.record(checkpoint, 'dropped');
      if (checkpoint.status === 'waiting') {
        await this.goOn(checkpoint, 'The user dropped', tasks.every(isClosed));
      } else {
        await this.askForNew(checkpoint, before, tasks);
      }
    });
  }

  approve(
    projectId: ProjectId,
    id: string,
    reachedAt?: string
  ): Promise<CheckpointView> {
    return this.deps.change(projectId, async tasks => {
      const checkpoint = await this.get(projectId, id);
      requireWaiting(checkpoint, reachedAt);
      pass(checkpoint);
      await this.repo.save(checkpoint);
      this.record(checkpoint, 'approved');
      await this.goOn(checkpoint, 'The user approved', tasks.every(isClosed));
      return this.view(checkpoint, tasks);
    });
  }

  /** The user's words become a task, which has to be finished first. */
  askForChange(
    projectId: ProjectId,
    id: string,
    change: string,
    reachedAt?: string
  ): Promise<{ checkpoint: CheckpointView; taskId: string }> {
    return this.deps.change(projectId, async tasks => {
      const checkpoint = await this.get(projectId, id);
      requireWaiting(checkpoint, reachedAt);
      const text = nonEmpty(change.trim());
      if (text === undefined) {
        throw new ValidationError('change', 'must say what to change');
      }
      const { kind } = checkpoint;
      const asked = changeAtCheckpoint(
        checkpoint,
        text,
        await this.deps.team.members(projectId)
      );
      const task = await this.deps.addTask(projectId, asked.task);
      tasks.push(task);
      if (isPlaced(kind)) {
        checkpoint.after = [...checkpoint.after, task.id];
        checkpoint.status = 'placed';
      } else if (kind === 'result') {
        // Asked again when the manager completes the project
        checkpoint.status = 'open';
      } else {
        pass(checkpoint);
      }
      await this.repo.save(checkpoint);
      this.record(checkpoint, 'change_requested', { taskId: task.id });
      await this.deps.messages.tellManager(
        projectId,
        'system',
        { ...asked.message(task.id), metadata: { taskId: task.id } },
        'delegate'
      );
      return {
        checkpoint: await this.view(checkpoint, tasks),
        taskId: task.id,
      };
    });
  }

  /** What the models of a project cost so far: one for an amount may be due. */
  async spent(projectId: ProjectId, cost: number): Promise<void> {
    const due = ({ kind, status, amount }: Checkpoint) =>
      kind === 'cost' && status === 'open' && (amount ?? Infinity) <= cost;
    const executes = () => this.deps.project(projectId)?.status === 'executing';
    if (!executes() || !(await this.repo.list(projectId)).some(due)) return;
    await this.deps.change(projectId, async () => {
      const project = this.deps.project(projectId);
      if (project === undefined || !executes()) return;
      for (const checkpoint of await this.repo.list(projectId)) {
        if (due(checkpoint)) await this.reach(project, checkpoint);
      }
    });
  }

  /** It is there: ask the user, or only tell them. */
  private async reach(project: Project, checkpoint: Checkpoint): Promise<void> {
    const { id, text, approval } = checkpoint;
    const { reachedAt, answeredAt = '' } = checkpoint;
    // Asked again after a change: still compared with what came before it
    if (reachedAt === undefined || answeredAt >= reachedAt) {
      checkpoint.since = (await this.repo.list(project.id))
        .filter(c => c.savePoint !== undefined && c.reachedAt !== undefined)
        .sort((a, b) => a.reachedAt!.localeCompare(b.reachedAt!))
        .at(-1)?.savePoint;
    }
    checkpoint.reachedAt = new Date().toISOString();
    checkpoint.savePoint = undefined;
    checkpoint.status = 'waiting';
    if (!approval) pass(checkpoint);
    await this.repo.save(checkpoint);
    this.record(checkpoint, 'reached');
    if (approval) return;
    const name = nonEmpty(project.name) ?? project.id;
    await notifyUser(this.deps.database.messages, {
      notify: {
        kind: 'checkpoints',
        text: `${name} reached a checkpoint`,
      },
      subject: `${name} reached a checkpoint: ${text}`,
      markdown: `The work goes on. See what changed with \`ai-office checkpoint show ${id} --project ${project.id}\`.`,
      projectId: project.id,
      metadata: { projectId: project.id, checkpoint: id },
    });
    if (checkpoint.kind === 'milestones') {
      await this.askNext(checkpoint, 'The user was told of');
    }
  }

  /** Tell the manager that what waited goes on. */
  private async goOn(
    checkpoint: Checkpoint,
    verb: string,
    finished: boolean
  ): Promise<void> {
    const { projectId } = checkpoint;
    // The office goes on by itself where the manager had declared it complete
    if (finished && (await this.completionAsked(projectId)) !== '') return;
    if (checkpoint.status === 'open') {
      await this.askNext(checkpoint, verb);
      return;
    }
    const following = finished
      ? undefined
      : placeNext(await this.repo.list(projectId));
    const next = finished
      ? 'Every task is closed: if all is there that the project asks for, complete it with project_complete.'
      : (following ??
        'The tasks that waited for it are handed out. If more is to be done, put it on the board.');
    await this.deps.messages.tellManager(
      projectId,
      'system',
      {
        subject: `${verb} checkpoint ${checkpoint.id}`,
        markdown: `${verb} checkpoint ${quoted(checkpoint)}. ${next}`,
        metadata: { checkpoint: checkpoint.id },
      },
      'delegate'
    );
  }

  /**
   * One was dropped or changed before it was reached, and now it is the turn
   * of the next: ask the manager for its tasks.
   */
  private async askForNew(
    { projectId }: Checkpoint,
    before: readonly Checkpoint[],
    tasks: readonly TaskRecord[]
  ): Promise<void> {
    if (!this.underWay(projectId) || tasks.every(isClosed)) return;
    const all = await this.repo.list(projectId);
    const now = toPlaceNow(all);
    const added = now.filter(c => !before.some(b => b.id === c.id));
    if (added.length === 0) return;
    await this.deps.messages.tellManager(
      projectId,
      'system',
      {
        subject: `Checkpoint ${added.map(c => c.id).join(' and ')} is next: which tasks are for it?`,
        markdown: placeNext(all, added)!,
        metadata: { checkpoint: added[0]!.id },
      },
      'delegate'
    );
  }

  /** One that waits for an answer. */
  async waitingAt(
    projectId: ProjectId,
    id: string,
    reachedAt?: string
  ): Promise<CheckpointView> {
    const checkpoint = await this.get(projectId, id);
    requireWaiting(checkpoint, reachedAt);
    return this.view(
      checkpoint,
      await this.deps.database.tasks.list(projectId)
    );
  }

  private underWay(projectId: ProjectId): boolean {
    const status = this.deps.project(projectId)?.status;
    return status === 'executing' || status === 'paused';
  }

  /** The next milestone. */
  private async askNext(checkpoint: Checkpoint, verb: string): Promise<void> {
    const others = placeNext(
      (await this.repo.list(checkpoint.projectId)).filter(
        c => c.id !== checkpoint.id
      )
    );
    await this.deps.messages.tellManager(
      checkpoint.projectId,
      'system',
      {
        subject: `${verb} a milestone: which tasks are for the next one?`,
        markdown: `${verb} the work at checkpoint ${quoted(checkpoint)}. Say which tasks must be finished for the next milestone, with checkpoint_place; put them on the board first if they aren't.${checkpoint.approval ? ' No task is handed out before that.' : ''} If all the work is done, complete the project.${others === undefined ? '' : `\n\n${others}`}`,
        metadata: { checkpoint: checkpoint.id },
      },
      'delegate'
    );
  }

  private async get(projectId: ProjectId, id: string): Promise<Checkpoint> {
    const wanted = id.trim().toUpperCase();
    const all = await this.repo.list(projectId);
    const found = all.find(c => c.id === wanted);
    if (found === undefined) {
      const error = new NotFoundError('Checkpoint', id);
      error.message += `. The project has ${all.map(c => c.id).join(', ') || 'none'}`;
      throw error;
    }
    return found;
  }

  private async view(
    checkpoint: Checkpoint,
    tasks: readonly TaskRecord[]
  ): Promise<CheckpointView> {
    return view(checkpoint, await this.repo.list(checkpoint.projectId), tasks);
  }

  private record(
    { projectId, id, status }: Checkpoint,
    what:
      | 'proposed'
      | 'added'
      | 'changed'
      | 'dropped'
      | 'reached'
      | 'approved'
      | 'change_requested'
      | 'reopened',
    {
      actor = what === 'reached' || what === 'reopened' ? 'system' : 'user',
      taskId,
    }: { actor?: string; taskId?: string } = {}
  ): void {
    emitSafely(this.deps.events, {
      type: 'project.checkpoint',
      actor,
      projectId,
      data: { checkpoint: id, what, status, taskId },
    });
  }
}

function view(
  checkpoint: Checkpoint,
  all: readonly Checkpoint[],
  tasks: readonly TaskRecord[]
): CheckpointView {
  const held = [...holds(all, tasks)].filter(([, by]) =>
    by.includes(checkpoint.id)
  );
  const { early: _early, comesAfter, ...shown } = checkpoint;
  return {
    ...shown,
    // Said until that one is answered, or dropped
    comesAfter: all.some(c => c.id === comesAfter && c.status !== 'passed')
      ? comesAfter
      : undefined,
    holds: held.map(([id]) => id),
    needs: [...neededFor(checkpoint.after, tasks)].filter(
      id => !checkpoint.after.includes(id)
    ),
    cancelled: tasks
      .filter(t => t.status === 'cancelled' && checkpoint.after.includes(t.id))
      .map(t => t.id),
  };
}

/** Answered, or told of. Every milestone starts again. */
function pass(checkpoint: Checkpoint): void {
  checkpoint.rounds += 1;
  checkpoint.answeredAt = new Date().toISOString();
  if (checkpoint.kind === 'milestones') {
    checkpoint.status = 'open';
    checkpoint.after = [];
    checkpoint.meanwhile = [];
  } else {
    checkpoint.status = 'passed';
  }
}

function made(projectId: ProjectId, input: NewCheckpoint): Checkpoint {
  const { kind, text, amount, approval = true } = input;
  if (kind !== 'own' && text !== undefined) {
    throw new ValidationError('text', 'is only for one in your own words');
  }
  if (kind !== 'cost' && amount !== undefined) {
    throw new ValidationError('amount', 'is only for an amount of money');
  }
  if (kind === 'cost' && !(amount !== undefined && amount > 0)) {
    throw new ValidationError('amount', 'must say how many dollars');
  }
  return {
    id: '',
    projectId,
    kind,
    text:
      kind === 'own'
        ? words(text ?? '')
        : kind === 'cost'
          ? spent(amount!)
          : CHECKPOINT_TEXTS[kind],
    amount,
    approval,
    status: 'open',
    after: [],
    meanwhile: [],
    rounds: 0,
    createdAt: new Date().toISOString(),
  };
}

const spent = (amount: number) => `The project has cost $${amount}`;

function words(
  text: string,
  field = 'text',
  missing = 'must say when it comes'
): string {
  const said = text.replace(/\s+/g, ' ').trim();
  if (said === '') throw new ValidationError(field, missing);
  return said;
}

/** The ids as the board has them; one it doesn't know is refused. */
const known = (tasks: readonly TaskRecord[], ids: readonly string[]) => [
  ...new Set(ids.map(id => find(tasks, id).id)),
];

/** With only cancelled tasks it would be reached, with nothing to look at. */
function requireWork(
  tasks: readonly TaskRecord[],
  { id, after, meanwhile }: Checkpoint
): void {
  if (tasks.every(t => !after.includes(t.id) || t.status === 'cancelled')) {
    throw new AIOfficeError(
      `All tasks named for ${id} are cancelled: name those that make what the user wants to look at`
    );
  }
  const needed = neededFor(after, tasks);
  const both = meanwhile.filter(task => needed.has(task));
  if (both.length > 0) {
    throw new AIOfficeError(
      `${both.join(', ')} must be finished for ${id}, so leave it out of 'meanwhile': that is for work that isn't needed for it`
    );
  }
}

function requireRoom(all: readonly Checkpoint[]): void {
  if (all.length < MAX_CHECKPOINTS) return;
  throw new ConflictError(
    `A project can have ${MAX_CHECKPOINTS} checkpoints at most`
  );
}

function requireNew(
  { kind, text, amount }: Checkpoint,
  others: readonly Checkpoint[]
): void {
  const same = others.find(
    c =>
      c.status !== 'passed' &&
      c.kind === kind &&
      c.text === text &&
      c.amount === amount
  );
  if (same === undefined) return;
  throw new ConflictError(`${same.id} is that checkpoint already`);
}

function requireUnanswered({ id, status }: Checkpoint): void {
  if (status === 'passed') {
    throw new ConflictError(`Checkpoint ${id} is behind you already`);
  }
}

/** What the manager is told once it is the turn of one without tasks. */
function placeNext(
  checkpoints: readonly Checkpoint[],
  next = toPlaceNow(checkpoints)
): string | undefined {
  if (next.length === 0) return undefined;
  return `The next one is ${next.map(quoted).join(' and ')}. Say which tasks must be finished for it, with checkpoint_place; put them on the board first if they aren't. No task is handed out before that.${orAfter(next, checkpoints)}`;
}

/** The way out for one added while the work ran, which may come much later. */
function orAfter(
  now: readonly Checkpoint[],
  all: readonly Checkpoint[]
): string {
  return now
    .filter(c => c.early === true)
    .map(c => ({ c, before: couldFollow(c, all) }))
    .filter(({ before }) => before.length > 0)
    .map(
      ({ c, before }) =>
        ` If ${c.id} only comes after ${before.map(quoted).join(' or ')}, say that instead, with comes_after: the work goes on then, and you are asked for its tasks later.`
    )
    .join('');
}

/** The manager says that it comes later: it holds nothing before its turn. */
function comeAfter(
  checkpoint: Checkpoint,
  other: string,
  all: readonly Checkpoint[]
): void {
  if (checkpoint.status !== 'open') {
    throw new AIOfficeError(
      `The tasks for ${checkpoint.id} are named already: only the user can have it come later`
    );
  }
  const before = couldFollow(checkpoint, all).map(c => c.id);
  if (!before.includes(other)) {
    throw new AIOfficeError(
      before.length === 0
        ? `${checkpoint.id} comes next: name its tasks in 'after'`
        : `${checkpoint.id} can come after ${before.join(' or ')}, not after ${other}`
    );
  }
  checkpoint.early = false;
  checkpoint.comesAfter = other;
}

/** An answer to what somebody saw earlier isn't one to what waits now. */
function requireWaiting(
  { id, status, reachedAt }: Checkpoint,
  seen?: string
): void {
  if (status === 'waiting') {
    if (seen === undefined || seen === reachedAt) return;
    throw new ConflictError(
      `Checkpoint ${id} was reached again since you looked at it: look again before you answer`
    );
  }
  throw new ConflictError(
    status === 'passed'
      ? `Checkpoint ${id} was answered already`
      : `Checkpoint ${id} isn't reached yet`
  );
}

function waitsAt(checkpoints: readonly Checkpoint[]): string | undefined {
  const waiting = checkpoints.filter(c => c.status === 'waiting');
  return waiting.length === 0
    ? undefined
    : `The user was asked to look at checkpoint ${waiting.map(quoted).join(' and ')}. Nothing is needed from you until they answer: you hear of it.`;
}
