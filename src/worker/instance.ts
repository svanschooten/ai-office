import { z } from 'zod';
import { WorkerSchema, PositionSchema } from '../data/config/schemas';
import { WorkerDatabase } from '../data/database/connection';
import { EventBus } from '../shared/event-bus';
import { WorkerStatus } from '../shared/types';

type WorkerConfig = z.infer<typeof WorkerSchema>;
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
    // Initialize database schema
    await this.db.initializeSchema();

    // Subscribe to relevant events
    this.eventBus.subscribe(`worker:${this.config.id}:task`, this.handleTask.bind(this));
    this.eventBus.subscribe(`worker:${this.config.id}:terminate`, this.terminate.bind(this));
    
    // Log spawn event
    await this.eventBus.publish({
      type: 'worker:spawned',
      sender: this.config.id,
      payload: {
        workerId: this.config.id,
        name: this.config.name,
        position: this.config.position
      }
    });

    console.log(`Worker ${this.config.name} (${this.config.id}) initialized as ${this.config.position}`);
  }

  /**
   * Handle an assigned task
   */
  private async handleTask(event: any): Promise<void> {
    console.log(`Worker ${this.config.id} received task:`, event.payload);
    // Task handling logic will be implemented in Phase 5
  }

  /**
   * Terminate the worker
   */
  async terminate(): Promise<void> {
    this.config.status = 'terminated';
    await this.db.close();
    
    await this.eventBus.publish({
      type: 'worker:terminated',
      sender: this.config.id,
      payload: { workerId: this.config.id }
    });
    
    console.log(`Worker ${this.config.id} terminated`);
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
}
