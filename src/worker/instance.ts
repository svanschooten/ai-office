import { z } from 'zod';
import { WorkerSchema, PositionSchema } from '../data/config/schemas';
import { WorkerDatabase } from '../data/database/connection';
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
import {
  MessageBus,
  Address,
  Message,
  InboxMessage,
} from '../shared/message-bus';
import * as path from 'path';
import { BaseAgent } from '../shared/base-agent';
import { Logger } from '../shared/logger';
import { renderTemplate } from '../shared/template-renderer';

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
 * position configuration, and connection to the message bus.
 */
export class WorkerInstance extends BaseAgent {
  private config: WorkerConfig;
  private position: PositionConfig;
  private db: WorkerDatabase;
  private messageBus: MessageBus;
  private pendingRequests: Map<string, (response: string) => void> = new Map();
  private mastraAgent: Agent | null = null;
  private messageHandler = this.handleIncomingMessage.bind(this);

  /**
   * Create a new worker instance
   * @param config Worker configuration
   * @param position Position configuration
   * @param db Worker database connection
   * @param messageBus System message bus
   */
  constructor(
    config: WorkerConfig,
    position: PositionConfig,
    db: WorkerDatabase,
    messageBus: MessageBus
  ) {
    super({
      enqueueMessage: msg => db.enqueueMessage(msg),
      dequeueMessage: id => db.dequeueMessage(id),
      getMessages: () => db.getMessages(),
    });
    this.config = config;
    this.position = position;
    this.db = db;
    this.messageBus = messageBus;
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
     * Register with message bus
     */
    this.messageBus.register(
      `worker:${this.config.id}` as Address,
      this.messageHandler
    );

    this.messageBus.register(
      `position:${this.position.id}` as Address,
      this.messageHandler
    );

    if (this.config.team) {
      this.messageBus.register(
        `team:${this.config.team}` as Address,
        this.messageHandler
      );
    }

    if (this.config.current_project) {
      this.messageBus.register(
        `project:${this.config.current_project}` as Address,
        this.messageHandler
      );
    }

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
        instructions: renderTemplate(this.position.system_prompt, {
          ...this.config.variables,
          name: this.config.name,
          id: this.config.id,
          team: this.config.team,
          project: this.config.current_project,
        }),
        model: modelConfig,
        tools: {
          read_file: createReadFileTool(this.config.root_directory),
          write_file: createWriteFileTool(this.config.root_directory),
          list_files: createListFilesTool(this.config.root_directory),
          manage_project_doc: createProjectDocTool(projectMdPath),
          ask_worker: this.createAskWorkerTool(),
          respond: this.createRespondTool(),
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
     * Start processing
     */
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
   * Actual task execution using Mastra Agent
   */
  private async handleExecuteTask(message: AgentMessage): Promise<void> {
    const isFromMessageBus = !!message.payload.id && !!message.payload.intent;
    const taskDescription = isFromMessageBus
      ? (message.payload as Message).markdown
      : message.payload.task ||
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

      if (isFromMessageBus) {
        await this.db.updateInboxMessageStatus(message.id, 'processing');
      }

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

      if (isFromMessageBus) {
        const busMsg = message.payload as Message;
        await this.db.updateInboxMessageStatus(message.id, 'completed');

        // Send response back via Message Bus if it was a request
        if (busMsg.intent === 'request') {
          await this.messageBus.publish({
            id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
            from: `worker:${this.config.id}` as Address,
            to: busMsg.from,
            intent: 'response',
            subject: `Re: ${busMsg.subject}`,
            markdown: response.text,
            replyTo: busMsg.id,
            createdAt: new Date().toISOString(),
          });
        }
      }

      await this.db.updateState(this.config.id, {
        status: 'idle',
      });
    } catch (error) {
      Logger.error(`Worker ${this.config.name} failed to execute task`, {
        taskId: message.id,
        error: error instanceof Error ? error.message : String(error),
      });

      if (isFromMessageBus) {
        await this.db.updateInboxMessageStatus(message.id, 'cancelled');
      }

      await this.db.updateState(this.config.id, {
        status: 'idle',
      });
    }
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

    await this.db.addToInbox(inboxMessage);

    /**
     * Handle immediate actions based on subject or intent
     */
    if (message.subject === 'terminate') {
      await this.terminate();
      return;
    }

    /**
     * Handle responses to pending requests
     */
    if (message.intent === 'response' && message.replyTo) {
      const pendingRequest = this.pendingRequests.get(message.replyTo);
      if (pendingRequest) {
        pendingRequest(message.markdown);
        this.pendingRequests.delete(message.replyTo);

        await this.db.updateInboxMessageStatus(message.id, 'completed');
        return;
      }
    }

    /**
     * Handle Direct Messages (peer-to-peer) immediately to avoid deadlocks
     * during collaborative phases like planning.
     */
    if (message.intent === 'request' && message.subject === 'Direct Message') {
      await this.handlePeerMessage({
        id: message.id,
        type: AgentMessageType.PEER_MESSAGE,
        sender: message.from,
        payload: {
          text: message.markdown,
          requestId: message.id,
        },
        priority: message.priority || MessagePriority.NORMAL,
        createdAt: message.createdAt,
      });
      await this.db.updateInboxMessageStatus(message.id, 'completed');
      return;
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
        await this.messageBus.publish({
          id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
          from: `worker:${this.config.id}` as Address,
          to: message.sender as Address,
          intent: 'response',
          subject: 'Re: Direct Message',
          markdown: response.text,
          replyTo: requestId,
          createdAt: new Date().toISOString(),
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
        const requestId = `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`;

        Logger.info(`Worker ${this.config.name} is asking ${workerId}`, {
          requestId,
          text,
        });

        // Subscribe to response using pendingRequests map
        const responsePromise = new Promise<string>((resolve, reject) => {
          const timeout = setTimeout(() => {
            this.pendingRequests.delete(requestId);
            reject(new Error(`Timeout waiting for response from ${workerId}`));
          }, 30000);

          this.pendingRequests.set(requestId, response => {
            clearTimeout(timeout);
            resolve(response);
          });
        });

        const toAddress = workerId.startsWith('worker-')
          ? (`worker:${workerId}` as Address)
          : (`position:${workerId}` as Address);

        await this.messageBus.publish({
          id: requestId,
          from: `worker:${this.config.id}` as Address,
          to: toAddress,
          intent: 'request',
          subject: 'Direct Message',
          markdown: text,
          createdAt: new Date().toISOString(),
        });

        const response = await responsePromise;
        return { response };
      },
    });
  }

  /**
   * Create respond tool
   */
  private createRespondTool() {
    return createTool({
      id: 'respond',
      description: 'Respond to a message in your inbox',
      inputSchema: z.object({
        messageId: z
          .string()
          .describe('ID of the message you are responding to'),
        response: z.string().describe('Your response message'),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        message: z.string(),
      }),
      execute: async ({ messageId, response }) => {
        const inbox = await this.db.getInbox();
        const originalMessage = inbox.find(m => m.id === messageId);

        if (!originalMessage) {
          throw new Error(`Message ${messageId} not found in inbox`);
        }

        Logger.info(`Worker ${this.config.name} is responding to ${messageId}`);

        await this.messageBus.publish({
          id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
          from: `worker:${this.config.id}` as Address,
          to: originalMessage.from,
          intent: 'response',
          subject: `Re: ${originalMessage.subject}`,
          markdown: response,
          replyTo: messageId,
          createdAt: new Date().toISOString(),
        });

        await this.db.updateInboxMessageStatus(messageId, 'completed');

        return {
          success: true,
          message: 'Response sent successfully',
        };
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

        await this.messageBus.publish({
          id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
          from: `worker:${this.config.id}` as Address,
          to: 'ceo',
          intent: 'request',
          subject: 'Question',
          markdown: question,
          metadata: {
            projectId: this.config.current_project,
            workerName: this.config.name,
          },
          createdAt: new Date().toISOString(),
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
   * Terminate the worker
   */
  async terminate(): Promise<void> {
    this.config.status = 'terminated';

    /**
     * Unregister from message bus
     */
    this.messageBus.unregister(
      `worker:${this.config.id}` as Address,
      this.messageHandler
    );

    this.messageBus.unregister(
      `position:${this.position.id}` as Address,
      this.messageHandler
    );

    if (this.config.team) {
      this.messageBus.unregister(
        `team:${this.config.team}` as Address,
        this.messageHandler
      );
    }

    if (this.config.current_project) {
      this.messageBus.unregister(
        `project:${this.config.current_project}` as Address,
        this.messageHandler
      );
    }

    await this.db.close();

    /**
     * Notify about termination
     */
    await this.messageBus.publish({
      id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
      from: `worker:${this.config.id}` as Address,
      to: 'ceo',
      intent: 'notification',
      subject: 'Worker Terminated',
      markdown: `Worker ${this.config.name} (${this.config.id}) has terminated.`,
      createdAt: new Date().toISOString(),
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
