/**
 * The user's side of checkpoints (ADR-030): the board keeps them, and here is
 * what the rest of the office has to do with an answer.
 */
import type {
  Checkpoint,
  CheckpointChanges,
  CheckpointService,
  CheckpointView,
  NewCheckpoint,
} from '@svanschooten/ai-office-core/checkpoints';
import {
  ConflictError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { ProjectId } from '@svanschooten/ai-office-core/types';
import type { CeoContext } from './context';

export class ProjectCheckpoints implements CheckpointService {
  /** Projects that are being completed now. */
  private readonly completing = new Set<ProjectId>();

  constructor(private readonly ctx: CeoContext) {}

  private get board() {
    return this.ctx.board.checkpoints;
  }

  list(projectId: ProjectId): Promise<CheckpointView[]> {
    return this.board.list(projectId);
  }

  add(projectId: ProjectId, input: NewCheckpoint): Promise<CheckpointView> {
    this.ctx.requireRunning();
    if (this.ctx.office.getProject(projectId)?.kind === 'job') {
      throw new ConflictError(
        `${projectId} is a small job: its result comes to you when it is done, and nobody would hold its work for a checkpoint`
      );
    }
    return this.board.add(projectId, input);
  }

  async edit(
    projectId: ProjectId,
    id: string,
    changes: CheckpointChanges
  ): Promise<CheckpointView> {
    this.ctx.requireRunning();
    const changed = await this.board.edit(projectId, id, changes);
    await this.complete(projectId);
    return changed;
  }

  async drop(projectId: ProjectId, id: string): Promise<void> {
    this.ctx.requireRunning();
    await this.board.drop(projectId, id);
    await this.complete(projectId);
  }

  async approve(
    projectId: ProjectId,
    id: string,
    reachedAt?: string
  ): Promise<CheckpointView> {
    this.ctx.requireRunning();
    const approved = await this.board.approve(projectId, id, reachedAt);
    await this.complete(projectId);
    return approved;
  }

  /**
   * Complete the project where its manager declared that before the user was
   * asked: left to the model, it may not think of it again. In the background,
   * as the checks run once more. Also for one that was resumed.
   */
  async complete(projectId: ProjectId): Promise<void> {
    if (this.completing.has(projectId)) return;
    if (this.ctx.office.getProject(projectId)?.status !== 'executing') return;
    const asked = await this.board.completionToFinish(projectId);
    if (asked === undefined) return;
    this.completing.add(projectId);
    void this.ctx.oversight
      .completeProject(asked.manager, asked.summary)
      .catch(async (error: unknown) => {
        // Paused or ended meanwhile: it is taken up again when it goes on
        if (this.ctx.office.getProject(projectId)?.status !== 'executing') {
          return;
        }
        await this.board.forgetCompletion(projectId);
        await this.board.notCompleted(projectId, errorMessage(error));
      })
      .catch((error: unknown) => {
        Logger.warn(`Could not complete project ${projectId}`, {
          error: errorMessage(error),
        });
      })
      .finally(() => this.completing.delete(projectId));
  }

  askForChange(
    projectId: ProjectId,
    id: string,
    change: string,
    reachedAt?: string
  ): Promise<{ checkpoint: CheckpointView; taskId: string }> {
    this.ctx.requireRunning();
    return this.board.askForChange(projectId, id, change, reachedAt);
  }

  async stop(
    projectId: ProjectId,
    id: string,
    reachedAt?: string
  ): Promise<CheckpointView> {
    this.ctx.requireRunning();
    const found = await this.board.waitingAt(projectId, id, reachedAt);
    if (this.ctx.office.getProject(projectId)?.status === 'paused') {
      throw new ConflictError(`Project ${projectId} is paused already`);
    }
    await this.ctx.projects.pauseProject(projectId);
    return found;
  }

  /** Those that wait for an answer, of projects that can still go on. */
  async waiting(): Promise<Checkpoint[]> {
    const { office } = this.ctx;
    const all = await office.getDatabase().checkpoints.waiting();
    return all.filter(({ projectId }) => {
      const status = office.getProject(projectId)?.status;
      return status === 'executing' || status === 'paused';
    });
  }
}
