/** The workers of a project, as the task board needs them. */

import { AIOfficeError } from '@svanschooten/ai-office-core/errors';
import type { Address } from '@svanschooten/ai-office-core/message';
import { isProjectManager } from '@svanschooten/ai-office-core/roles';
import type { Task, TaskActor } from '@svanschooten/ai-office-core/tasks';
import type { ProjectId } from '@svanschooten/ai-office-core/types';
import type { OfficeDatabase } from '../../store/office-database';
import type { WorkerRecord } from '../../store/repositories/workers';

export class TaskTeam {
  constructor(private readonly database: OfficeDatabase) {}

  async members(projectId: ProjectId): Promise<WorkerRecord[]> {
    return (await this.database.workers.listActive()).filter(
      w => w.config.current_project === projectId
    );
  }

  /**
   * The project's workers, and those who left it after a task of theirs was
   * accepted: the result is their work too.
   */
  async contributors(projectId: ProjectId): Promise<WorkerRecord[]> {
    const members = await this.members(projectId);
    const owners = new Set(
      (await this.database.tasks.list(projectId))
        .filter(t => t.status === 'done')
        .map(t => t.owner)
    );
    for (const member of members) owners.delete(member.id);
    const gone = (await this.database.workers.list()).filter(w =>
      owners.has(w.id)
    );
    return [...members, ...gone];
  }

  async ownerOf(task: Task): Promise<WorkerRecord | undefined> {
    return (await this.members(task.projectId)).find(w => w.id === task.owner);
  }

  /** The actor, who must manage the project. */
  async manager(actor: TaskActor): Promise<WorkerRecord> {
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

  /** Who a task comes from: the manager of its workstream, or the lead. */
  async managerAddress(task: Task): Promise<Address> {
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

  /** The worker of the project meant by an id or a name. */
  async assignable(projectId: ProjectId, ref: string): Promise<WorkerRecord> {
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
}
