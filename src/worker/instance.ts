import { z } from 'zod';
import { WorkerSchema, PositionSchema } from '../data/config/schemas';
import { WorkerDatabase } from '../data/database/connection';
import {EventBus, OfficeEvent} from '../shared/event-bus';
import { WorkerStatus, AgentMessage, MessagePriority } from '../shared/types';
import { MessageQueue } from '../shared/message-queue';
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
  private messageQueue: MessageQueue;
  private isGenerating: boolean = false;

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
    this.messageQueue = new MessageQueue({
      enqueueMessage: msg => this.db.enqueueMessage(msg),
      dequeueMessage: id => this.db.dequeueMessage(id),
      getMessages: () => this.db.getMessages(),
    });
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

    /**
     * Initialize message queue and start processing
     */
    await this.messageQueue.initialize();
    this.processQueue();

    Logger.info(`Worker initialized`, {
      name: this.config.name,
      id: this.config.id,
      position: this.config.position,
    });
  }

  /**
   * Handle an assigned project
   */
  private async handleProject(event: OfficeEvent<any>): Promise<void> {
    Logger.info(`Worker received project, enqueuing`, {
      workerId: this.config.id,
      project: event.payload,
    });

    await this.messageQueue.enqueue({
      id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
      type: 'EXECUTE_TASK',
      sender: event.sender ?? 'ceo',
      payload: event.payload,
      priority: event.payload?.priority ?? MessagePriority.NORMAL,
      createdAt: new Date().toISOString(),
    });

    this.processQueue();
  }

  /**
   * Wait for the message queue to be processed
   */
  public async waitForQueue(): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, 0));
    while (this.isGenerating || !this.messageQueue.isEmpty()) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }

  /**
   * Background process to handle message queue
   */
  private async processQueue(): Promise<void> {
    if (this.isGenerating || this.messageQueue.isEmpty() || this.config.status === 'terminated') {
      return;
    }

    this.isGenerating = true;

    try {
      const message = await this.messageQueue.peek();
      if (!message) return;

      Logger.debug(`Worker ${this.config.name} processing message`, { type: message.type, id: message.id });

      // TODO: Implement actual LLM task execution here
      // For now, we just simulate processing
      Logger.info(`Worker ${this.config.name} is executing task: ${message.type}`);
      await new Promise(resolve => setTimeout(resolve, 1000));

      // Remove from queue after successful processing
      await this.messageQueue.dequeue();
    } catch (error) {
      Logger.error(`Error processing worker message`, {
        workerId: this.config.id,
        error: error instanceof Error ? error.message : String(error),
      });
      await this.messageQueue.dequeue();
    } finally {
      this.isGenerating = false;
      if (!this.messageQueue.isEmpty()) {
        setTimeout(() => this.processQueue(), 100);
      }
    }
  }

  /**
   * Get the worker's message queue for status overview
   */
  public getMessageQueue(): AgentMessage[] {
    return this.messageQueue.getAll();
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
    return state?.awaitingInput ?? false;
  }

  /**
   * Get the last question from worker
   */
  async getLastQuestion(): Promise<string | null> {
    const state = await this.db.getState(this.config.id);
    return state?.lastQuestion ?? null;
  }
}
