/**
 * CEO Agent for AI.Office
 *
 * The central governing agent responsible for project analysis, team management,
 * and coordination of all office activities.
 */

import { AIOfficeError } from '../../shared/errors';
import {
  ProjectId,
  TeamId,
  Project,
  InboxItem,
  AgentMessage,
  MessagePriority,
} from '../../shared/types';
import { CEODatabase } from '../../data/database/ceo';
import { MessageQueue } from '../../shared/message-queue';
import { Logger } from '../../shared/logger';
import { z } from 'zod';
import { createTool } from '@mastra/core/tools';
import { Agent } from '@mastra/core/agent';
import { ProjectAnalysisSchema, ProjectAnalysis } from './types';
import * as path from 'path';
import * as fs from 'fs';
import {
  CEOPositionSchema,
  GlobalConfigSchema,
} from '../../data/config/schemas';
import {
  loadGlobalConfig,
  ensureCEOConfig,
  loadBackendsConfig,
} from '../../data/config/loader';
import { WorkerInstance } from '../../worker/instance';
import { WorkerSpawner } from '../../worker/spawner';

/**
 * Type for CEO configuration
 */
type CEOConfig = z.infer<typeof CEOPositionSchema>;

/**
 * Type for Global configuration
 */
type GlobalConfig = z.infer<typeof GlobalConfigSchema>;

/**
 * CEO Agent class
 * Implemented as a singleton to ensure only one CEO governs the office.
 */
export class CEOWorker {
  private static instance: CEOWorker | null = null;
  private isActive: boolean = false;
  private currentProjectId: ProjectId | null = null;
  private managedTeams: Set<TeamId> = new Set();
  private activeWorkers: Map<string, WorkerInstance> = new Map();
  private mastraAgent: Agent | null = null;
  private ceoDb: CEODatabase;
  private pendingAnalyses: Map<ProjectId, ProjectAnalysis> = new Map();
  private pendingTeams: Map<
    TeamId,
    { projectId: ProjectId; analysis: ProjectAnalysis; status: string }
  > = new Map();
  private projects: Map<ProjectId, Project> = new Map();
  private config: CEOConfig;
  private globalConfig: GlobalConfig;
  private backendType: string | null = null;
  private spawner: WorkerSpawner;
  private messageQueue: MessageQueue;
  private isGenerating: boolean = false;

  /**
   * Private constructor to enforce singleton pattern
   * @param config CEO configuration
   * @param globalConfig Global configuration
   */
  private constructor(
    config: CEOConfig,
    globalConfig: GlobalConfig,
    dbPath?: string
  ) {
    this.config = config;
    this.globalConfig = globalConfig;
    this.ceoDb = new CEODatabase(dbPath);
    this.spawner = new WorkerSpawner(globalConfig);
    this.messageQueue = new MessageQueue({
      enqueueMessage: msg => this.ceoDb.enqueueMessage(msg),
      dequeueMessage: id => this.ceoDb.dequeueMessage(id),
      getMessages: () => this.ceoDb.getMessages(),
    });

    Logger.configure(globalConfig.logging);
  }

  /**
   * Get the singleton instance of the CEO agent
   * @param config CEO configuration (optional, will be loaded from default paths if not provided)
   * @param globalConfig Global configuration (optional, will be loaded from default paths if not provided)
   * @param dbPath Optional path to the CEO database
   * @returns The CEO agent instance
   */
  public static getInstance(
    config?: CEOConfig,
    globalConfig?: GlobalConfig,
    dbPath?: string
  ): CEOWorker {
    if (!this.instance) {
      /**
       * If configuration is not provided, load from default paths
       */
      if (!config || !globalConfig) {
        const projectRoot = path.join(__dirname, '..', '..', '..');
        const positionsDir = path.join(projectRoot, 'positions');
        const globalConfigPath = path.join(
          projectRoot,
          'config',
          'config.yaml'
        );

        config = config || ensureCEOConfig(positionsDir);
        globalConfig = globalConfig || loadGlobalConfig(globalConfigPath);
      }

      this.instance = new CEOWorker(config, globalConfig, dbPath);
    }
    return this.instance;
  }

  /**
   * Reset the singleton instance (primarily for testing)
   */
  public static resetInstance(): void {
    this.instance = null;
  }

  /**
   * Start the CEO agent
   */
  async start(): Promise<void> {
    if (this.isActive) {
      throw new AIOfficeError('CEO agent is already running');
    }

    /**
     * Initialize database
     */
    await this.ceoDb.initializeSchema();

    /**
     * Load projects from database
     */
    const records = await this.ceoDb.getAllProjects();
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

    /**
     * Resolve backend configuration
     */
    const projectRoot = path.join(__dirname, '..', '..', '..');
    const backendsConfigPath = path.join(
      projectRoot,
      'config',
      'backends.yaml'
    );
    const backendsConfig = loadBackendsConfig(backendsConfigPath);
    const backendConfig = backendsConfig.backends[this.config.backend];

    if (!backendConfig) {
      throw new AIOfficeError(
        `Backend configuration not found: ${this.config.backend}`
      );
    }

    this.backendType = backendConfig.type;

    /**
     * Map to Mastra model config
     */
    let modelConfig: any;

    if (backendConfig.type === 'ollama') {
      modelConfig = {
        provider: 'openai',
        id: this.config.model,
        url: backendConfig.url
          ? `${backendConfig.url}/v1`
          : 'http://localhost:11434/v1',
      };
    } else if (backendConfig.type === 'openai-compatible') {
      modelConfig = {
        provider: 'openai',
        id: this.config.model,
        url: backendConfig.url,
        apiKey: backendConfig.api_key,
      };
    } else {
      modelConfig = {
        provider: backendConfig.type,
        id: this.config.model,
        apiKey: backendConfig.api_key,
        url: backendConfig.url,
      };
    }

    /**
     * Initialize the Mastra agent
     */
    this.mastraAgent = new Agent({
      id: 'ceo',
      name: this.config.name,
      instructions: this.config.system_prompt.replace(
        '{{user_prompt_extension}}',
        this.config.user_prompt_extension || ''
      ),
      model: modelConfig,
      tools: {
        get_message_queue: this.createGetQueueTool(),
      },
    });

    this.isActive = true;

    /**
     * Initialize message queue and start processing
     */
    await this.messageQueue.initialize();
    this.processQueue();

    Logger.info('CEO agent started', {
      backend: this.config.backend,
      model: this.config.model,
    });
    Logger.debug('CEO initialization details', {
      dataDirectory: this.globalConfig.data_directory,
    });
  }

  /**
   * Get the CEO's message queue for status overview
   */
  public getMessageQueue(): AgentMessage[] {
    return this.messageQueue.getAll();
  }

  /**
   * Create a tool for the agent to inspect its own queue
   */
  private createGetQueueTool() {
    return createTool({
      id: 'get_message_queue',
      description: 'Get the current list of pending messages in the CEO queue',
      inputSchema: z.object({}),
      outputSchema: z.object({
        messages: z.array(z.any()),
      }),
      execute: async () => {
        return { messages: this.messageQueue.getAll() };
      },
    });
  }

  /**
   * Persist a project to the central database
   */
  private async persistProject(projectId: ProjectId): Promise<void> {
    const project = this.projects.get(projectId);
    if (project) {
      await this.ceoDb.upsertProject({
        id: project.id,
        name: project.name || 'Unnamed Project',
        description: project.description || '',
        status: project.status,
        path: project.rootDirectory,
      });
    }
  }

  /**
   * Stop the CEO agent
   */
  async stop(): Promise<void> {
    if (!this.isActive) {
      throw new AIOfficeError('CEO agent is not running');
    }

    /**
     * Persist all active projects
     */
    for (const project of this.projects.values()) {
      if (
        project.status !== 'completed' &&
        project.status !== 'failed' &&
        project.status !== 'deleted'
      ) {
        await this.persistProject(project.id);
      }
    }

    /**
     * Terminate all active workers
     */
    for (const worker of this.activeWorkers.values()) {
      await worker.terminate();
    }
    this.activeWorkers.clear();

    /**
     * Clean up resources
     */
    this.isActive = false;
    this.currentProjectId = null;
    this.managedTeams.clear();

    Logger.info('CEO agent stopped');
  }

  /**
   * Submit a project to the CEO for analysis and execution
   * @param params Project parameters
   * @returns Project ID and document URL
   */
  async submitProject(params: {
    description: string;
    name?: string | undefined;
    rootDirectory: string;
  }): Promise<{ projectId: ProjectId; projectUrl: string }> {
    const { description, name, rootDirectory } = params;

    if (!this.isActive) {
      throw new AIOfficeError('CEO agent is not running');
    }

    const projectId = `project-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;

    const project: Project = {
      id: projectId,
      name,
      description,
      rootDirectory,
      status: 'analyzing',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.projects.set(projectId, project);
    await this.persistProject(projectId);

    const projectUrl = await this.createInitialProjectDocument(project);

    Logger.info('Project submitted, enqueued for analysis', {
      projectId,
      description,
      name,
      rootDirectory,
    });

    await this.messageQueue.enqueue({
      id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
      type: 'ANALYZE_PROJECT',
      sender: 'user',
      payload: { projectId },
      priority: MessagePriority.HIGH,
      createdAt: new Date().toISOString(),
    });

    // Trigger processing (non-blocking)
    this.processQueue();

    return { projectId, projectUrl };
  }

  /**
   * Re-evaluate a project based on updated project.md or a new description
   * @param projectId Project ID to re-evaluate
   * @param description Optional description if project.md is missing
   */
  async reEvaluateProject(
    projectId: ProjectId,
    description?: string
  ): Promise<void> {
    if (!this.isActive) {
      throw new AIOfficeError('CEO agent is not running');
    }

    const project = this.projects.get(projectId);
    if (!project) {
      throw new AIOfficeError(`Project not found: ${projectId}`);
    }

    if (description) {
      project.description = description;
    }

    project.status = 'analyzing';
    project.updatedAt = new Date().toISOString();
    await this.persistProject(projectId);

    Logger.info('Project re-evaluation requested, enqueued', { projectId });

    await this.messageQueue.enqueue({
      id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
      type: 'REEVALUATE_PROJECT',
      sender: 'user',
      payload: { projectId },
      priority: MessagePriority.HIGH,
      createdAt: new Date().toISOString(),
    });

    // Trigger processing (non-blocking)
    this.processQueue();
  }

  /**
   * Create an initial project.md document while analysis is pending
   */
  private async createInitialProjectDocument(project: Project): Promise<string> {
    const aiOfficeDir = path.join(project.rootDirectory, '.ai-office');
    if (!fs.existsSync(aiOfficeDir)) {
      fs.mkdirSync(aiOfficeDir, { recursive: true });
    }

    const projectMdPath = path.join(aiOfficeDir, 'project.md');

    let content = `# Project: ${project.name || 'Analyzing...'}\n`;
    content += `ID: ${project.id}\n`;
    content += `Status: ${project.status}\n\n`;

    content += `## Description\n${project.description}\n\n`;
    content += `*Analysis in progress...*\n`;

    fs.writeFileSync(projectMdPath, content);

    return path.relative(process.cwd(), projectMdPath);
  }

  /**
   * Wait for the message queue to be processed
   * Useful for tests or synchronization
   */
  public async waitForQueue(): Promise<void> {
    // Wait for at least one tick to let the queue start processing if it just got something
    await new Promise(resolve => setTimeout(resolve, 0));
    while (this.isGenerating || !this.messageQueue.isEmpty()) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }

  /**
   * Background process to handle message queue
   */
  private async processQueue(): Promise<void> {
    if (this.isGenerating || this.messageQueue.isEmpty() || !this.isActive) {
      return;
    }

    this.isGenerating = true;

    try {
      const message = await this.messageQueue.peek();
      if (!message) return;

      Logger.debug('CEO processing message', { type: message.type, id: message.id });

      if (message.type === 'ANALYZE_PROJECT') {
        await this.handleAnalyzeProject(message.payload.projectId);
      } else if (message.type === 'REEVALUATE_PROJECT') {
        await this.handleReEvaluateProject(message.payload.projectId);
      }

      // Remove from queue after successful processing
      await this.messageQueue.dequeue();
    } catch (error) {
      Logger.error('Error processing CEO message', {
        error: error instanceof Error ? error.message : String(error),
      });
      // Dequeue to avoid infinite loops on bad messages
      await this.messageQueue.dequeue();
    } finally {
      this.isGenerating = false;
      // Continue processing if there are more messages
      if (!this.messageQueue.isEmpty()) {
        setTimeout(() => this.processQueue(), 100);
      }
    }
  }

  private async handleAnalyzeProject(projectId: ProjectId): Promise<void> {
    this.currentProjectId = projectId;
    const project = this.projects.get(projectId);
    if (!project || !this.mastraAgent) return;

    try {
      const result = await this.mastraAgent.generate(project.description, {
        structuredOutput: {
          schema: ProjectAnalysisSchema,
          jsonPromptInjection:
            this.backendType === 'ollama' ||
            this.backendType === 'openai-compatible',
        },
      });

      const analysis = result.object as ProjectAnalysis;

      if (!project.name) {
        project.name = analysis.formal_name;
      }
      project.details = analysis.details;
      project.questions = analysis.questions;

      await this.createProjectDocument(project, analysis);

      this.pendingAnalyses.set(projectId, analysis);

      const teamId = `team-${projectId}`;
      this.pendingTeams.set(teamId, {
        projectId,
        analysis,
        status: 'awaiting_approval',
      });

      project.status = 'proposed';
      project.teamId = teamId;
      project.updatedAt = new Date().toISOString();

      await this.persistProject(projectId);

      Logger.info(
        `CEO has proposed a team for project ${projectId}. Please approve team ${teamId}.`
      );
    } catch (error) {
      project.status = 'failed';
      await this.persistProject(projectId);
      throw error;
    }
  }

  private async handleReEvaluateProject(projectId: ProjectId): Promise<void> {
    this.currentProjectId = projectId;
    const project = this.projects.get(projectId);
    if (!project || !this.mastraAgent) return;

    try {
      // For re-evaluation, we might want to read the project.md file again if it exists
      let content = project.description;
      const projectMdPath = path.join(project.rootDirectory, '.ai-office', 'project.md');
      if (fs.existsSync(projectMdPath)) {
        content = fs.readFileSync(projectMdPath, 'utf8');
      }

      const prompt = `
Re-evaluate the following project based on the current state of the project document.
Pay special attention to the "Answers" section if the user has provided clarification.

Project Document:
\`\`\`markdown
${content}
\`\`\`
`;

      const result = await this.mastraAgent.generate(prompt, {
        structuredOutput: {
          schema: ProjectAnalysisSchema,
          jsonPromptInjection:
            this.backendType === 'ollama' ||
            this.backendType === 'openai-compatible',
        },
      });

      const analysis = result.object as ProjectAnalysis;

      project.name = analysis.formal_name || project.name;
      project.details = analysis.details;
      project.questions = analysis.questions;

      await this.updateProjectDocument(project, analysis);

      this.pendingAnalyses.set(projectId, analysis);

      const teamId = `team-${projectId}`;
      this.pendingTeams.set(teamId, {
        projectId,
        analysis,
        status: 'awaiting_approval',
      });

      project.status = 'proposed';
      project.updatedAt = new Date().toISOString();

      await this.persistProject(projectId);

      Logger.info(`Project ${projectId} re-evaluation complete`);
    } catch (error) {
      project.status = 'failed';
      await this.persistProject(projectId);
      throw error;
    }
  }

  /**
   * Create the project.md document
   */
  private async createProjectDocument(
    project: Project,
    analysis: ProjectAnalysis
  ): Promise<string> {
    const aiOfficeDir = path.join(project.rootDirectory, '.ai-office');
    if (!fs.existsSync(aiOfficeDir)) {
      fs.mkdirSync(aiOfficeDir, { recursive: true });
    }

    const projectMdPath = path.join(aiOfficeDir, 'project.md');

    let content = `# Project: ${project.name || analysis.formal_name}\n`;
    content += `ID: ${project.id}\n`;
    content += `Status: ${project.status}\n\n`;

    content += `## Description\n${project.description}\n\n`;

    content += `## Details (Generated by CEO)\n${analysis.details}\n\n`;

    if (analysis.questions && analysis.questions.length > 0) {
      content += `## Questions (Generated by CEO)\n`;
      content += `Please answer these questions to clarify the project:\n\n`;
      for (const q of analysis.questions) {
        content += `- [ ] ${q}\n`;
      }
      content += `\n`;
    }

    content += `## Answers (Fill in here)\n\n`;

    content += `## Team Proposal\n`;
    for (const pos of analysis.team_composition) {
      content += `- **${pos.position_id}** (x${pos.count}): ${pos.reason}\n`;
    }
    content += `\n`;

    content += `## Plan\n*Plan will be generated after team approval.*\n\n`;

    content += `## TODO\n- [ ] Approve team\n- [ ] Generate execution plan\n- [ ] Execute project\n`;

    fs.writeFileSync(projectMdPath, content);

    return path.relative(process.cwd(), projectMdPath);
  }

  /**
   * Update the project.md document
   */
  private async updateProjectDocument(
    project: Project,
    analysis: ProjectAnalysis
  ): Promise<void> {
    const projectMdPath = path.join(project.rootDirectory, '.ai-office', 'project.md');
    const oldProjectMdPath = path.join(project.rootDirectory, '.ai-office', 'project.md');

    let activePath = projectMdPath;
    if (!fs.existsSync(projectMdPath)) {
      if (fs.existsSync(oldProjectMdPath)) {
        activePath = oldProjectMdPath;
      } else {
        return;
      }
    }

    const content = fs.readFileSync(activePath, 'utf8');

    // Update Name, Status, Details, Questions
    // We try to preserve existing Answers if possible
    // For now, let's just regenerate it but keep it simple

    let newContent = `# Project: ${project.name}\n`;
    newContent += `ID: ${project.id}\n`;
    newContent += `Status: ${project.status}\n\n`;

    newContent += `## Description\n${project.description}\n\n`;

    newContent += `## Details (Generated by CEO)\n${analysis.details}\n\n`;

    if (analysis.questions && analysis.questions.length > 0) {
      newContent += `## Questions (Generated by CEO)\n`;
      newContent += `Please answer these questions to clarify the project:\n\n`;
      for (const q of analysis.questions) {
        newContent += `- [ ] ${q}\n`;
      }
      newContent += `\n`;
    }

    // Try to extract existing answers
    const answersMatch = content.match(
      /## Answers \(Fill in here\)\n([\s\S]*?)\n## Team Proposal/
    );
    const existingAnswers = answersMatch?.[1]?.trim() ?? '';

    newContent += `## Answers (Fill in here)\n${existingAnswers}\n\n`;

    newContent += `## Team Proposal\n`;
    for (const pos of analysis.team_composition) {
      newContent += `- **${pos.position_id}** (x${pos.count}): ${pos.reason}\n`;
    }
    newContent += `\n`;

    // Preserve Plan and TODO if they exist
    const planMatch = content.match(/## Plan\n([\s\S]*?)\n## TODO/);
    const existingPlan =
      planMatch?.[1]?.trim() ?? '*Plan will be generated after team approval.*';

    newContent += `## Plan\n${existingPlan}\n\n`;

    const todoMatch = content.match(/## TODO\n([\s\S]*)$/);
    const existingTodo = todoMatch?.[1]?.trim() ?? '';

    newContent += `## TODO\n${existingTodo || '- [ ] Approve team\n- [ ] Generate execution plan\n- [ ] Execute project'}\n`;

    fs.writeFileSync(projectMdPath, newContent);

    // Cleanup old file if we moved to project.md
    if (activePath === oldProjectMdPath) {
      fs.unlinkSync(oldProjectMdPath);
    }
  }

  /**
   * Approve a plan for a project
   * @param projectId Project ID to approve plan for
   */
  async approveProjectPlan(projectId: ProjectId): Promise<void> {
    if (!this.isActive) {
      throw new AIOfficeError('CEO agent is not running');
    }

    const project = this.projects.get(projectId);
    if (!project) {
      throw new AIOfficeError(`Project not found: ${projectId}`);
    }

    if (project.status !== 'awaiting_plan_approval') {
      throw new AIOfficeError(
        `Project is not awaiting plan approval: ${project.status}`
      );
    }

    Logger.info('Approving project plan', { projectId });

    project.status = 'executing';
    project.updatedAt = new Date().toISOString();

    // Update project.md
    const projectMdPath = path.join(project.rootDirectory, '.ai-office', 'project.md');
    if (fs.existsSync(projectMdPath)) {
      let content = fs.readFileSync(projectMdPath, 'utf8');
      content = content.replace(/Status: .*/, `Status: ${project.status}`);
      content = content.replace(/- \[ \] Execute project/, '- [x] Execute project');
      fs.writeFileSync(projectMdPath, content);
    }

    Logger.info(`Plan for project ${projectId} approved. Execution begins.`);
  }

  /**
   * Get the current status of the CEO
   * @returns CEO status information
   */
  getStatus(): {
    isActive: boolean;
    currentProjectId: ProjectId | null;
    managedTeamsCount: number;
    activeWorkersCount: number;
    ceoQueueSize: number;
    isGenerating: boolean;
  } {
    return {
      isActive: this.isActive,
      currentProjectId: this.currentProjectId,
      managedTeamsCount: this.managedTeams.size,
      activeWorkersCount: this.activeWorkers.size,
      ceoQueueSize: this.messageQueue.getAll().length,
      isGenerating: this.isGenerating,
    };
  }

  /**
   * Get all active workers
   */
  public getActiveWorkers(): Map<string, WorkerInstance> {
    return this.activeWorkers;
  }

  /**
   * Approve a team proposal
   * @param teamId Team ID to approve
   */
  async approveTeam(teamId: TeamId): Promise<void> {
    if (!this.isActive) {
      throw new AIOfficeError('CEO agent is not running');
    }

    const pendingTeam = this.pendingTeams.get(teamId);
    if (!pendingTeam) {
      throw new AIOfficeError(`Team proposal not found: ${teamId}`);
    }

    Logger.info('Approving team proposal', {
      teamId,
      projectId: pendingTeam.projectId,
    });

    /*
     * Implementation plan for team assembly:
     * 1. Mark the team as approved/forming
     * 2. Allocate names for all requested workers
     * 3. Spawn worker instances for each position
     * 4. Initialize each worker (DB, workspace)
     * 5. Notify the CEO that the team is ready
     */

    pendingTeam.status = 'forming';
    this.managedTeams.add(teamId);

    const project = this.projects.get(pendingTeam.projectId);
    if (project) {
      project.status = 'planning';
      project.updatedAt = new Date().toISOString();

      // Update project.md
      const projectMdPath = path.join(project.rootDirectory, '.ai-office', 'project.md');
      if (fs.existsSync(projectMdPath)) {
        let content = fs.readFileSync(projectMdPath, 'utf8');
        content = content.replace(/Status: .*/, `Status: ${project.status}`);
        content = content.replace(/- \[ \] Approve team/, '- [x] Approve team');
        fs.writeFileSync(projectMdPath, content);
      }
    }

    // TODO: Implement actual worker spawning logic

    Logger.info('Team approved and assembly started', { teamId });
  }

  /**
   * Reject a team proposal
   * @param teamId Team ID to reject
   */
  async rejectTeam(teamId: TeamId): Promise<void> {
    if (!this.isActive) {
      throw new AIOfficeError('CEO agent is not running');
    }

    const pendingTeam = this.pendingTeams.get(teamId);
    if (!pendingTeam) {
      throw new AIOfficeError(`Team proposal not found: ${teamId}`);
    }

    /*
     * Implementation plan:
     * 1. Verify the team exists and is pending approval
     * 2. Mark the team as rejected
     * 3. Clean up any provisional resources
     * 4. Notify stakeholders
     */

    const project = this.projects.get(pendingTeam.projectId);
    if (project) {
      project.status = 'failed';
      project.updatedAt = new Date().toISOString();
    }

    this.pendingTeams.delete(teamId);
    if (this.currentProjectId === pendingTeam.projectId) {
      this.currentProjectId = null;
    }

    Logger.info('Team proposal rejected', { teamId });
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
   * Update a project
   */
  public async updateProject(id: ProjectId, update: Partial<Project>): Promise<Project> {
    const project = this.projects.get(id);
    if (!project) {
      throw new AIOfficeError(`Project not found: ${id}`);
    }

    Object.assign(project, update);
    project.updatedAt = new Date().toISOString();
    await this.persistProject(id);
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
    await this.persistProject(id);
    return project;
  }

  /**
   * Delete a project
   */
  public async deleteProject(id: ProjectId): Promise<void> {
    const project = this.projects.get(id);
    if (!project) {
      throw new AIOfficeError(`Project not found: ${id}`);
    }
    project.status = 'deleted';
    await this.ceoDb.deleteProject(id);
    this.projects.delete(id);
    // Also clean up pending analyses/teams if they exist
    this.pendingAnalyses.delete(id);
    if (project.teamId) {
      this.pendingTeams.delete(project.teamId);
    }
  }

  /**
   * Resume a paused or interrupted project
   * @param projectId Project ID to resume
   */
  async resumeProject(projectId: ProjectId): Promise<void> {
    if (!this.isActive) {
      throw new AIOfficeError('CEO agent is not running');
    }

    const project = this.projects.get(projectId);
    if (!project) {
      throw new AIOfficeError(`Project not found: ${projectId}`);
    }

    Logger.info(`Resuming project ${projectId} (current status: ${project.status})`, {
      projectId,
    });

    const projectMdPath = path.join(project.rootDirectory, '.ai-office', 'project.md');

    /**
     * If the project was already executing, we try to recover workers
     */
    if (project.status === 'executing') {
      const teamId = project.teamId || `team-${projectId}`;

      // 1. Recover workers
      const projectRoot = path.join(__dirname, '..', '..', '..');
      const positionsDir = path.join(projectRoot, 'positions');
      const recoveredWorkers = await this.spawner.recoverWorkers(positionsDir);

      const projectWorkers = recoveredWorkers.filter(
        w => w.getConfig().current_project === projectId || w.getConfig().team === teamId
      );

      if (projectWorkers.length > 0) {
        Logger.info(`Recovered ${projectWorkers.length} workers for project ${projectId}`);
        for (const worker of projectWorkers) {
          this.activeWorkers.set(worker.getConfig().id, worker);
        }
        this.managedTeams.add(teamId);
      } else {
        Logger.warn(`No workers found to recover for project ${projectId} in executing state.`);
      }
    }

    /**
     * Re-hydrate memory state from project.md if it exists
     */
    if (fs.existsSync(projectMdPath)) {
      await this.reEvaluateProject(projectId);
    } else {
      // Fallback: re-evaluate based on description if project document is missing
      await this.reEvaluateProject(projectId, project.description);
    }

    await this.persistProject(projectId);
    Logger.info(`Project ${projectId} resumption process initiated`);
  }

  /**
   * Get the team for a project
   */
  public getProjectTeam(projectId: ProjectId) {
    const project = this.projects.get(projectId);
    if (!project || !project.teamId) {
      return undefined;
    }
    return this.pendingTeams.get(project.teamId);
  }

  /**
   * Update the team for a project
   */
  public updateProjectTeam(projectId: ProjectId, update: any) {
    const team = this.getProjectTeam(projectId);
    if (!team) {
      throw new AIOfficeError(`Team for project ${projectId} not found`);
    }
    Object.assign(team, update);
    return team;
  }

  /**
   * List incoming questions
   */
  public async listInbox(): Promise<InboxItem[]> {
    const questionsMap = new Map<string, InboxItem>();

    // 1. Worker questions
    for (const [workerId, worker] of this.activeWorkers.entries()) {
      if (await worker.isAwaitingInput()) {
        const questionText = await worker.getLastQuestion();
        const config = worker.getConfig();
        const id = `q-worker-${workerId}`;
        const question: InboxItem = {
          id,
          senderId: workerId,
          senderName: config.name,
          text: questionText || 'Awaiting input...',
          createdAt: new Date().toISOString(),
        };

        if (config.current_project) {
          question.projectId = config.current_project;
        }

        questionsMap.set(id, question);
      }
    }

    // 2. CEO ambiguities
    for (const [projectId, analysis] of this.pendingAnalyses.entries()) {
      if (analysis.ambiguities && analysis.ambiguities.length > 0) {
        const id = `q-ceo-${projectId}`;
        questionsMap.set(id, {
          id,
          senderId: 'ceo',
          senderName: 'CEO',
          text: `Ambiguities in project ${projectId}: ${analysis.ambiguities.join(', ')}`,
          projectId,
          createdAt: new Date().toISOString(),
        });
      }
    }

    // 3. Team proposals awaiting approval
    for (const [teamId, teamInfo] of this.pendingTeams.entries()) {
      if (teamInfo.status === 'awaiting_approval') {
        const id = `q-approval-${teamId}`;
        questionsMap.set(id, {
          id,
          senderId: 'ceo',
          senderName: 'CEO',
          text: `Team proposal ${teamId} for project ${teamInfo.projectId} requires approval`,
          projectId: teamInfo.projectId,
          createdAt: new Date().toISOString(),
        });
      }
    }

    // 4. Resumption prompts for paused or interrupted projects
    for (const project of this.projects.values()) {
      const isInterrupted =
        [
          'analyzing',
          'proposed',
          'approved',
          'planning',
          'awaiting_plan_approval',
          'executing',
        ].includes(project.status) &&
        this.currentProjectId !== project.id &&
        !Array.from(this.activeWorkers.values()).some(
          w => w.getConfig().current_project === project.id
        );

      if (project.status === 'paused' || isInterrupted) {
        const id = `resume-${project.id}`;
        const reason = project.status === 'paused' ? 'is paused' : 'was interrupted';
        questionsMap.set(id, {
          id,
          senderId: 'ceo',
          senderName: 'CEO',
          text: `Project '${project.name || project.id}' ${reason}. Run 'ai-office project resume ${project.id}' to continue.`,
          projectId: project.id,
          createdAt: project.updatedAt,
        });
      }
    }

    return Array.from(questionsMap.values());
  }
}
