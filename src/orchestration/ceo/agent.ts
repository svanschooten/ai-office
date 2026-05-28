/**
 * CEO Agent for AI.Office
 *
 * The central governing agent responsible for task analysis, team management,
 * and coordination of all office activities.
 */

import { AIOfficeError } from '../../shared/errors';
import { TaskId, TeamId } from '../../shared/types';
import { z } from 'zod';
import * as path from 'path';
import {
  CEOPositionSchema,
  GlobalConfigSchema,
} from '../../data/config/schemas';
import { loadGlobalConfig, ensureCEOConfig } from '../../data/config/loader';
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
 *
 * Implemented as a singleton to ensure only one CEO governs the office.
 */
export class CEOAgent {
  private static instance: CEOAgent | null = null;
  private isActive: boolean = false;
  private currentTaskId: TaskId | null = null;
  private managedTeams: Set<TeamId> = new Set();
  private activeWorkers: Map<string, WorkerInstance> = new Map();
  private config: CEOConfig;
  private globalConfig: GlobalConfig;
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
     * Initialize the CEO agent
     */
    this.isActive = true;
    Logger.info('CEO agent started', {
      backend: this.config.backend,
      model: this.config.model,
    });
    Logger.debug('CEO initialization details', {
      dataDirectory: this.globalConfig.data_directory,
    });

    // TODO: Initialize the Mastra agent and set up the core system prompt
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
    if (!this.isActive) {
      throw new AIOfficeError('CEO agent is not running');
    }

    /*
     * Implementation plan:
     * 1. Analyze the task requirements
     * 2. Identify required skills
     * 3. Propose a team composition
     * 4. Wait for user approval
     * 5. Create the team
     * 6. Coordinate plan creation
     * 7. Wait for plan approval
     * 8. Execute the plan
     */

    // TODO: Implement full task analysis and execution pipeline

    /**
     * Generate a mock task ID for now
     */
    const taskId = `task-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    this.currentTaskId = taskId;

    Logger.info('Task submitted', { taskId, description });

    return taskId;
  }

  /**
   * Get the current status of the CEO
   * @returns CEO status information
   */
  getStatus(): {
    isActive: boolean;
    currentTaskId: TaskId | null;
    managedTeamsCount: number;
  } {
    return {
      isActive: this.isActive,
      currentTaskId: this.currentTaskId,
      managedTeamsCount: this.managedTeams.size,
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

    /*
     * Implementation plan:
     * 1. Verify the team exists and is pending approval
     * 2. Mark the team as approved
     * 3. Begin team assembly
     * 4. Notify stakeholders
     */

    // TODO: Implement team approval logic

    this.managedTeams.add(teamId);
    Logger.info('Team approved', { teamId });
  }

  /**
   * Reject a team proposal
   * @param teamId Team ID to reject
   */
  async rejectTeam(teamId: TeamId): Promise<void> {
    if (!this.isActive) {
      throw new AIOfficeError('CEO agent is not running');
    }

    /*
     * Implementation plan:
     * 1. Verify the team exists and is pending approval
     * 2. Mark the team as rejected
     * 3. Clean up any provisional resources
     * 4. Notify stakeholders
     */

    // TODO: Implement team rejection logic

    Logger.info('Team rejected', { teamId });
  }
}
