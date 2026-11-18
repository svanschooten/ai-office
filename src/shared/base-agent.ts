import { AgentMessage } from './types';
import { MessageQueue, MessageQueuePersistence } from './message-queue';
import { Logger } from './logger';
import { Agent } from '@mastra/core/agent';
import * as path from 'path';
import { resolveModelConfig } from './agent-utils';

/**
 * Base abstract class for agents that use a message queue
 */
export abstract class BaseAgent {
  protected messageQueue: MessageQueue;
  protected isGenerating: boolean = false;
  protected mastraAgent: Agent | null = null;
  protected backendType: string | null = null;

  constructor(persistence?: MessageQueuePersistence) {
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

      await this.handleMessage(message);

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
    const projectRoot = path.join(__dirname, '..', '..');
    const { modelConfig, type } = resolveModelConfig(
      options.model.backend,
      options.model.id,
      projectRoot
    );

    this.backendType = type;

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
