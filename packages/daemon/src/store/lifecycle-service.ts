import {
  ProjectEvent,
  ProjectState,
  TEAM_MACHINE,
  TeamEvent,
  TeamState,
  WORKER_MACHINE,
  WorkerEvent,
  WorkerState,
  eventTo,
  nextProjectState,
  transition,
  PROJECT_MACHINE,
} from '@svanschooten/ai-office-core/lifecycle';
import type { EventInput, EventSink, OfficeEvent } from '@svanschooten/ai-office-core/events';
import { NO_EVENTS } from '@svanschooten/ai-office-core/events';
import { NotFoundError, errorMessage } from '@svanschooten/ai-office-core/errors';
import type { Project, TeamId } from '@svanschooten/ai-office-core/types';
import type { Executor } from './database';
import type { OfficeDatabase } from './office-database';
import { ProjectRepository } from './repositories/projects';
import { WorkerRepository } from './repositories/workers';
import type { TeamRecord } from './repositories/teams';
import { Logger } from '@svanschooten/ai-office-core/logger';

/** An event sink that can add an event to a transaction that is already open. */
export interface TransactionalEvents extends EventSink {
  appendIn<T extends EventInput['type']>(
    tx: Executor,
    input: EventInput<T>
  ): Promise<OfficeEvent<T>>;
  publish(event: OfficeEvent): void;
}

function isTransactional(sink: EventSink): sink is TransactionalEvents {
  return 'appendIn' in sink && 'publish' in sink;
}

export interface LifecycleDeps {
  database: OfficeDatabase;
  events?: EventSink | undefined;
}

/**
 * The only place a project, team or worker changes state. Each change is
 * checked against the lifecycle table, saved and recorded as an event in one
 * database transaction; the in-memory object changes only after it commits,
 * and subscribers hear about it only after that.
 */
export class LifecycleService {
  private readonly events: EventSink;

  constructor(private readonly deps: LifecycleDeps) {
    this.events = deps.events ?? NO_EVENTS;
  }

  /** Apply `event` to a project; returns its new state. */
  async project(
    project: Project,
    event: ProjectEvent,
    actor: string,
    /** Why the office pauses it. */
    pauseReason?: Project['pauseReason']
  ): Promise<ProjectState> {
    const from = project.status;
    const to = nextProjectState(from, event, project.pausedFrom);
    const next: Project = {
      ...project,
      status: to,
      pausedFrom: to === 'paused' ? from : undefined,
      pauseReason: to === 'paused' ? pauseReason : undefined,
      updatedAt: new Date().toISOString(),
    };
    await this.commit(async tx => {
      await new ProjectRepository(tx).save(next);
      return [
        {
          type: 'project.status_changed',
          actor,
          projectId: project.id,
          data: { from, to },
        },
      ];
    });
    Object.assign(project, next);
    return to;
  }

  /** Move a project to the state a request names, if the table allows it. */
  async projectTo(
    project: Project,
    to: ProjectState,
    actor: string
  ): Promise<ProjectState> {
    return this.project(
      project,
      eventTo(PROJECT_MACHINE, project.status, to),
      actor
    );
  }

  /** Apply `event` to a team; returns its new state. */
  async team<A>(
    teamId: TeamId,
    team: TeamRecord<A>,
    event: TeamEvent,
    actor: string
  ): Promise<TeamState> {
    const from = team.status;
    const to = transition(TEAM_MACHINE, from, event);
    await this.commit(async tx => {
      await this.deps.database.teams.saveIn(tx, teamId, {
        ...team,
        status: to,
      });
      return [
        {
          type: 'team.status_changed',
          actor,
          projectId: team.projectId,
          data: { teamId, from, to },
        },
      ];
    });
    team.status = to;
    return to;
  }

  /** Move a team to the state a request names, if the table allows it. */
  async teamTo<A>(
    teamId: TeamId,
    team: TeamRecord<A>,
    to: TeamState,
    actor: string
  ): Promise<TeamState> {
    return this.team(
      teamId,
      team,
      eventTo(TEAM_MACHINE, team.status, to),
      actor
    );
  }

  /**
   * Apply `event` to a worker; the state lives only in the `workers` table.
   * The current state is read inside the transaction, so two changes to the
   * same worker can't both pass the check.
   */
  async worker(
    workerId: string,
    event: WorkerEvent,
    actor: string = `worker:${workerId}`
  ): Promise<WorkerState> {
    let to: WorkerState | undefined;
    await this.commit(async tx => {
      const workers = new WorkerRepository(tx);
      const current = await workers.get(workerId);
      if (current === undefined) throw new NotFoundError('Worker', workerId);
      const from = current.status;
      to = transition(WORKER_MACHINE, from, event);
      await workers.updateState(workerId, { status: to });
      return [
        {
          type: 'worker.status_changed',
          actor,
          workerId,
          projectId: current.currentProject ?? undefined,
          data: { from, to },
        },
      ];
    });
    return to as WorkerState;
  }

  /** Run `write` in a transaction and record the events it returns. */
  private async commit(
    write: (tx: Executor) => Promise<EventInput[]>
  ): Promise<void> {
    const sink = this.events;
    if (!isTransactional(sink)) {
      // A sink that can't join the transaction records after the commit
      const events = await this.deps.database.db.transaction(write);
      for (const event of events) {
        await sink.emit(event).catch(error => logFailure(event, error));
      }
      return;
    }
    const committed = await this.deps.database.db.transaction(async tx => {
      const events = await write(tx);
      const appended: OfficeEvent[] = [];
      for (const event of events) appended.push(await sink.appendIn(tx, event));
      return appended;
    });
    for (const event of committed) sink.publish(event);
  }
}

function logFailure(event: EventInput, error: unknown): void {
  Logger.error('Failed to record event', {
    type: event.type,
    error: errorMessage(error),
  });
}
