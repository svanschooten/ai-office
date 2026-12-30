/**
 * What a turn leaves undone: news a manager didn't decide on, tasks nobody
 * handed in, a plan nobody submitted, a checkpoint nobody placed, a project
 * nobody completed. A small model ends its turn on them without a word, and
 * nothing would wake it again.
 */
import type { z } from 'zod';
import type { WorkerSchema } from '@svanschooten/ai-office-core/config/schemas';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { StoredMessage } from '@svanschooten/ai-office-core/message';
import type { ProjectOversight } from '@svanschooten/ai-office-core/services';
import type { TaskBoard } from '@svanschooten/ai-office-core/tasks';
import type { TurnResult } from '../../runtime/turn-runner';
import type { WorkerStore } from '../../store/worker-store';
import { boardTaskOf } from './prompt';
import {
  lastStepNote,
  stopWaking,
  type Decision,
  type TurnState,
} from './turn-state';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

export interface UnfinishedDeps {
  config: () => z.infer<typeof WorkerSchema>;
  /** The turn running now. */
  turn: () => TurnState | null;
  board: () => TaskBoard | undefined;
  oversight: () => ProjectOversight | undefined;
  db: Pick<WorkerStore, 'waits' | 'openQuestions'>;
  /** The task of each of its calls that waits for the user. */
  waitingCalls?: () => Promise<(string | undefined)[]>;
}

export class UnfinishedWork {
  constructor(private readonly deps: UnfinishedDeps) {}

  /**
   * The board news among `ids` whose task still waits for a decision. Marked
   * handled, a manager that answered without deciding would never see the
   * task again, and the project would stall.
   */
  async undecided(ids: readonly string[]): Promise<Map<string, Decision>> {
    const turn = this.deps.turn();
    const projectId = this.deps.config().current_project;
    const board = this.deps.board();
    const waiting = new Map<string, Decision>();
    if (turn === null || board === undefined || projectId === undefined) {
      return waiting;
    }
    const asked = ids.filter(id => turn.submissions.has(id));
    if (asked.length === 0) return waiting;
    const tasks = new Map(
      (await board.list(projectId)).map(task => [task.id, task])
    );
    for (const id of asked) {
      const decision = turn.submissions.get(id)!;
      const task = tasks.get(decision.taskId);
      if (task?.status === decision.waitsIn) {
        const noHandBack =
          decision.waitsIn === 'blocked' &&
          !board.mayHandBack(projectId, decision.taskId, task.owner);
        waiting.set(id, noHandBack ? { ...decision, noHandBack } : decision);
      }
    }
    return waiting;
  }

  /**
   * Which of the undecided board news stops waking this manager. Only other
   * input would change its mind, and that brings the news along.
   */
  async stopWaking(
    mail: readonly StoredMessage[],
    undecided: ReadonlyMap<string, Decision>,
    state: TurnState
  ): Promise<Pick<TurnResult, 'asleep' | 'notices'>> {
    const projectId = this.deps.config().current_project;
    if (undecided.size === 0 || projectId === undefined) return {};
    const awaitsAnswer =
      state.asked.length > 0 ||
      (await this.deps.db.waits()).length > 0 ||
      (await this.deps.db.openQuestions()).length > 0;
    return stopWaking(
      mail,
      undecided,
      { id: this.deps.config().id, name: this.deps.config().name, projectId },
      awaitsAnswer
    );
  }

  /**
   * Whether this lead settled the board in its turn, and all that is left is
   * to complete the project. Only in that turn: in a later one the user may
   * have asked for something else.
   */
  async leftToComplete(state: TurnState): Promise<boolean> {
    const projectId = this.deps.config().current_project;
    const oversight = this.deps.oversight();
    if (
      oversight === undefined ||
      projectId === undefined ||
      !state.ran.has('task_update') ||
      state.asked.length > 0
    ) {
      return false;
    }
    const { id: workerId, name } = this.deps.config();
    try {
      return await oversight.awaitsCompletion({
        workerId,
        name,
        projectId,
      });
    } catch (error) {
      // The turn is worth more than the reminder
      Logger.warn(`Worker ${name}: could not see if its project is finished`, {
        error: errorMessage(error),
      });
      return false;
    }
  }

  /**
   * Whether this lead planned its project and never submitted the plan.
   * Nothing would wake it: no task is handed out before the plan is approved.
   */
  async leftToSubmitPlan(state: TurnState): Promise<boolean> {
    const { id: workerId, name, lead, current_project } = this.deps.config();
    const oversight = this.deps.oversight();
    if (
      oversight === undefined ||
      current_project === undefined ||
      lead !== true ||
      state.asked.length > 0
    ) {
      return false;
    }
    try {
      return (
        (await oversight.awaitsPlan({
          workerId,
          name,
          projectId: current_project,
        })) && (await this.deps.db.waits()).length === 0
      );
    } catch (error) {
      // The turn is worth more than the reminder
      Logger.warn(`Worker ${name}: could not see if its plan is submitted`, {
        error: errorMessage(error),
      });
      return false;
    }
  }

  /**
   * What to tell this lead when tasks wait for a checkpoint that it didn't
   * place. Nothing else would hand them out.
   */
  async leftToPlace(state: TurnState): Promise<string | undefined> {
    const { lead, name, current_project } = this.deps.config();
    if (
      current_project === undefined ||
      lead !== true ||
      state.asked.length > 0
    ) {
      return undefined;
    }
    try {
      return await this.deps.board()?.checkpoints?.overdue(current_project);
    } catch (error) {
      // The turn is worth more than the reminder
      Logger.warn(`Worker ${name}: could not see its checkpoints`, {
        error: errorMessage(error),
      });
      return undefined;
    }
  }

  /**
   * What to tell the model before the last step of its turn, once a turn:
   * its open tasks, the news it hasn't decided on, a plan to submit and a
   * project to complete.
   */
  async beforeCutOff(): Promise<string | undefined> {
    const state = this.deps.turn();
    if (state === null || state.cutShort) return undefined;
    state.cutShort = true;
    try {
      return lastStepNote(
        await this.undecided([...state.mail]),
        await this.openTasks(state.boardTask),
        await this.leftToComplete(state),
        await this.leftToSubmitPlan(state),
        await this.leftToPlace(state)
      );
    } catch (error) {
      // The turn is worth more than the note
      Logger.warn(
        `Worker ${this.deps.config().name}: no note before the last step`,
        {
          error: errorMessage(error),
        }
      );
      return undefined;
    }
  }

  /** The task it is on, if any. */
  async currentTask(): Promise<string | undefined> {
    return this.deps.turn()?.boardTask ?? (await this.openTasks())[0];
  }

  private async held(): Promise<Set<string | undefined>> {
    return new Set(await this.deps.waitingCalls?.());
  }

  /**
   * The tasks this worker has begun and not handed in; with `own`, that one
   * too when it was handed out and never marked as begun. Not one that waits
   * for the user's answer on a call.
   */
  private async openTasks(own?: string): Promise<string[]> {
    const projectId = this.deps.config().current_project;
    const board = this.deps.board();
    if (board === undefined || projectId === undefined) return [];
    const mine = await board.mine({
      workerId: this.deps.config().id,
      projectId,
    });
    const held = await this.held();
    return mine
      .filter(
        t =>
          !held.has(t.id) &&
          (t.status === 'in_progress' || (t.status === 'ready' && t.id === own))
      )
      .map(t => t.id);
  }

  /**
   * The turn waits for no answer, and tasks of this worker are still open:
   * its own task, and any it started in this turn or before. Nothing would
   * wake the worker for them again, so the board hands them back.
   */
  async carryOn(
    task: StoredMessage | undefined,
    state: TurnState
  ): Promise<void> {
    const projectId = this.deps.config().current_project;
    const board = this.deps.board();
    if (
      state.asked.length > 0 ||
      board === undefined ||
      projectId === undefined
    ) {
      return;
    }
    const actor = { workerId: this.deps.config().id, projectId };
    const own = boardTaskOf(task);
    const warn = (what: string, error: unknown) =>
      Logger.warn(
        `Worker ${this.deps.config().name}: could not carry on ${what}`,
        {
          error: errorMessage(error),
        }
      );
    let started: string[];
    try {
      started = await this.openTasks();
    } catch (error) {
      warn('its tasks', error);
      started = [];
    }
    const ids = new Set([...(own === undefined ? [] : [own]), ...started]);
    for (const waits of await this.held()) {
      if (waits !== undefined) ids.delete(waits);
    }
    // One task that can't carry on doesn't keep the others from it
    for (const taskId of ids) {
      await board
        .carryOn(actor, taskId, state.cutShort)
        .catch((error: unknown) => {
          warn(taskId, error);
        });
    }
  }
}
