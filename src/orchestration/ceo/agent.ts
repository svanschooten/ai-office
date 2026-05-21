/**
 * CEO Agent for AI.Office
 * 
 * The central governing agent responsible for task analysis, team management,
 * and coordination of all office activities.
 */

import { AIOfficeError } from '../../shared/errors';
import { TaskId, TeamId } from '../../shared/types';
import { z } from 'zod';
import { CEOPositionSchema, GlobalConfigSchema } from '../../data/config/schemas';
import { WorkerSpawner } from '../../worker/spawner';
import { WorkerInstance } from '../../worker/instance';

// Type for CEO configuration
type CEOConfig = z.infer<typeof CEOPositionSchema>;
type GlobalConfig = z.infer<typeof GlobalConfigSchema>;

/**
 * CEO Agent class
 */
export class CEOAgent {
  private isActive: boolean = false;
  private currentTaskId: TaskId | null = null;
  private managedTeams: Set<TeamId> = new Set();
  private activeWorkers: Map<string, WorkerInstance> = new Map();
  private config: CEOConfig;
  private globalConfig: GlobalConfig;
  private spawner: WorkerSpawner;

  /**
   * Create a new CEO agent
   * @param config CEO configuration
   * @param globalConfig Global configuration
   */
  constructor(config: CEOConfig, globalConfig: GlobalConfig) {
    this.config = config;
    this.globalConfig = globalConfig;
    this.spawner = new WorkerSpawner(globalConfig);
  }

  /**
   * Start the CEO agent
   */
  async start(): Promise<void> {
    if (this.isActive) {
      throw new AIOfficeError('CEO agent is already running');
    }

    // Initialize the CEO agent
    this.isActive = true;
    console.log(`CEO agent started with ${this.config.backend}:${this.config.model}`);
    console.log(`Data directory: ${this.globalConfig.data_directory}`);
    
    // In a real implementation, this would initialize the Mastra agent
    // and set up the core system prompt
  }

  /**
   * Stop the CEO agent
   */
  async stop(): Promise<void> {
    if (!this.isActive) {
      throw new AIOfficeError('CEO agent is not running');
    }

    // Terminate all active workers
    for (const worker of this.activeWorkers.values()) {
      await worker.terminate();
    }
    this.activeWorkers.clear();

    // Clean up resources
    this.isActive = false;
    this.currentTaskId = null;
    this.managedTeams.clear();
    
    console.log('CEO agent stopped');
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

    // In a real implementation, this would:
    // 1. Analyze the task requirements
    // 2. Identify required skills
    // 3. Propose a team composition
    // 4. Wait for user approval
    // 5. Create the team
    // 6. Coordinate plan creation
    // 7. Wait for plan approval
    // 8. Execute the plan

    // For now, we'll just generate a mock task ID
    const taskId = `task-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    this.currentTaskId = taskId;
    
    console.log(`Task submitted: ${description}`);
    console.log(`Task ID: ${taskId}`);
    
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
      managedTeamsCount: this.managedTeams.size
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

    // In a real implementation, this would:
    // 1. Verify the team exists and is pending approval
    // 2. Mark the team as approved
    // 3. Begin team assembly
    // 4. Notify stakeholders

    this.managedTeams.add(teamId);
    console.log(`Team ${teamId} approved`);
  }

  /**
   * Reject a team proposal
   * @param teamId Team ID to reject
   */
  async rejectTeam(teamId: TeamId): Promise<void> {
    if (!this.isActive) {
      throw new AIOfficeError('CEO agent is not running');
    }

    // In a real implementation, this would:
    // 1. Verify the team exists and is pending approval
    // 2. Mark the team as rejected
    // 3. Clean up any provisional resources
    // 4. Notify stakeholders

    console.log(`Team ${teamId} rejected`);
  }
}
