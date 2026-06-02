import { z } from 'zod';
import { WorkerSchema, PositionSchema } from '../data/config/schemas';
import { WorkerDatabase } from '../data/database/connection';
import { EventBus, OfficeEvent } from '../shared/event-bus';
import { Agent } from '@mastra/core/agent';
import { createTool } from '@mastra/core/tools';
import { loadBackendsConfig } from '../data/config/loader';
import { getConfigDir } from '../shared/paths';
import {
  createReadFileTool,
  createWriteFileTool,
  createListFilesTool,
  createProjectDocTool,
} from './tools/fileTools';
import {
  WorkerStatus,
  AgentMessage,
  AgentMessageType,
  MessagePriority,
} from '../shared/types';
import * as path from 'path';
import { BaseAgent } from '../shared/base-agent';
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
export class WorkerInstance extends BaseAgent {
  private config: WorkerConfig;
  private position: PositionConfig;
  private db: WorkerDatabase;
  private eventBus: EventBus;
  private mastraAgent: Agent | null = null;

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
    super({
      enqueueMessage: msg => db.enqueueMessage(msg),
      dequeueMessage: id => db.dequeueMessage(id),
      getMessages: () => db.getMessages(),
    });
    this.config = config;
    this.position = position;
    this.db = db;
    this.eventBus = eventBus;
  }

  /**
   * Initialize the worker instance
   */
  override async initialize(): Promise<void> {
    /**
     * Initialize database schema
     */
    await this.db.initializeSchema();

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
      Logger.error(
        `Backend configuration not found for worker: ${this.config.backend}`
      );
    } else {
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
      const projectMdPath = path.join(
        this.config.root_directory,
        '.ai-office',
        'project.md'
      );

      this.mastraAgent = new Agent({
        id: this.config.id,
        name: this.config.name,
        instructions: this.position.system_prompt,
        model: modelConfig,
        tools: {
          read_file: createReadFileTool(this.config.root_directory),
          write_file: createWriteFileTool(this.config.root_directory),
          list_files: createListFilesTool(this.config.root_directory),
          manage_project_doc: createProjectDocTool(projectMdPath),
          ask_worker: this.createAskWorkerTool(),
          user_question: this.createUserQuestionTool(),
        },
      });
    }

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
    this.eventBus.subscribe(
      `worker:${this.config.id}:message`,
      this.handlePeerMessageEvent.bind(this)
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

  protected shouldProcess(): boolean {
    return this.config.status !== 'terminated';
  }

  protected getAgentIdentifier(): string {
    return `Worker ${this.config.name}`;
  }

  protected async handleMessage(message: AgentMessage): Promise<void> {
    if (!this.mastraAgent) {
      Logger.error(
        `Worker ${this.config.name} cannot handle message: Mastra agent not initialized`
      );
      return;
    }

    if (message.type === AgentMessageType.EXECUTE_TASK) {
      await this.handleExecuteTask(message);
    } else if (message.type === AgentMessageType.PEER_MESSAGE) {
      await this.handlePeerMessage(message);
    } else {
      Logger.warn(
        `Worker ${this.config.name} received unknown message type: ${message.type}`
      );
    }
  }

  /**
   * Handle message event from event bus by enqueuing it
   */
  private async handlePeerMessageEvent(event: OfficeEvent<any>): Promise<void> {
    await this.enqueueMessage({
      id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
      type: AgentMessageType.PEER_MESSAGE,
      sender: event.sender,
      payload: event.payload,
      priority: MessagePriority.NORMAL,
      createdAt: new Date().toISOString(),
    });
  }

  /**
   * Actual task execution using Mastra Agent
   */
  private async handleExecuteTask(message: AgentMessage): Promise<void> {
    const taskDescription =
      message.payload.task ||
      message.payload.description ||
      String(message.payload);

    Logger.info(`Worker ${this.config.name} is executing task`, {
      taskId: message.id,
      description: taskDescription,
    });

    try {
      // Update state to active
      await this.db.updateState(this.config.id, {
        status: 'active',
      });

      const response = await this.mastraAgent!.generate(taskDescription);

      // Save to conversation history
      await this.db.addConversationMessage('user', taskDescription);
      await this.db.addConversationMessage('assistant', response.text);

      Logger.info(`Worker ${this.config.name} completed task`, {
        taskId: message.id,
      });

      // Update state to idle
      await this.db.updateState(this.config.id, {
        status: 'idle',
      });

      await this.eventBus.publish({
        type: 'worker:task:completed',
        sender: this.config.id,
        payload: {
          taskId: message.id,
          response: response.text,
          projectId: this.config.current_project,
        },
      });
    } catch (error) {
      Logger.error(`Worker ${this.config.name} failed to execute task`, {
        taskId: message.id,
        error: error instanceof Error ? error.message : String(error),
      });

      await this.db.updateState(this.config.id, {
        status: 'idle',
      });
    }
  }

  /**
   * Handle message from another worker
   */
  private async handlePeerMessage(message: AgentMessage): Promise<void> {
    const { text, requestId } = message.payload;

    Logger.info(
      `Worker ${this.config.name} received message from ${message.sender}`,
      {
        requestId,
        text,
      }
    );

    try {
      const prompt = `Message from ${message.sender}: ${text}\n\nPlease provide a response to this message.`;
      const response = await this.mastraAgent!.generate(prompt);

      // Save to conversation history
      await this.db.addConversationMessage(
        'user',
        `Message from ${message.sender}: ${text}`
      );
      await this.db.addConversationMessage('assistant', response.text);

      if (requestId) {
        await this.eventBus.publish({
          type: `worker:${message.sender}:response`,
          sender: this.config.id,
          payload: {
            requestId,
            response: response.text,
          },
        });
      }
    } catch (error) {
      Logger.error(
        `Worker ${this.config.name} failed to respond to peer message`,
        {
          sender: message.sender,
          error: error instanceof Error ? error.message : String(error),
        }
      );
    }
  }

  /**
   * Create ask_worker tool
   */
  private createAskWorkerTool() {
    return createTool({
      id: 'ask_worker',
      description: 'Ask another worker a question or give them a task',
      inputSchema: z.object({
        workerId: z.string().describe('ID of the worker to ask'),
        message: z.string().describe('Message or question for the worker'),
      }),
      outputSchema: z.object({
        response: z.string(),
      }),
      execute: async ({ workerId, message: text }) => {
        const requestId = `req-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`;

        Logger.info(`Worker ${this.config.name} is asking ${workerId}`, {
          requestId,
          text,
        });

        // Subscribe to response
        const responsePromise = new Promise<string>((resolve, reject) => {
          const timeout = setTimeout(() => {
            this.eventBus.unsubscribe(
              `worker:${this.config.id}:response`,
              handler
            );
            reject(new Error(`Timeout waiting for response from ${workerId}`));
          }, 30000);

          const handler = (event: OfficeEvent<any>) => {
            if (event.payload.requestId === requestId) {
              clearTimeout(timeout);
              this.eventBus.unsubscribe(
                `worker:${this.config.id}:response`,
                handler
              );
              resolve(event.payload.response);
            }
          };

          this.eventBus.subscribe(`worker:${this.config.id}:response`, handler);
        });

        await this.eventBus.publish({
          type: `worker:${workerId}:message`,
          sender: this.config.id,
          payload: {
            text,
            requestId,
          },
        });

        const response = await responsePromise;
        return { response };
      },
    });
  }

  /**
   * Create user_question tool
   */
  private createUserQuestionTool() {
    return createTool({
      id: 'user_question',
      description:
        'Ask the user a question when you need clarification or approval',
      inputSchema: z.object({
        question: z.string().describe('The question for the user'),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        message: z.string(),
      }),
      execute: async ({ question }) => {
        Logger.info(`Worker ${this.config.name} is asking user a question`, {
          question,
        });

        await this.eventBus.publish({
          type: 'worker:question',
          sender: this.config.id,
          payload: {
            workerId: this.config.id,
            workerName: this.config.name,
            text: question,
            projectId: this.config.current_project,
          },
        });

        return {
          success: true,
          message:
            'Question sent to user. You will receive an answer in your message queue.',
        };
      },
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

    await this.enqueueMessage({
      id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
      type: AgentMessageType.EXECUTE_TASK,
      sender: event.sender ?? 'ceo',
      payload: event.payload,
      priority: event.payload?.priority ?? MessagePriority.NORMAL,
      createdAt: new Date().toISOString(),
    });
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
