import { z } from 'zod';
import { WorkerSchema, PositionSchema } from '../data/config/schemas';
import { WorkerDatabase } from '../data/database/connection';
import { EventBus } from '../shared/event-bus';
import { WorkerStatus } from '../shared/types';

import { Logger } from '../shared/logger';

/**
 * Type for worker configuration
 */
type WorkerConfig = z.infer<typeof WorkerSchema>;

/**
 * Type for position configuration
 */
type PositionConfig = z.infer<typeof PositionSchema>;

/**
 * Worker Instance class
 *
 * Represents a spawned worker agent with its own database,
 * position configuration, and connection to the event bus.
 */
export class WorkerInstance {
  private config: WorkerConfig;
  private position: PositionConfig;
  private db: WorkerDatabase;
  private eventBus: EventBus;

  /**
   * Create a new worker instance
   * @param config Worker configuration
   * @param position Position configuration
   * @param db Worker database connection
   * @param eventBus System event bus
   */
  constructor(
    config: WorkerConfig,
    position: PositionConfig,
    db: WorkerDatabase,
    eventBus: EventBus
  ) {
    this.config = config;
    this.position = position;
    this.db = db;
    this.eventBus = eventBus;
  }

  /**
   * Initialize the worker instance
   */
  async initialize(): Promise<void> {
    /**
     * Initialize database schema
     */
    await this.db.initializeSchema();

    /**
     * Save initial state and config to DB
     */
    await this.db.updateState(
      this.config.id,
      {
        status: this.config.status,
        currentProject: this.config.current_project,
        awaitingInput: false,
      },
      this.config
    );

    /**
     * Subscribe to relevant events
     */
    this.eventBus.subscribe(
      `worker:${this.config.id}:project`,
      this.handleProject.bind(this)
    );
    this.eventBus.subscribe(
      `worker:${this.config.id}:terminate`,
      this.terminate.bind(this)
    );

    /**
     * Log spawn event
     */
    await this.eventBus.publish({
      type: 'worker:spawned',
      sender: this.config.id,
      payload: {
        workerId: this.config.id,
        name: this.config.name,
        position: this.config.position,
      },
    });

    Logger.info(`Worker initialized`, {
      name: this.config.name,
      id: this.config.id,
      position: this.config.position,
    });
  }

  /**
   * Handle an assigned project
   */
  private async handleProject(event: any): Promise<void> {
    Logger.info(`Worker received project`, {
      workerId: this.config.id,
      project: event.payload,
    });

    // TODO: Implement project handling logic (Phase 5)
  }

  /**
   * Terminate the worker
   */
  async terminate(): Promise<void> {
    this.config.status = 'terminated';
    await this.db.close();

    /**
     * Notify about termination
     */
    await this.eventBus.publish({
      type: 'worker:terminated',
      sender: this.config.id,
      payload: { workerId: this.config.id },
    });

    Logger.info(`Worker terminated`, { workerId: this.config.id });
  }

  /**
   * Get worker status
   */
  getStatus(): WorkerStatus {
    return this.config.status;
  }

  /**
   * Get worker configuration
   */
  getConfig(): WorkerConfig {
    return this.config;
  }

  /**
   * Get worker position configuration
   */
  getPosition(): PositionConfig {
    return this.position;
  }

  /**
   * Check if worker is awaiting input
   */
  async isAwaitingInput(): Promise<boolean> {
    const state = await this.db.getState(this.config.id);
    return state?.awaitingInput || false;
  }

  /**
   * Get the last question from worker
   */
  async getLastQuestion(): Promise<string | null> {
    const state = await this.db.getState(this.config.id);
    return state?.lastQuestion || null;
  }
}
