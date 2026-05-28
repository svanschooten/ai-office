/**
 * CEO Agent for AI.Office
 *
 * The central governing agent responsible for task analysis, team management,
 * and coordination of all office activities.
 */

import { AIOfficeError } from '../../shared/errors';
import { TaskId, TeamId, Task, Question } from '../../shared/types';
import { z } from 'zod';
import { Agent } from '@mastra/core/agent';
import { TaskAnalysisSchema, TaskAnalysis } from './types';
import * as path from 'path';
import {
  CEOPositionSchema,
  GlobalConfigSchema,
  BackendSchema,
} from '../../data/config/schemas';
import {
  loadGlobalConfig,
  ensureCEOConfig,
  loadBackendsConfig,
  saveBackendsConfig,
} from '../../data/config/loader';
import { WorkerInstance } from '../../worker/instance';
import { Logger } from '../../shared/logger';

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
export class CEOAgent {
  private static instance: CEOAgent | null = null;
  private isActive: boolean = false;
  private currentTaskId: TaskId | null = null;
  private managedTeams: Set<TeamId> = new Set();
  private activeWorkers: Map<string, WorkerInstance> = new Map();
  private mastraAgent: Agent | null = null;
  private pendingAnalyses: Map<TaskId, TaskAnalysis> = new Map();
  private pendingTeams: Map<
    TeamId,
    { taskId: TaskId; analysis: TaskAnalysis; status: string }
  > = new Map();
  private tasks: Map<TaskId, Task> = new Map();
  private config: CEOConfig;
  private globalConfig: GlobalConfig;
  private backendType: string | null = null;
  // TODO: Use spawner when team management is implemented
  // private spawner: WorkerSpawner;

  /**
   * Private constructor to enforce singleton pattern
   * @param config CEO configuration
   * @param globalConfig Global configuration
   */
  private constructor(config: CEOConfig, globalConfig: GlobalConfig) {
    this.config = config;
    this.globalConfig = globalConfig;
    // this.spawner = new WorkerSpawner(globalConfig);

    Logger.configure(globalConfig.logging);
  }

  /**
   * Get the singleton instance of the CEO agent
   * @param config CEO configuration (optional, will be loaded from default paths if not provided)
   * @param globalConfig Global configuration (optional, will be loaded from default paths if not provided)
   * @returns The CEO agent instance
   */
  public static getInstance(
    config?: CEOConfig,
    globalConfig?: GlobalConfig
  ): CEOAgent {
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

      this.instance = new CEOAgent(config, globalConfig);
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
    });

    this.isActive = true;
    Logger.info('CEO agent started', {
      backend: this.config.backend,
      model: this.config.model,
    });
    Logger.debug('CEO initialization details', {
      dataDirectory: this.globalConfig.data_directory,
    });
  }

  /**
   * Stop the CEO agent
   */
  async stop(): Promise<void> {
    if (!this.isActive) {
      throw new AIOfficeError('CEO agent is not running');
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
    this.currentTaskId = null;
    this.managedTeams.clear();

    Logger.info('CEO agent stopped');
  }

  /**
   * Submit a task to the CEO for analysis and execution
   * @param description Task description
   * @returns Task ID
   */
  async submitTask(description: string): Promise<TaskId> {
    if (!this.isActive || !this.mastraAgent) {
      throw new AIOfficeError('CEO agent is not running');
    }

    const taskId = `task-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
    this.currentTaskId = taskId;

    const task: Task = {
      id: taskId,
      description,
      status: 'analyzing',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.tasks.set(taskId, task);

    Logger.info('Task submitted, beginning analysis', { taskId, description });

    try {
      const result = await this.mastraAgent.generate(description, {
        structuredOutput: {
          schema: TaskAnalysisSchema,
          jsonPromptInjection:
            this.backendType === 'ollama' ||
            this.backendType === 'openai-compatible',
        },
      });

      const analysis = result.object as TaskAnalysis;

      Logger.info('Task analysis complete', {
        taskId,
        subtasksCount: analysis.subtasks.length,
        teamSize: analysis.team_composition.reduce(
          (acc: number, curr: { count: number }) => acc + curr.count,
          0
        ),
      });

      if (analysis.ambiguities && analysis.ambiguities.length > 0) {
        Logger.warn('CEO identified ambiguities in task', {
          taskId,
          ambiguities: analysis.ambiguities,
        });
      }

      /**
       * Store analysis and propose a team
       */
      this.pendingAnalyses.set(taskId, analysis);

      const teamId = `team-${taskId}`;
      this.pendingTeams.set(teamId, {
        taskId,
        analysis,
        status: 'awaiting_approval',
      });

      const task = this.tasks.get(taskId);
      if (task) {
        task.status = 'proposed';
        task.teamId = teamId;
        task.updatedAt = new Date().toISOString();
      }

      Logger.info(
        `CEO has proposed a team for task ${taskId}. Please approve team ${teamId}.`
      );

      return taskId;
    } catch (error) {
      Logger.error('Task analysis failed', {
        taskId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw new AIOfficeError(
        `Failed to analyze task: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /**
   * Get the current status of the CEO
   * @returns CEO status information
   */
  getStatus(): {
    isActive: boolean;
    currentTaskId: TaskId | null;
    managedTeamsCount: number;
    activeWorkersCount: number;
  } {
    return {
      isActive: this.isActive,
      currentTaskId: this.currentTaskId,
      managedTeamsCount: this.managedTeams.size,
      activeWorkersCount: this.activeWorkers.size,
    };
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
      taskId: pendingTeam.taskId,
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

    const task = this.tasks.get(pendingTeam.taskId);
    if (task) {
      task.status = 'approved';
      task.updatedAt = new Date().toISOString();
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

    const task = this.tasks.get(pendingTeam.taskId);
    if (task) {
      task.status = 'failed';
      task.updatedAt = new Date().toISOString();
    }

    this.pendingTeams.delete(teamId);
    if (this.currentTaskId === pendingTeam.taskId) {
      this.currentTaskId = null;
    }

    Logger.info('Team proposal rejected', { teamId });
  }

  /**
   * List all backends
   */
  public listBackends() {
    const projectRoot = path.join(__dirname, '..', '..', '..');
    const backendsConfigPath = path.join(
      projectRoot,
      'config',
      'backends.yaml'
    );
    const config = loadBackendsConfig(backendsConfigPath);
    return Object.entries(config.backends).map(([id, backend]) => ({
      id,
      ...backend,
    }));
  }

  /**
   * Get a backend by ID
   */
  public getBackend(id: string) {
    const projectRoot = path.join(__dirname, '..', '..', '..');
    const backendsConfigPath = path.join(
      projectRoot,
      'config',
      'backends.yaml'
    );
    const config = loadBackendsConfig(backendsConfigPath);
    const backend = config.backends[id];
    if (!backend) return undefined;
    return { id, ...backend };
  }

  /**
   * Add a new backend
   */
  public addBackend(id: string, backend: any) {
    const projectRoot = path.join(__dirname, '..', '..', '..');
    const backendsConfigPath = path.join(
      projectRoot,
      'config',
      'backends.yaml'
    );
    const config = loadBackendsConfig(backendsConfigPath);

    if (config.backends[id]) {
      throw new AIOfficeError(`Backend already exists: ${id}`);
    }

    // Validate with schema
    const validated = BackendSchema.parse(backend);
    config.backends[id] = validated;

    saveBackendsConfig(backendsConfigPath, config);
    return { id, ...config.backends[id] };
  }

  /**
   * Update a backend
   */
  public updateBackend(id: string, update: any) {
    const projectRoot = path.join(__dirname, '..', '..', '..');
    const backendsConfigPath = path.join(
      projectRoot,
      'config',
      'backends.yaml'
    );
    const config = loadBackendsConfig(backendsConfigPath);

    if (!config.backends[id]) {
      throw new AIOfficeError(`Backend not found: ${id}`);
    }

    config.backends[id] = { ...config.backends[id], ...update };
    // Validate with schema
    BackendSchema.parse(config.backends[id]);

    saveBackendsConfig(backendsConfigPath, config);
    return { id, ...config.backends[id] };
  }

  /**
   * List all tasks
   */
  public listTasks(): Task[] {
    return Array.from(this.tasks.values());
  }

  /**
   * Get a task by ID
   */
  public getTask(id: TaskId): Task | undefined {
    return this.tasks.get(id);
  }

  /**
   * Update a task
   */
  public updateTask(id: TaskId, update: Partial<Task>): Task {
    const task = this.tasks.get(id);
    if (!task) {
      throw new AIOfficeError(`Task not found: ${id}`);
    }

    Object.assign(task, update);
    task.updatedAt = new Date().toISOString();
    return task;
  }

  /**
   * Pause a task
   */
  public pauseTask(id: TaskId): Task {
    const task = this.tasks.get(id);
    if (!task) {
      throw new AIOfficeError(`Task not found: ${id}`);
    }
    task.status = 'paused';
    task.updatedAt = new Date().toISOString();
    return task;
  }

  /**
   * Delete a task
   */
  public deleteTask(id: TaskId): void {
    const task = this.tasks.get(id);
    if (!task) {
      throw new AIOfficeError(`Task not found: ${id}`);
    }
    task.status = 'deleted';
    this.tasks.delete(id);
    // Also clean up pending analyses/teams if they exist
    this.pendingAnalyses.delete(id);
    if (task.teamId) {
      this.pendingTeams.delete(task.teamId);
    }
  }

  /**
   * Get the team for a task
   */
  public getTaskTeam(taskId: TaskId) {
    const task = this.tasks.get(taskId);
    if (!task || !task.teamId) {
      return undefined;
    }
    return this.pendingTeams.get(task.teamId);
  }

  /**
   * Update the team for a task
   */
  public updateTaskTeam(taskId: TaskId, update: any) {
    const team = this.getTaskTeam(taskId);
    if (!team) {
      throw new AIOfficeError(`Team for task ${taskId} not found`);
    }
    Object.assign(team, update);
    return team;
  }

  /**
   * List incoming questions
   */
  public async listIncomingQuestions(): Promise<Question[]> {
    const questions: Question[] = [];

    // 1. Worker questions
    for (const [workerId, worker] of this.activeWorkers.entries()) {
      if (await worker.isAwaitingInput()) {
        const questionText = await worker.getLastQuestion();
        const config = worker.getConfig();
        const question: Question = {
          id: `q-worker-${workerId}`,
          senderId: workerId,
          senderName: config.name,
          text: questionText || 'Awaiting input...',
          createdAt: new Date().toISOString(),
        };

        if (config.current_task) {
          question.taskId = config.current_task;
        }

        questions.push(question);
      }
    }

    // 2. CEO ambiguities
    for (const [taskId, analysis] of this.pendingAnalyses.entries()) {
      if (analysis.ambiguities && analysis.ambiguities.length > 0) {
        questions.push({
          id: `q-ceo-${taskId}`,
          senderId: 'ceo',
          senderName: 'CEO',
          text: `Ambiguities in task ${taskId}: ${analysis.ambiguities.join(', ')}`,
          taskId,
          createdAt: new Date().toISOString(),
        });
      }
    }

    // 3. Team proposals awaiting approval
    for (const [teamId, teamInfo] of this.pendingTeams.entries()) {
      if (teamInfo.status === 'awaiting_approval') {
        questions.push({
          id: `q-approval-${teamId}`,
          senderId: 'ceo',
          senderName: 'CEO',
          text: `Team proposal ${teamId} for task ${teamInfo.taskId} requires approval`,
          taskId: teamInfo.taskId,
          createdAt: new Date().toISOString(),
        });
      }
    }

    return questions;
  }
}
