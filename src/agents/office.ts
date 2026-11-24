import { Project, ProjectId, TeamId } from '../core/types';
import { MessageBus } from '../core/message-bus';
import { AIOfficeError } from '../core/errors';
import { WorkerInstance } from './worker/instance';
import { ProjectAnalysis } from './ceo/types';
import { OfficeDatabase } from '../store/office-database';
import { Logger } from '../core/logger';
import type { Embedder } from '../runtime/embedding-service';
import { SyncEngine } from '../runtime/sync-engine';
import type { TeamRecord } from '../store/repositories/teams';
import { EventSink, NO_EVENTS } from '../core/events';

/** A team proposal and its state. */
export type PendingTeam = TeamRecord<ProjectAnalysis>;

export interface OfficeDeps {
  database: OfficeDatabase;
  messageBus: MessageBus;
  embeddings: Embedder;
  /** Where events are recorded; defaults to nowhere. */
  events?: EventSink | undefined;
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
  /** The status last saved, to detect status changes. */
  private savedStatus = new Map<string, string>();
  private savedTeamStatus = new Map<TeamId, string>();

  constructor(deps: OfficeDeps) {
    this.events = deps.events ?? NO_EVENTS;
    this.database = deps.database;
    this.messageBus = deps.messageBus;
    this.embeddings = deps.embeddings;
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
      this.savedStatus.set(record.id, record.status);
    }
    this.pendingAnalyses =
      await this.database.projects.listAnalyses<ProjectAnalysis>();
    this.pendingTeams = await this.database.teams.list<ProjectAnalysis>();
    for (const [teamId, team] of this.pendingTeams) {
      this.savedTeamStatus.set(teamId, team.status);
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
   * Add a new project
   */
  public async addProject(project: Project): Promise<void> {
    this.projects.set(project.id, project);
    await this.database.projects.save(project);
    this.savedStatus.set(project.id, project.status);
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

      await engine.start();
      this.projectEngines.set(project.id, engine);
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
      throw new AIOfficeError(`Project not found: ${id}`);
    }

    const oldPath = project.rootDirectory;
    Object.assign(project, update);
    project.updatedAt = new Date().toISOString();

    await this.persist(project);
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
   * Pause a project
   */
  public async pauseProject(id: ProjectId): Promise<Project> {
    const project = this.projects.get(id);
    if (!project) {
      throw new AIOfficeError(`Project not found: ${id}`);
    }
    project.status = 'paused';
    project.updatedAt = new Date().toISOString();

    await this.persist(project);
    await this.events.emit({
      type: 'project.paused',
      actor: 'user',
      projectId: id,
      data: {},
    });

    return project;
  }

  /**
   * Stop all project engines and close databases.
   */
  public async close(): Promise<void> {
    // Engines still starting are added to the map when they finish
    await Promise.allSettled(this.initializationPromises.values());
    const engines = Array.from(this.projectEngines.values());
    this.projectEngines.clear();
    await Promise.all(engines.map(engine => engine.stop()));
    await this.database.close();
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
    this.savedStatus.delete(id);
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
    if (project) await this.persist(project);
  }

  /** Save a project and record a status change, if there was one. */
  private async persist(project: Project): Promise<void> {
    await this.database.projects.save(project);
    const from = this.savedStatus.get(project.id);
    this.savedStatus.set(project.id, project.status);
    if (from !== undefined && from !== project.status) {
      await this.events.emit({
        type: 'project.status_changed',
        actor: 'system',
        projectId: project.id,
        data: { from, to: project.status },
      });
    }
  }

  public getAnalysis(projectId: ProjectId): ProjectAnalysis | undefined {
    return this.pendingAnalyses.get(projectId);
  }

  public listAnalyses(): ReadonlyMap<ProjectId, ProjectAnalysis> {
    return this.pendingAnalyses;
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

  /** Save a team proposal or its new state. */
  public async saveTeam(teamId: TeamId, team: PendingTeam): Promise<void> {
    this.pendingTeams.set(teamId, team);
    await this.database.teams.save(teamId, team);
    const from = this.savedTeamStatus.get(teamId);
    this.savedTeamStatus.set(teamId, team.status);
    if (from === undefined) {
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
    } else if (from !== team.status) {
      await this.events.emit({
        type: 'team.status_changed',
        actor: 'system',
        projectId: team.projectId,
        data: { teamId, from, to: team.status },
      });
    }
  }

  public async deleteTeam(teamId: TeamId): Promise<void> {
    this.pendingTeams.delete(teamId);
    this.savedTeamStatus.delete(teamId);
    await this.database.teams.delete(teamId);
  }
}
