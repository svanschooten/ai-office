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
} from '../core/lifecycle';
import type { EventInput, EventSink, OfficeEvent } from '../core/events';
import { NO_EVENTS } from '../core/events';
import { NotFoundError } from '../core/errors';
import type { Project, TeamId } from '../core/types';
import type { Executor } from './database';
import type { OfficeDatabase } from './office-database';
import { ProjectRepository } from './repositories/projects';
import { WorkerRepository } from './repositories/workers';
import type { TeamRecord } from './repositories/teams';
import { Logger } from '../core/logger';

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
    actor: string
  ): Promise<ProjectState> {
    const from = project.status;
    const to = nextProjectState(from, event, project.pausedFrom);
    const next: Project = {
      ...project,
      status: to,
      pausedFrom: to === 'paused' ? from : undefined,
      updatedAt: new Date().toISOString(),
    };
    await this.commit(
      tx => new ProjectRepository(tx).save(next),
      [
        {
          type: 'project.status_changed',
          actor,
          projectId: project.id,
          data: { from, to },
        },
      ]
    );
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
    await this.commit(
      tx =>
        this.deps.database.teams.saveIn(tx, teamId, { ...team, status: to }),
      [
        {
          type: 'team.status_changed',
          actor,
          projectId: team.projectId,
          data: { teamId, from, to },
        },
      ]
    );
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

  /** Apply `event` to a worker; the state lives only in the `workers` table. */
  async worker(
    workerId: string,
    event: WorkerEvent,
    actor: string = `worker:${workerId}`
  ): Promise<WorkerState> {
    const current = await this.deps.database.workers.get(workerId);
    if (current === undefined) throw new NotFoundError('Worker', workerId);
    const from = current.status;
    const to = transition(WORKER_MACHINE, from, event);
    await this.commit(
      tx => new WorkerRepository(tx).updateState(workerId, { status: to }),
      [
        {
          type: 'worker.status_changed',
          actor,
          workerId,
          projectId: current.currentProject ?? undefined,
          data: { from, to },
        },
      ]
    );
    return to;
  }

  private async commit(
    write: (tx: Executor) => Promise<void>,
    events: EventInput[]
  ): Promise<void> {
    const sink = this.events;
    if (!isTransactional(sink)) {
      // A sink that can't join the transaction records after the commit
      await this.deps.database.db.transaction(write);
      for (const event of events) {
        await sink.emit(event).catch(error => logFailure(event, error));
      }
      return;
    }
    const committed: OfficeEvent[] = [];
    await this.deps.database.db.transaction(async tx => {
      await write(tx);
      for (const event of events) {
        committed.push(await sink.appendIn(tx, event));
      }
    });
    for (const event of committed) sink.publish(event);
  }
}

function logFailure(event: EventInput, error: unknown): void {
  Logger.error('Failed to record event', {
    type: event.type,
    error: error instanceof Error ? error.message : String(error),
  });
}
