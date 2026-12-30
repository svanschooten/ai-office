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
import { ConflictError } from '@svanschooten/ai-office-core/errors';
import type { ProjectId } from '@svanschooten/ai-office-core/types';
import type { CeoContext } from './context';

export class ProjectCheckpoints implements CheckpointService {
  constructor(private readonly ctx: CeoContext) {}

  private get board() {
    return this.ctx.board.checkpoints;
  }

  list(projectId: ProjectId): Promise<CheckpointView[]> {
    return this.board.list(projectId);
  }

  add(projectId: ProjectId, input: NewCheckpoint): Promise<CheckpointView> {
    this.ctx.requireRunning();
    return this.board.add(projectId, input);
  }

  edit(
    projectId: ProjectId,
    id: string,
    changes: CheckpointChanges
  ): Promise<CheckpointView> {
    this.ctx.requireRunning();
    return this.board.edit(projectId, id, changes);
  }

  drop(projectId: ProjectId, id: string): Promise<void> {
    this.ctx.requireRunning();
    return this.board.drop(projectId, id);
  }

  approve(projectId: ProjectId, id: string): Promise<CheckpointView> {
    this.ctx.requireRunning();
    return this.board.approve(projectId, id);
  }

  askForChange(
    projectId: ProjectId,
    id: string,
    change: string
  ): Promise<{ checkpoint: CheckpointView; taskId: string }> {
    this.ctx.requireRunning();
    return this.board.askForChange(projectId, id, change);
  }

  async stop(projectId: ProjectId, id: string): Promise<CheckpointView> {
    this.ctx.requireRunning();
    const found = await this.board.waitingAt(projectId, id);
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
