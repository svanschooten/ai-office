import { Project, ProjectId, TeamId } from '../core/types';
import { MessageBus } from '../core/message-bus';
import { AIOfficeError } from '../core/errors';
import { WorkerInstance } from './worker/instance';
import { ProjectAnalysis } from './ceo/types';
import { OfficeDatabase } from '../store/office-database';
import { Logger } from '../core/logger';
import type { Embedder } from '../runtime/embedding-service';
import { SyncEngine } from '../runtime/sync-engine';
import { VectorStore } from '../store/vector-store';
import { ProjectDatabase } from '../store/project-database';

export interface OfficeDeps {
  database: OfficeDatabase;
  messageBus: MessageBus;
  embeddings: Embedder;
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
  private pendingTeams: Map<
    TeamId,
    { projectId: ProjectId; analysis: ProjectAnalysis; status: string }
  > = new Map();
  private database: OfficeDatabase;
  private messageBus: MessageBus;
  private embeddings: Embedder;

  constructor(deps: OfficeDeps) {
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
    const records = await this.database.getAllProjects();
    for (const record of records) {
      this.projects.set(record.id, {
        id: record.id,
        name: record.name,
        description: record.description,
        status: record.status,
        rootDirectory: record.path,
        createdAt: record.updatedAt,
        updatedAt: record.updatedAt,
      });
    }
    Logger.info('Office initialized with projects from database', {
      count: records.length,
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
    await this.database.upsertProject({
      id: project.id,
      name: project.name || '',
      description: project.description || '',
      status: project.status || 'analyzing',
      path: project.rootDirectory || '',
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
      const projectDb = new ProjectDatabase(project.rootDirectory!);
      const vectorStore = new VectorStore(project.rootDirectory!);
      const engine = new SyncEngine(
        project.rootDirectory!,
        projectDb,
        vectorStore,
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

    await this.database.upsertProject({
      id: project.id,
      name: project.name || '',
      description: project.description || '',
      status: project.status || 'analyzing',
      path: project.rootDirectory || '',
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

    await this.database.upsertProject({
      id: project.id,
      name: project.name || '',
      description: project.description || '',
      status: project.status || 'paused',
      path: project.rootDirectory || '',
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
    await this.database.deleteProject(id);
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
   * Get all pending analyses
   */
  public getPendingAnalyses(): Map<ProjectId, ProjectAnalysis> {
    return this.pendingAnalyses;
  }

  /**
   * Get all pending teams
   */
  public getPendingTeams() {
    return this.pendingTeams;
  }
}
