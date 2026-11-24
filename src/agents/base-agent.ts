import { AgentMessage } from '../core/types';
import {
  MessageQueue,
  MessageQueuePersistence,
} from '../runtime/message-queue';
import { Logger } from '../core/logger';
import { Agent } from '@mastra/core/agent';
import type { ModelResolver } from '../runtime/backends/backend-service';
import { emitSafely } from '../runtime/event-bus';
import { EventSink, NO_EVENTS } from '../core/events';

/** Who an agent's events are attributed to. */
export interface EventScope {
  actor: string;
  workerId?: string | undefined;
  projectId?: string | undefined;
}

/**
 * Base abstract class for agents that use a message queue
 */
export abstract class BaseAgent {
  protected messageQueue: MessageQueue;
  protected isGenerating: boolean = false;
  protected mastraAgent: Agent | null = null;
  protected backendType: string | null = null;
  private model: { backend: string; id: string } | null = null;

  constructor(
    persistence: MessageQueuePersistence | undefined,
    protected readonly models: ModelResolver,
    protected readonly events: EventSink = NO_EVENTS
  ) {
    this.messageQueue = new MessageQueue(persistence);
  }

  /**
   * Initialize the agent and its message queue
   */
  async initialize(): Promise<void> {
    await this.messageQueue.initialize();
  }

  /**
   * Start processing the queue
   */
  protected abstract shouldProcess(): boolean;

  /**
   * Process a single message
   */
  protected abstract handleMessage(message: AgentMessage): Promise<void>;

  /**
   * Get the name or ID of the agent for logging
   */
  protected abstract getAgentIdentifier(): string;

  /** Who this agent's events are attributed to. */
  protected abstract eventScope(): EventScope;

  /** Record an event without failing the work if recording fails. */
  protected record(event: Parameters<EventSink['emit']>[0]): void {
    emitSafely(this.events, event);
  }

  /**
   * Run one model call and record it as an `llm.call` event.
   */
  protected async callModel<T>(call: () => Promise<T>): Promise<T> {
    const started = Date.now();
    const model = this.model ?? { backend: 'unknown', id: 'unknown' };
    const scope = this.eventScope();
    try {
      const result = await call();
      this.record({
        type: 'llm.call',
        ...scope,
        data: {
          backend: model.backend,
          model: model.id,
          durationMs: Date.now() - started,
          ok: true,
        },
      });
      return result;
    } catch (error) {
      this.record({
        type: 'llm.call',
        ...scope,
        data: {
          backend: model.backend,
          model: model.id,
          durationMs: Date.now() - started,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        },
      });
      throw error;
    }
  }

  /**
   * Background process to handle message queue
   */
  protected async processQueue(): Promise<void> {
    if (
      this.isGenerating ||
      this.messageQueue.isEmpty() ||
      !this.shouldProcess()
    ) {
      return;
    }

    this.isGenerating = true;

    try {
      const message = await this.messageQueue.peek();
      if (!message) return;

      Logger.debug(`${this.getAgentIdentifier()} processing message`, {
        type: message.type,
        id: message.id,
      });

      const scope = this.eventScope();
      const turn = { messageId: message.id, messageType: String(message.type) };
      const started = Date.now();
      this.record({ type: 'turn.started', ...scope, data: turn });
      try {
        await this.handleMessage(message);
      } catch (error) {
        this.record({
          type: 'turn.finished',
          ...scope,
          data: {
            ...turn,
            ok: false,
            durationMs: Date.now() - started,
            error: error instanceof Error ? error.message : String(error),
          },
        });
        throw error;
      }
      this.record({
        type: 'turn.finished',
        ...scope,
        data: { ...turn, ok: true, durationMs: Date.now() - started },
      });

      // The agent may have been terminated (and its storage closed) mid-message
      if (!this.shouldProcess()) return;

      // Remove from queue after successful processing
      await this.messageQueue.dequeue();
    } catch (error) {
      Logger.error(`Error processing message in ${this.getAgentIdentifier()}`, {
        error: error instanceof Error ? error.message : String(error),
      });
      // Dequeue to avoid infinite loops on bad messages
      if (this.shouldProcess()) {
        await this.messageQueue.dequeue();
      }
    } finally {
      this.isGenerating = false;
      // Continue processing if there are more messages
      if (this.shouldProcess() && !this.messageQueue.isEmpty()) {
        setTimeout(() => this.kickQueue(), 100);
      }
    }
  }

  /**
   * Wait for the message queue to be processed
   */
  public async waitForQueue(): Promise<void> {
    // Wait for at least one tick to let the queue start processing if it just got something
    await new Promise(resolve => setTimeout(resolve, 0));
    while (this.isGenerating || !this.messageQueue.isEmpty()) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }

  /**
   * Get all messages in the queue
   */
  public getMessageQueue(): AgentMessage[] {
    return this.messageQueue.getAll();
  }

  /**
   * Initialize the Mastra agent
   * @param options Mastra agent configuration options
   */
  protected setupMastraAgent(options: {
    id: string;
    name: string;
    instructions: string;
    model: {
      backend: string;
      id: string;
    };
    tools?: any;
  }): void {
    const { modelConfig, type } = this.models(
      options.model.backend,
      options.model.id
    );

    this.backendType = type;
    this.model = { ...options.model };

    this.mastraAgent = new Agent({
      id: options.id,
      name: options.name,
      instructions: options.instructions,
      model: modelConfig,
      tools: options.tools,
    });
  }

  /**
   * Enqueue a message
   */
  public async enqueueMessage(message: AgentMessage): Promise<void> {
    await this.messageQueue.enqueue(message);
    this.kickQueue();
  }

  /**
   * Start queue processing without awaiting it. Failures are logged, never thrown.
   */
  protected kickQueue(): void {
    this.processQueue().catch(error => {
      Logger.error(`Queue processing failed in ${this.getAgentIdentifier()}`, {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }
}
