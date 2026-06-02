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
  AgentMessageType,
  MessagePriority,
} from '../../shared/types';
import {
  MessageBus,
  Address,
  Message,
  InboxMessage,
} from '../../shared/message-bus';
import { BaseAgent } from '../../shared/base-agent';
import { Office } from '../office';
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
  listAvailablePositions,
  loadPositionConfig,
} from '../../data/config/loader';
import { WorkerInstance } from '../../worker/instance';
import { WorkerSpawner } from '../../worker/spawner';
import { getConfigDir, getPositionsDir, resolvePath } from '../../shared/paths';
import { NameAllocator } from '../../shared/names';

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
export class CEOWorker extends BaseAgent {
  private static instance: CEOWorker | null = null;
  private isActive: boolean = false;
  private currentProjectId: ProjectId | null = null;
  private managedTeams: Set<TeamId> = new Set();
  private mastraAgent: Agent | null = null;
  private office: Office;
  private config: CEOConfig;
  private globalConfig: GlobalConfig;
  private positionsDir: string;
  private backendType: string | null = null;
  private spawner: WorkerSpawner;
  private messageBus: MessageBus;
  private nameAllocator: NameAllocator;
  private messageHandler = this.handleIncomingMessage.bind(this);

  /**
   * Private constructor to enforce singleton pattern
   * @param office Office instance
   * @param config CEO configuration
   * @param globalConfig Global configuration
   * @param positionsDir Directory for position templates
   * @param messageBus System message bus
   */
  private constructor(
    office: Office,
    config: CEOConfig,
    globalConfig: GlobalConfig,
    positionsDir: string,
    messageBus: MessageBus
  ) {
    const db = office.getDatabase();
    super({
      enqueueMessage: msg => db.enqueueMessage(msg),
      dequeueMessage: id => db.dequeueMessage(id),
      getMessages: () => db.getMessages(),
    });
    this.office = office;
    this.config = config;
    this.globalConfig = globalConfig;
    this.positionsDir = positionsDir;
    this.messageBus = messageBus;
    this.spawner = new WorkerSpawner(globalConfig, messageBus);
    this.nameAllocator = new NameAllocator(
      resolvePath(
        globalConfig.names_file ||
          path.join(
            getConfigDir(path.join(__dirname, '..', '..', '..')),
            'names.txt'
          )
      )
    );

    Logger.configure(globalConfig.logging);
  }

  /**
   * Get the singleton instance of the CEO agent
   * @param office Office instance
   * @param config CEO configuration (optional, will be loaded from default paths if not provided)
   * @param globalConfig Global configuration (optional, will be loaded from default paths if not provided)
   * @param positionsDir Directory for position templates (optional)
   * @param messageBus System message bus
   * @returns The CEO agent instance
   */
  public static getInstance(
    office: Office,
    config?: CEOConfig,
    globalConfig?: GlobalConfig,
    positionsDir?: string,
    messageBus?: MessageBus
  ): CEOWorker {
    if (!this.instance) {
      if (!messageBus) {
        throw new Error('MessageBus is required to create CEO instance');
      }

      const projectRoot = path.join(__dirname, '..', '..', '..');
      const actualPositionsDir = positionsDir || getPositionsDir(projectRoot);

      /**
       * If configuration is not provided, load from default paths
       */
      if (!config || !globalConfig) {
        const configDir = getConfigDir(projectRoot);
        const globalConfigPath = path.join(configDir, 'config.yaml');

        config = config || ensureCEOConfig(actualPositionsDir);
        globalConfig = globalConfig || loadGlobalConfig(globalConfigPath);
      }

      this.instance = new CEOWorker(
        office,
        config,
        globalConfig,
        actualPositionsDir,
        messageBus
      );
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
     * Initialize office (loads projects)
     */
    await this.office.initialize();

    this.isActive = true;

    /**
     * Register with message bus
     */
    this.updateProjectSubscriptions();

    /**
     * Resolve backend configuration
     */
    const projectRoot = path.join(__dirname, '..', '..', '..');
    const backendsConfigPath = path.join(
      getConfigDir(projectRoot),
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

  protected shouldProcess(): boolean {
    return this.isActive;
  }

  protected getAgentIdentifier(): string {
    return 'CEO';
  }

  protected async handleMessage(message: AgentMessage): Promise<void> {
    if (
      message.type === AgentMessageType.ANALYZE_PROJECT ||
      message.type === 'ANALYZE_PROJECT'
    ) {
      await this.handleAnalyzeProject(message.payload.projectId);
    } else if (
      message.type === AgentMessageType.REEVALUATE_PROJECT ||
      message.type === 'REEVALUATE_PROJECT'
    ) {
      await this.handleReEvaluateProject(message.payload.projectId);
    }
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
        return { messages: this.getMessageQueue() };
      },
    });
  }

  /**
   * Persist a project state (delegate to Office)
   */
  private async persistProject(projectId: ProjectId): Promise<void> {
    const project = this.office.getProject(projectId);
    if (project) {
      await this.office.updateProject(projectId, project);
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
     * Unregister from message bus
     */
    this.messageBus.unregister('ceo', this.messageHandler);
    for (const project of this.office.listProjects()) {
      this.messageBus.unregister(
        `project:${project.id}` as Address,
        this.messageHandler
      );
    }

    /**
     * Persist all active projects
     */
    for (const project of this.office.listProjects()) {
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
    for (const worker of this.office.getActiveWorkers().values()) {
      await worker.terminate();
    }
    this.office.getActiveWorkers().clear();

    /**
     * Clean up resources
     */
    this.isActive = false;
    this.currentProjectId = null;
    this.managedTeams.clear();

    Logger.info('CEO agent stopped');
  }

  /**
   * Add a project to the office
   */
  public async addProject(project: Project): Promise<void> {
    await this.office.addProject(project);
    this.updateProjectSubscriptions();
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

    const project = this.office.getProject(projectId);
    if (!project) {
      throw new AIOfficeError(`Project not found: ${projectId}`);
    }

    if (description) {
      project.description = description;
    }

    project.status = 'analyzing';
    project.updatedAt = new Date().toISOString();
    await this.persistProject(projectId);

    await this.enqueueMessage({
      id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
      type: AgentMessageType.REEVALUATE_PROJECT,
      sender: 'user',
      payload: { projectId },
      priority: MessagePriority.HIGH,
      createdAt: new Date().toISOString(),
    });
  }

  private async generateAnalysis(
    prompt: string,
    maxRetries: number = 3
  ): Promise<ProjectAnalysis> {
    let currentPrompt = prompt;
    let attempts = 0;

    const positionsInfo = this.getAvailablePositionsInfo();
    const systemInstruction = `Available positions you can use for the team:\n${positionsInfo}\n\nPlease ensure the "position_id" in "team_composition" matches one of the available position IDs.`;

    while (attempts < maxRetries) {
      attempts++;
      try {
        const result = await this.mastraAgent!.generate(
          `${systemInstruction}\n\n${currentPrompt}`,
          {
            structuredOutput: {
              schema: ProjectAnalysisSchema,
              jsonPromptInjection:
                this.backendType === 'ollama' ||
                this.backendType === 'openai-compatible',
            },
          }
        );

        const analysis = result.object as ProjectAnalysis;
        const validation = this.validateTeamComposition(analysis);

        if (validation.valid) {
          return analysis;
        }

        Logger.warn(
          `Invalid team composition proposed (attempt ${attempts}):`,
          {
            feedback: validation.feedback,
          }
        );

        currentPrompt = `${prompt}\n\nYour previous proposal was invalid. Feedback: ${validation.feedback}. Please try again.`;
      } catch (error) {
        if (attempts >= maxRetries) {
          throw error;
        }
        Logger.warn(`Error generating analysis (attempt ${attempts}):`, {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    throw new AIOfficeError(
      'Failed to generate a valid project analysis after multiple attempts'
    );
  }

  private async handleAnalyzeProject(projectId: ProjectId): Promise<void> {
    this.currentProjectId = projectId;
    const project = this.office.getProject(projectId);
    if (!project || !this.mastraAgent) return;

    try {
      const analysis = await this.generateAnalysis(project.description);

      if (!project.name) {
        project.name = analysis.formal_name;
      }
      project.details = analysis.details;
      project.questions = analysis.questions;

      await this.createProjectDocument(project, analysis);

      this.office.getPendingAnalyses().set(projectId, analysis);

      const teamId = `team-${projectId}`;
      this.office.getPendingTeams().set(teamId, {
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
    const project = this.office.getProject(projectId);
    if (!project || !this.mastraAgent) return;

    try {
      // For re-evaluation, we might want to read the project.md file again if it exists
      let content = project.description;
      const projectMdPath = path.join(
        project.rootDirectory,
        '.ai-office',
        'project.md'
      );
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

      const analysis = await this.generateAnalysis(prompt);

      project.name = analysis.formal_name || project.name;
      project.details = analysis.details;
      project.questions = analysis.questions;

      await this.updateProjectDocument(project, analysis);

      this.office.getPendingAnalyses().set(projectId, analysis);

      const teamId = `team-${projectId}`;
      this.office.getPendingTeams().set(teamId, {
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
   * Get formatted information about available positions for the LLM
   */
  private getAvailablePositionsInfo(): string {
    const positions = listAvailablePositions(this.positionsDir);
    return positions
      .map(p => {
        const tools = p.tools?.allowed?.join(', ') ?? 'No special tools';
        return `- ID: ${p.id}\n  Name: ${p.name}\n  Description: ${p.description ?? 'No description'}\n  Capabilities (Tools): ${tools}`;
      })
      .join('\n');
  }

  /**
   * Validate the proposed team composition against available positions
   */
  private validateTeamComposition(analysis: ProjectAnalysis): {
    valid: boolean;
    feedback?: string;
  } {
    const availablePositions = listAvailablePositions(this.positionsDir);
    const availableIds = availablePositions.map(p => p.id);
    const errors: string[] = [];

    for (const member of analysis.team_composition) {
      if (!availableIds.includes(member.position_id)) {
        errors.push(`Position ID "${member.position_id}" is not available.`);
      }
    }

    if (errors.length > 0) {
      return {
        valid: false,
        feedback: `The following errors were found in the team proposal:\n${errors.join(
          '\n'
        )}\n\nAvailable position IDs are: ${availableIds.join(
          ', '
        )}. Please only use available positions.`,
      };
    }

    return { valid: true };
  }

  /**
   * Update the project.md document
   */
  private async updateProjectDocument(
    project: Project,
    analysis: ProjectAnalysis
  ): Promise<void> {
    const projectMdPath = path.join(
      project.rootDirectory,
      '.ai-office',
      'project.md'
    );
    const oldProjectMdPath = path.join(
      project.rootDirectory,
      '.ai-office',
      'project.md'
    );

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

    const project = this.office.getProject(projectId);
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
    const projectMdPath = path.join(
      project.rootDirectory,
      '.ai-office',
      'project.md'
    );
    if (fs.existsSync(projectMdPath)) {
      let content = fs.readFileSync(projectMdPath, 'utf8');
      content = content.replace(/Status: .*/, `Status: ${project.status}`);
      content = content.replace(
        /- \[ \] Execute project/,
        '- [x] Execute project'
      );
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
      activeWorkersCount: this.office.getActiveWorkers().size,
      ceoQueueSize: this.messageQueue.getAll().length,
      isGenerating: this.isGenerating,
    };
  }

  /**
   * Get all active workers
   */
  public getActiveWorkers(): Map<string, WorkerInstance> {
    return this.office.getActiveWorkers();
  }

  /**
   * Approve a team proposal
   * @param teamId Team ID to approve
   */
  async approveTeam(teamId: TeamId): Promise<void> {
    if (!this.isActive) {
      throw new AIOfficeError('CEO agent is not running');
    }

    const pendingTeam = this.office.getPendingTeams().get(teamId);
    if (!pendingTeam) {
      throw new AIOfficeError(`Team proposal not found: ${teamId}`);
    }

    Logger.info('Approving team proposal', {
      teamId,
      projectId: pendingTeam.projectId,
    });

    pendingTeam.status = 'forming';
    this.managedTeams.add(teamId);

    const project = this.office.getProject(pendingTeam.projectId);
    if (!project) {
      throw new AIOfficeError(`Project not found: ${pendingTeam.projectId}`);
    }

    project.status = 'planning';
    project.updatedAt = new Date().toISOString();

    // Update project.md
    const projectMdPath = path.join(
      project.rootDirectory,
      '.ai-office',
      'project.md'
    );
    if (fs.existsSync(projectMdPath)) {
      let content = fs.readFileSync(projectMdPath, 'utf8');
      content = content.replace(/Status: .*/, `Status: ${project.status}`);
      content = content.replace(/- \[ \] Approve team/, '- [x] Approve team');
      fs.writeFileSync(projectMdPath, content);
    }

    // Actual worker spawning logic
    try {
      const teamComposition = pendingTeam.analysis.team_composition;
      Logger.info(
        `Spawning ${teamComposition.length} worker types for team ${teamId}`
      );

      for (const member of teamComposition) {
        const positionId = member.position_id;
        const count = member.count || 1;

        // Load position config
        const positionPath = path.join(this.positionsDir, `${positionId}.yaml`);
        const positionConfig = loadPositionConfig(positionPath);

        for (let i = 0; i < count; i++) {
          const name = this.nameAllocator.allocate(
            this.globalConfig.name_collision_strategy
          );

          Logger.info(`Spawning worker: ${name} (${positionId})`);

          const worker = await this.spawner.spawn(name, positionConfig, {
            team: teamId,
            rootDirectory: project.rootDirectory,
            spawnReason: member.reason,
            backend: positionConfig.default_backend || this.config.backend,
            model: positionConfig.default_model || this.config.model,
          });

          // Register in office
          this.office.addWorker(worker.getConfig().id, worker);

          // Set current project for worker
          worker.getConfig().current_project = project.id;
        }
      }

      pendingTeam.status = 'planning';
      Logger.info('Team assembly complete', { teamId });

      // Notify workers to start planning
      const projectTitle = project.name || project.id;
      const planningInstruction = `You are part of team ${teamId} for project "${projectTitle}".
The project objective is: ${project.description}

Please collaborate with your team to create a detailed execution plan in project.md.
You should:
1. Discuss the technical approach with your peers if needed using the ask_worker tool.
2. Use manage_project_doc tool to update the 'Plan' section in project.md.
3. Once the plan is ready and agreed upon, the user will be asked for approval.

Start by analyzing the requirements and drafting your part of the plan.`;

      const workers = Array.from(
        this.office.getActiveWorkers().values()
      ).filter(w => w.getConfig().team === teamId);

      for (const worker of workers) {
        await this.messageBus.publish({
          id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
          from: 'ceo',
          to: `worker:${worker.getConfig().id}` as Address,
          intent: 'delegate',
          subject: 'project',
          markdown: planningInstruction,
          metadata: { projectId: project.id },
          priority: MessagePriority.HIGH,
          createdAt: new Date().toISOString(),
        });
      }
    } catch (error) {
      Logger.error('Failed to assemble team', {
        teamId,
        error: error instanceof Error ? error.message : String(error),
      });
      project.status = 'failed';
      await this.persistProject(project.id);
      throw error;
    }

    await this.persistProject(project.id);
  }

  /**
   * Reject a team proposal
   * @param teamId Team ID to reject
   */
  async rejectTeam(teamId: TeamId): Promise<void> {
    if (!this.isActive) {
      throw new AIOfficeError('CEO agent is not running');
    }

    const pendingTeam = this.office.getPendingTeams().get(teamId);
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

    const project = this.office.getProject(pendingTeam.projectId);
    if (project) {
      project.status = 'failed';
      project.updatedAt = new Date().toISOString();
    }

    this.office.getPendingTeams().delete(teamId);
    if (this.currentProjectId === pendingTeam.projectId) {
      this.currentProjectId = null;
    }

    Logger.info('Team proposal rejected', { teamId });
  }

  /**
   * List all projects
   */
  public listProjects(): Project[] {
    return this.office.listProjects();
  }

  /**
   * Get a project by ID
   */
  public getProject(id: ProjectId): Project | undefined {
    return this.office.getProject(id);
  }

  /**
   * Update a project
   */
  public async updateProject(
    id: ProjectId,
    update: Partial<Project>
  ): Promise<Project> {
    const project = await this.office.updateProject(id, update);
    this.updateProjectSubscriptions();
    return project;
  }

  /**
   * Pause a project
   */
  public async pauseProject(id: ProjectId): Promise<Project> {
    const project = await this.office.pauseProject(id);
    this.updateProjectSubscriptions();
    return project;
  }

  /**
   * Delete a project
   */
  public async deleteProject(id: ProjectId): Promise<void> {
    this.messageBus.unregister(`project:${id}` as Address, this.messageHandler);
    await this.office.deleteProject(id);
    this.office.getPendingAnalyses().delete(id);
    // Also clean up pending teams if they exist
    for (const [teamId, team] of this.office.getPendingTeams().entries()) {
      if (team.projectId === id) {
        this.office.getPendingTeams().delete(teamId);
      }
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

    const project = this.office.getProject(projectId);
    if (!project) {
      throw new AIOfficeError(`Project not found: ${projectId}`);
    }

    Logger.info(
      `Resuming project ${projectId} (current status: ${project.status})`,
      {
        projectId,
      }
    );

    const projectMdPath = path.join(
      project.rootDirectory,
      '.ai-office',
      'project.md'
    );

    /**
     * If the project was already executing, we try to recover workers
     */
    if (project.status === 'executing') {
      const teamId = project.teamId || `team-${projectId}`;

      // 1. Recover workers
      const projectRoot = path.join(__dirname, '..', '..', '..');
      const positionsDir = getPositionsDir(projectRoot);
      const recoveredWorkers = await this.spawner.recoverWorkers(positionsDir);

      const projectWorkers = recoveredWorkers.filter(
        w =>
          w.getConfig().current_project === projectId ||
          w.getConfig().team === teamId
      );

      if (projectWorkers.length > 0) {
        Logger.info(
          `Recovered ${projectWorkers.length} workers for project ${projectId}`
        );
        for (const worker of projectWorkers) {
          this.office.addWorker(worker.getConfig().id, worker);
        }
        this.managedTeams.add(teamId);
      } else {
        Logger.warn(
          `No workers found to recover for project ${projectId} in executing state.`
        );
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
    const project = this.office.getProject(projectId);
    if (!project?.teamId) {
      return undefined;
    }
    return this.office.getPendingTeams().get(project.teamId);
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

    // 1. Message Bus Inbox
    const busInbox = await this.office.getDatabase().getInbox();
    for (const msg of busInbox) {
      questionsMap.set(msg.id, {
        id: msg.id,
        senderId: msg.from,
        senderName: msg.from,
        text: `[${msg.intent}] ${msg.subject}: ${msg.markdown.substring(0, 100)}${msg.markdown.length > 100 ? '...' : ''}`,
        createdAt: msg.receivedAt,
      });
    }

    // 2. Worker questions from Database
    const dbQuestions = await this.office.getDatabase().getQuestions();
    for (const q of dbQuestions) {
      questionsMap.set(q.id, {
        id: q.id,
        senderId: q.senderId,
        senderName: q.senderName,
        text: q.text,
        projectId: q.projectId,
        createdAt: q.createdAt,
      });
    }

    // 2. Worker state (awaiting input)
    for (const [workerId, worker] of this.office.getActiveWorkers().entries()) {
      if (await worker.isAwaitingInput()) {
        const questionText = await worker.getLastQuestion();
        const config = worker.getConfig();
        const id = `q-worker-status-${workerId}`;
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
    for (const [projectId, analysis] of this.office
      .getPendingAnalyses()
      .entries()) {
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
    for (const [teamId, teamInfo] of this.office.getPendingTeams().entries()) {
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
    for (const project of this.office.listProjects()) {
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
        !Array.from(this.office.getActiveWorkers().values()).some(
          w => w.getConfig().current_project === project.id
        );

      if (project.status === 'paused' || isInterrupted) {
        const id = `resume-${project.id}`;
        const reason =
          project.status === 'paused' ? 'is paused' : 'was interrupted';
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

  /**
   * Handle an incoming message from the Message Bus
   */
  async handleIncomingMessage(message: Message): Promise<void> {
    const inboxMessage: InboxMessage = {
      ...message,
      status: 'pending',
      receivedAt: new Date().toISOString(),
    };

    await this.office.getDatabase().addToInbox(inboxMessage);

    // If it's a question from a worker, also add to questions table for backward compatibility/UI
    if (message.intent === 'request' && message.subject === 'Question') {
      await this.office.getDatabase().addQuestion({
        id: message.id,
        senderId: message.from,
        senderName: (message.metadata?.workerName as string) || message.from,
        text: message.markdown,
        projectId: message.metadata?.projectId as string,
      });
    }

    // Map Message Bus intent to AgentMessageType
    let agentMessageType = AgentMessageType.PEER_MESSAGE;
    if (message.intent === 'request' || message.intent === 'delegate') {
      agentMessageType = AgentMessageType.EXECUTE_TASK;
    }

    await this.enqueueMessage({
      id: message.id,
      type: agentMessageType,
      sender: message.from,
      payload: message,
      priority: message.priority || MessagePriority.NORMAL,
      createdAt: message.createdAt,
    });
  }

  /**
   * Update message bus subscriptions for active projects
   */
  private updateProjectSubscriptions(): void {
    if (!this.isActive) return;

    // Register for 'ceo' address
    this.messageBus.register('ceo', this.messageHandler);

    const projects = this.office.listProjects();
    for (const project of projects) {
      const address = `project:${project.id}` as Address;
      const isActive =
        project.status !== 'completed' &&
        project.status !== 'paused' &&
        project.status !== 'failed';

      if (isActive) {
        this.messageBus.register(address, this.messageHandler);
      } else {
        this.messageBus.unregister(address, this.messageHandler);
      }
    }
  }
}
