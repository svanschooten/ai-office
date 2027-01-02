import * as fs from 'fs';
import {
  PauseReason,
  Project,
  ProjectId,
  ProjectStatus,
  TeamId,
} from '@svanschooten/ai-office-core/types';
import {
  ACTIVE_PROJECT_STATES,
  TEAM_PROJECT_STATES,
} from '@svanschooten/ai-office-core/lifecycle';
import { allDone, runStopSteps } from '../runtime/stop-steps';
import type { Admission } from '../runtime/scheduler';
import { MessageBus } from '@svanschooten/ai-office-core/message-bus';
import {
  NotFoundError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { WorkerInstance } from './worker/instance';
import { ProjectAnalysis } from './ceo/types';
import { OfficeDatabase } from '../store/office-database';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { Embedder } from '../runtime/embedding-service';
import { SyncEngine } from '../runtime/sync-engine';
import type { TeamRecord } from '../store/repositories/teams';
import { AttachmentRepository } from '../store/repositories/attachments';
import { ProjectRepository } from '../store/repositories/projects';
import { WorkerRepository } from '../store/repositories/workers';
import { EventSink, NO_EVENTS } from '@svanschooten/ai-office-core/events';
import { LifecycleService } from '../store/lifecycle-service';

/** A team proposal and its state. */
export type PendingTeam = TeamRecord<ProjectAnalysis>;

export interface OfficeDeps {
  database: OfficeDatabase;
  messageBus: MessageBus;
  embeddings: Embedder;
  /** Where events are recorded; defaults to nowhere. */
  events?: EventSink | undefined;
  /** Most projects with a team at work at once; the rest queue. */
  maxConcurrentTeams?: number | undefined;
}

function isActive(status: ProjectStatus): boolean {
  return (ACTIVE_PROJECT_STATES as readonly string[]).includes(status);
}

function hasTeam(status: ProjectStatus): boolean {
  return TEAM_PROJECT_STATES.includes(status);
}

/**
 * Office class holds the administrative state of AI.Office: projects, their
 * sync engines, active workers and pending proposals.
 */
export class Office {
  private projects: Map<ProjectId, Project> = new Map();
  private projectEngines: Map<ProjectId, SyncEngine> = new Map();
  private initializationPromises: Map<ProjectId, Promise<void>> = new Map();
  private activeWorkers: Map<string, WorkerInstance> = new Map();
  private pendingAnalyses: Map<ProjectId, ProjectAnalysis> = new Map();
  private pendingTeams: Map<TeamId, PendingTeam> = new Map();
  private database: OfficeDatabase;
  private messageBus: MessageBus;
  private embeddings: Embedder;
  private events: EventSink;
  /** The one place a project, team or worker changes state. */
  readonly lifecycle: LifecycleService;
  private savedTeams = new Set<TeamId>();
  private maxConcurrentTeams: number;
  /** Projects that hold a team slot. */
  private teamSlots = new Set<ProjectId>();
  /** Projects at work where nothing goes on before the user answers. */
  private waitingForUser = new Set<ProjectId>();

  constructor(deps: OfficeDeps) {
    this.events = deps.events ?? NO_EVENTS;
    this.database = deps.database;
    this.messageBus = deps.messageBus;
    this.embeddings = deps.embeddings;
    this.maxConcurrentTeams = deps.maxConcurrentTeams ?? Infinity;
    this.lifecycle = new LifecycleService({
      database: deps.database,
      events: this.events,
    });
  }

  /**
   * Get the Message Bus
   */
  public getMessageBus(): MessageBus {
    return this.messageBus;
  }

  /**
   * Initialize the office state
   */
  public async initialize(): Promise<void> {
    await this.database.initializeSchema();
    const records = await this.database.projects.list();
    for (const record of records) {
      this.projects.set(record.id, record);
    }
    this.pendingAnalyses =
      await this.database.projects.listAnalyses<ProjectAnalysis>();
    this.pendingTeams = await this.database.teams.list<ProjectAnalysis>();
    for (const teamId of this.pendingTeams.keys()) {
      this.savedTeams.add(teamId);
    }
    // Index the documents of projects that can still be worked on, in the
    // background; one that ended gets its index back when it is taken up
    for (const project of records) {
      if (isIndexed(project.status)) this.startProjectEngine(project.id);
    }
    Logger.info('Office initialized from database', {
      projects: records.length,
      teams: this.pendingTeams.size,
    });
  }

  /**
   * Get the database instance
   */
  public getDatabase(): OfficeDatabase {
    return this.database;
  }

  /**
   * List all projects
   */
  public listProjects(): Project[] {
    return Array.from(this.projects.values());
  }

  /**
   * Get a project by ID
   */
  public getProject(id: ProjectId): Project | undefined {
    return this.projects.get(id);
  }

  /**
   * Whether a project's workers may run now. At most `maxConcurrentTeams`
   * projects with a team are at work; the rest are `queued` until one ends
   * or is paused. A project keeps its slot once it has one.
   */
  public admission(projectId: ProjectId): Admission {
    const project = this.projects.get(projectId);
    // Work outside a known project is not held back
    if (project === undefined) return 'run';
    if (!isActive(project.status)) return 'inactive';
    if (!hasTeam(project.status)) return 'run';
    this.assignTeamSlots();
    return this.teamSlots.has(projectId) ? 'run' : 'queued';
  }

  /** Change how many teams may work at once. */
  public setMaxConcurrentTeams(max: number | undefined): void {
    this.maxConcurrentTeams = max ?? Infinity;
  }

  /** Note whether a project only waits for the user. False if it was known. */
  public setWaitingForUser(id: ProjectId, waits: boolean): boolean {
    if (this.waitingForUser.has(id) === waits) return false;
    if (waits) this.waitingForUser.add(id);
    else this.waitingForUser.delete(id);
    return true;
  }

  /** Whether a project with a team has no work to do before the user answers. */
  private isIdle({ id, status }: Project): boolean {
    return status === 'awaiting_plan_approval' || this.waitingForUser.has(id);
  }

  /** Projects with a team and work to do that wait for a slot. */
  public queuedProjects(): ProjectId[] {
    this.assignTeamSlots();
    return this.listProjects()
      .filter(
        p => hasTeam(p.status) && !this.teamSlots.has(p.id) && !this.isIdle(p)
      )
      .map(p => p.id);
  }

  /**
   * Free the slots of projects that no longer need one and give them out:
   * to the projects furthest along first, then the oldest. A project that
   * only waits for the user, to approve its plan, answer at a checkpoint or
   * help a small job on, has no work to do: it gives its slot up to a queued
   * project that has, and queues again itself.
   */
  private assignTeamSlots(): void {
    for (const id of this.teamSlots) {
      const status = this.projects.get(id)?.status;
      if (status === undefined || !hasTeam(status)) this.teamSlots.delete(id);
    }
    const rank = (p: Project) =>
      this.isIdle(p) ? -1 : TEAM_PROJECT_STATES.indexOf(p.status);
    const queued = this.listProjects()
      .filter(p => hasTeam(p.status) && !this.teamSlots.has(p.id))
      .sort(
        (a, b) => rank(b) - rank(a) || a.createdAt.localeCompare(b.createdAt)
      );
    const working = queued.filter(p => !this.isIdle(p));
    const idle = Array.from(this.teamSlots).filter(id => {
      const project = this.projects.get(id);
      return project !== undefined && this.isIdle(project);
    });
    // Queued projects with work that no free slot is left for
    let short =
      working.length -
      Math.max(0, this.maxConcurrentTeams - this.teamSlots.size);
    for (const id of idle) {
      if (short <= 0) break;
      this.teamSlots.delete(id);
      short--;
    }
    for (const project of queued) {
      if (this.teamSlots.size >= this.maxConcurrentTeams) return;
      this.teamSlots.add(project.id);
    }
  }

  /**
   * Add a new project
   */
  public async addProject(project: Project): Promise<void> {
    this.projects.set(project.id, project);
    await this.database.projects.save(project);
    await this.events.emit({
      type: 'project.created',
      actor: 'user',
      projectId: project.id,
      data: { name: project.name, rootDirectory: project.rootDirectory },
    });

    if (project.rootDirectory) {
      await this.initializeProjectEngine(project);
    }
  }

  /**
   * Index a project's documents and keep them current, in the background.
   * Nothing happens when that already runs.
   */
  public startProjectEngine(id: ProjectId): void {
    const project = this.projects.get(id);
    const root = project?.rootDirectory;
    if (project === undefined || root === undefined || root === '') return;
    if (!fs.existsSync(root)) return;
    this.initializeProjectEngine(project).catch((error: unknown) => {
      Logger.error(`Could not index project ${project.id}`, {
        error: errorMessage(error),
      });
    });
  }

  private async initializeProjectEngine(project: Project): Promise<void> {
    if (!project.rootDirectory) return;

    // If already initializing, wait for it
    if (this.initializationPromises.has(project.id)) {
      return this.initializationPromises.get(project.id);
    }

    // If already started, do nothing
    if (this.projectEngines.has(project.id)) {
      return;
    }

    const initPromise = (async () => {
      const engine = new SyncEngine(
        project.rootDirectory!,
        this.database.docs,
        this.embeddings
      );

      // Known while it starts, so stopping can cut its first scan short
      this.projectEngines.set(project.id, engine);
      try {
        await engine.start();
      } catch (error) {
        this.projectEngines.delete(project.id);
        await engine.stop();
        throw error;
      }
      Logger.info(`Project engine initialized for project: ${project.id}`);
    })();

    this.initializationPromises.set(project.id, initPromise);
    try {
      await initPromise;
    } finally {
      this.initializationPromises.delete(project.id);
    }
  }

  /**
   * Update a project
   */
  public async updateProject(
    id: ProjectId,
    update: Partial<Project>
  ): Promise<Project> {
    const project = this.projects.get(id);
    if (!project) {
      throw new NotFoundError('Project', id);
    }

    const oldPath = project.rootDirectory;
    const { rootDirectory = oldPath } = update;
    if (rootDirectory !== oldPath) {
      await this.moveFolder(project, rootDirectory);
    }
    Object.assign(project, update);
    if (update.name !== undefined) project.namedByUser = update.name !== '';
    project.updatedAt = new Date().toISOString();

    await this.database.projects.save(project);
    await this.events.emit({
      type: 'project.updated',
      actor: 'user',
      projectId: id,
      data: { fields: Object.keys(update).sort() },
    });

    if (project.rootDirectory && project.rootDirectory !== oldPath) {
      // Stop old engine if path changed
      const oldEngine = this.projectEngines.get(id);
      if (oldEngine) {
        // Remove it first, or initializeProjectEngine sees it and skips the new path
        this.projectEngines.delete(id);
        await oldEngine.stop();
      }
      await this.initializeProjectEngine(project);
    }

    return project;
  }

  /**
   * Record `folder` as a project's, and as the one its workers work in: all
   * at once, so none is left in another. Returns the folders workers were in.
   */
  public async moveFolder(project: Project, folder: string): Promise<string[]> {
    const left = await this.database.db.transaction(async tx => {
      await new ProjectRepository(tx).setRootDirectory(project.id, folder);
      await new AttachmentRepository(tx).setFolder(project.id, folder);
      const workers = new WorkerRepository(tx);
      const folders = new Set<string>();
      for (const { config } of await workers.listActive()) {
        if (config.current_project !== project.id) continue;
        if (config.root_directory === folder) continue;
        folders.add(config.root_directory);
        await workers.saveConfig({ ...config, root_directory: folder });
      }
      return [...folders];
    });
    project.rootDirectory = folder;
    for (const worker of this.activeWorkers.values()) {
      if (worker.getConfig().current_project === project.id) {
        worker.useFolder(folder);
      }
    }
    return left;
  }

  /**
   * Pause a project
   */
  public async pauseProject(id: ProjectId): Promise<Project> {
    const project = this.projects.get(id);
    if (!project) {
      throw new NotFoundError('Project', id);
    }
    await this.lifecycle.project(project, 'pause', 'user');
    await this.events.emit({
      type: 'project.paused',
      actor: 'user',
      projectId: id,
      data: {},
    });

    return project;
  }

  /**
   * Pause a project that used up its budget. Returns false when there is
   * nothing to pause.
   */
  public pauseForBudget(id: ProjectId): Promise<boolean> {
    return this.pauseBySystem(id, 'budget');
  }

  /**
   * Pause a project for a reason of the office's own. Returns false when
   * there is nothing to pause.
   */
  public async pauseBySystem(
    id: ProjectId,
    reason: PauseReason
  ): Promise<boolean> {
    const project = this.projects.get(id);
    if (!project || !isActive(project.status)) return false;
    await this.lifecycle.project(project, 'pause', 'system', reason);
    await this.events.emit({
      type: 'project.paused',
      actor: 'system',
      projectId: id,
      data: {},
    });
    return true;
  }

  /**
   * Stop all project engines and close databases.
   */
  public async close(): Promise<void> {
    const engines = Array.from(this.projectEngines.values());
    this.projectEngines.clear();
    await runStopSteps([
      [
        'stop indexing the projects',
        () => allDone(engines.map(engine => engine.stop())),
      ],
      [
        'finish starting up',
        () => Promise.allSettled(this.initializationPromises.values()),
      ],
      ['close the database', () => this.database.close()],
    ]);
  }

  /** Stop a project's engine, if it runs. */
  public async stopProjectEngine(id: ProjectId): Promise<void> {
    const engine = this.projectEngines.get(id);
    if (!engine) return;
    this.projectEngines.delete(id);
    await engine.stop();
  }

  /**
   * Delete a project
   */
  public async deleteProject(id: ProjectId): Promise<void> {
    const engine = this.projectEngines.get(id);
    if (engine) {
      await engine.stop();
      this.projectEngines.delete(id);
    }
    this.projects.delete(id);
    this.pendingAnalyses.delete(id);
    for (const [teamId, team] of this.pendingTeams) {
      if (team.projectId === id) this.pendingTeams.delete(teamId);
    }
    // Teams go with the project (ON DELETE CASCADE)
    await this.database.projects.delete(id);
    await this.events.emit({
      type: 'project.deleted',
      actor: 'user',
      projectId: id,
      data: {},
    });
  }

  /**
   * Get all active workers
   */
  public getActiveWorkers(): Map<string, WorkerInstance> {
    return this.activeWorkers;
  }

  /**
   * Add an active worker
   */
  public addWorker(id: string, worker: WorkerInstance): void {
    this.activeWorkers.set(id, worker);
  }

  /**
   * Remove an active worker
   */
  public removeWorker(id: string): void {
    this.activeWorkers.delete(id);
  }

  /**
   * Save a project as it is now
   */
  public async saveProject(id: ProjectId): Promise<void> {
    const project = this.projects.get(id);
    if (project) await this.database.projects.save(project);
  }

  public getAnalysis(projectId: ProjectId): ProjectAnalysis | undefined {
    return this.pendingAnalyses.get(projectId);
  }

  public async saveAnalysis(
    projectId: ProjectId,
    analysis: ProjectAnalysis
  ): Promise<void> {
    this.pendingAnalyses.set(projectId, analysis);
    await this.database.projects.setAnalysis(projectId, analysis);
  }

  public getTeam(teamId: TeamId): PendingTeam | undefined {
    return this.pendingTeams.get(teamId);
  }

  public listTeams(): ReadonlyMap<TeamId, PendingTeam> {
    return this.pendingTeams;
  }

  /** Save a team proposal. A change of state goes through `lifecycle`. */
  public async saveTeam(teamId: TeamId, team: PendingTeam): Promise<void> {
    this.pendingTeams.set(teamId, team);
    await this.database.teams.save(teamId, team);
    if (!this.savedTeams.has(teamId)) {
      this.savedTeams.add(teamId);
      await this.events.emit({
        type: 'team.proposed',
        actor: 'ceo',
        projectId: team.projectId,
        data: {
          teamId,
          positions: (team.analysis?.team_composition ?? []).map(
            m => m.position_id
          ),
        },
      });
    }
  }

  public async deleteTeam(teamId: TeamId): Promise<void> {
    this.pendingTeams.delete(teamId);
    this.savedTeams.delete(teamId);
    await this.database.teams.delete(teamId);
  }
}

/** Whether a project's documents are indexed: it can still be worked on. */
function isIndexed(status: ProjectStatus): boolean {
  return (
    status === 'paused' ||
    (ACTIVE_PROJECT_STATES as readonly string[]).includes(status)
  );
}
