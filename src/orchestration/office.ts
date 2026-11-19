import * as path from 'path';
import { Project, ProjectId, TeamId } from '../shared/types';
import { MessageBus } from '../shared/message-bus';
import { redactBackend } from '../data/config/secrets';
import { loadBackendsConfig, saveBackendsConfig } from '../data/config/loader';
import { BackendSchema } from '../data/config/schemas';
import { AIOfficeError } from '../shared/errors';
import { WorkerInstance } from '../worker/instance';
import { ProjectAnalysis } from './ceo/types';
import { OfficeDatabase } from '../data/database/office';
import { Logger } from '../shared/logger';
import { EmbeddingService } from '../shared/embedding-service';
import { SyncEngine } from './sync-engine';
import { VectorStore } from '../shared/vector-store';
import { ProjectDatabase } from '../data/database/project';

import { getConfigDir } from '../shared/paths';

/**
 * Office class manages the administrative state of AI.Office
 * including backends, projects, and questions.
 */
export class Office {
  private projects: Map<ProjectId, Project> = new Map();
  private projectEngines: Map<ProjectId, SyncEngine> = new Map();
  private initializationPromises: Map<ProjectId, Promise<void>> = new Map();
  private backendsConfigPath: string;
  private activeWorkers: Map<string, WorkerInstance> = new Map();
  private pendingAnalyses: Map<ProjectId, ProjectAnalysis> = new Map();
  private pendingTeams: Map<
    TeamId,
    { projectId: ProjectId; analysis: ProjectAnalysis; status: string }
  > = new Map();
  private database: OfficeDatabase;
  private messageBus: MessageBus | undefined;
  private ceo: any; // Type as any to avoid circular dependency, or use an interface
  private embeddingService: EmbeddingService;

  constructor(projectRoot: string, dbPath?: string) {
    this.backendsConfigPath = path.join(
      getConfigDir(projectRoot),
      'backends.yaml'
    );
    this.database = new OfficeDatabase(dbPath);
    this.embeddingService = EmbeddingService.getInstance();
  }

  /**
   * Set the CEO agent for the office
   */
  public setCEO(ceo: any): void {
    this.ceo = ceo;
  }

  /**
   * Set the Message Bus for the office
   */
  public setMessageBus(messageBus: MessageBus): void {
    this.messageBus = messageBus;
  }

  /**
   * Get the Message Bus
   */
  public getMessageBus(): MessageBus | undefined {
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
   * List all backends
   */
  public listBackends() {
    const config = loadBackendsConfig(this.backendsConfigPath);
    return Object.entries(config.backends).map(([id, backend]) =>
      redactBackend(id, backend)
    );
  }

  /**
   * Get a backend by ID
   */
  public getBackend(id: string) {
    const config = loadBackendsConfig(this.backendsConfigPath);
    const backend = config.backends[id];
    if (!backend) return undefined;
    return redactBackend(id, backend);
  }

  /**
   * Add a new backend
   */
  public addBackend(id: string, backend: Record<string, unknown>) {
    const config = loadBackendsConfig(this.backendsConfigPath);

    if (config.backends[id]) {
      throw new AIOfficeError(`Backend already exists: ${id}`);
    }

    // Validate with schema
    config.backends[id] = BackendSchema.parse(backend);

    saveBackendsConfig(this.backendsConfigPath, config);
    return redactBackend(id, config.backends[id]);
  }

  /**
   * Update a backend
   */
  public updateBackend(id: string, update: Record<string, unknown>) {
    const config = loadBackendsConfig(this.backendsConfigPath);

    if (!config.backends[id]) {
      throw new AIOfficeError(`Backend not found: ${id}`);
    }

    // `null` removes a field, e.g. `{ api_key: null }` drops a literal key
    const merged: Record<string, unknown> = {
      ...config.backends[id],
      ...update,
    };
    for (const [key, value] of Object.entries(update)) {
      if (value === null) delete merged[key];
    }
    // Store what the schema accepts, not the raw request body
    config.backends[id] = BackendSchema.parse(merged);

    saveBackendsConfig(this.backendsConfigPath, config);
    return redactBackend(id, config.backends[id]);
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
        this.embeddingService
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

  /**
   * Approve a team proposal
   */
  public async approveTeam(teamId: TeamId): Promise<void> {
    return this.ceo.approveTeam(teamId);
  }

  /**
   * Reject a team proposal
   */
  public async rejectTeam(teamId: TeamId): Promise<void> {
    return this.ceo.rejectTeam(teamId);
  }

  /**
   * Approve a project plan
   */
  public async approveProjectPlan(id: ProjectId): Promise<void> {
    return this.ceo.approveProjectPlan(id);
  }

  /**
   * Re-evaluate a project
   */
  public async reEvaluateProject(
    id: ProjectId,
    description?: string
  ): Promise<void> {
    return this.ceo.reEvaluateProject(id, description);
  }

  /**
   * Resume a project
   */
  public async resumeProject(id: ProjectId): Promise<void> {
    return this.ceo.resumeProject(id);
  }

  /**
   * Get a project team
   */
  public getProjectTeam(id: ProjectId) {
    return this.ceo.getProjectTeam(id);
  }

  /**
   * Update a project team
   */
  public updateProjectTeam(id: ProjectId, update: any) {
    return this.ceo.updateProjectTeam(id, update);
  }

  /**
   * List inbox
   */
  public async listInbox() {
    return this.ceo.listInbox();
  }

  /**
   * Respond to an inbox item
   */
  public async respondToInbox(messageId: string, response: string) {
    return this.ceo.respondToInbox(messageId, response);
  }

  /**
   * Dismiss an inbox item
   */
  public async dismissInboxItem(messageId: string) {
    return this.ceo.dismissInboxItem(messageId);
  }
}
