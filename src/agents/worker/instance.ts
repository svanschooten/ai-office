import { InvalidTransition, WorkerEvent } from '../../core/lifecycle';
import { z } from 'zod';
import { WorkerSchema, PositionSchema } from '../../config/schemas';
import { WorkerStore } from '../../store/worker-store';
import type { DocSearch } from '../../tools/builtin/wikiTools';
import { createTool } from '@mastra/core/tools';
import { policyFromWorkspace } from '../../core/fs-guard';
import { ToolId } from '../../core/tool-catalog';
import {
  EXECUTION_TOOL_IDS,
  ExecutionContext,
  buildTools,
  validatePositionTools,
} from '../../tools/registry';
import type { WebPolicy } from '../../tools/web-guard';
import type { ExecutionService } from '../../runtime/execution/service';
import {
  WorkerStatus,
  AgentMessage,
  AgentMessageType,
  MessagePriority,
} from '../../core/types';
import {
  MessageBus,
  Address,
  Message,
  InboxMessage,
  MessageIntent,
} from '../../core/message-bus';
import { BaseAgent, EventScope } from '../base-agent';
import type { EventSink } from '../../core/events';
import type { ModelResolver } from '../../runtime/backends/backend-service';
import type { Embedder } from '../../runtime/embedding-service';
import { Logger } from '../../core/logger';
import { renderTemplate } from '../../core/template-renderer';

/**
 * Type for worker configuration
 */
type WorkerConfig = z.infer<typeof WorkerSchema>;

/**
 * Type for position configuration
 */
type PositionConfig = z.infer<typeof PositionSchema>;

/** What a worker needs from the office. */
export interface WorkerDeps {
  messageBus: MessageBus;
  models: ModelResolver;
  embeddings: Embedder;
  docs: DocSearch;
  /** Where events are recorded; defaults to nowhere. */
  events?: EventSink | undefined;
  /** Sandbox for execution tools; without it they are disabled. */
  execution?: ExecutionService | undefined;
  web?: WebPolicy | undefined;
}

/**
 * Worker Instance class
 *
 * Represents a spawned worker agent with its own database,
 * position configuration, and connection to the message bus.
 */
export class WorkerInstance extends BaseAgent {
  private config: WorkerConfig;
  private position: PositionConfig;
  private db: WorkerStore;
  private messageBus: MessageBus;
  private terminated = false;
  private pendingRequests: Map<string, (response: string) => void> = new Map();
  private messageHandler = this.handleIncomingMessage.bind(this);
  private teamMembers: Array<{ id: string; name: string; position: string }> =
    [];
  private askedQuestions: Set<string> = new Set();
  private execution: ExecutionService | undefined;
  private web: WebPolicy | undefined;
  private embeddings: Embedder;
  private docs: DocSearch;

  /**
   * Create a new worker instance
   * @param config Worker configuration
   * @param position Position configuration
   * @param db Worker database connection
   * @param deps Message bus, models, embeddings and sandbox
   */
  constructor(
    config: WorkerConfig,
    position: PositionConfig,
    db: WorkerStore,
    deps: WorkerDeps
  ) {
    super(
      {
        enqueueMessage: msg => db.enqueueMessage(msg),
        dequeueMessage: id => db.dequeueMessage(id),
        getMessages: () => db.getMessages(),
      },
      deps.models,
      deps.events
    );
    this.config = config;
    this.position = position;
    this.db = db;
    this.messageBus = deps.messageBus;
    this.execution = deps.execution;
    this.web = deps.web;
    this.embeddings = deps.embeddings;
    this.docs = deps.docs;
  }

  /**
   * Initialize the worker instance
   */
  override async initialize(): Promise<void> {
    // Fail fast, before registering anything, if the position names an unknown
    // tool or configures one in a way the runtime can't honour
    const toolIds: ToolId[] = validatePositionTools(this.position.tools);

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

    // Also register for position-based address to allow addressing by role
    if (this.position.id && this.position.id !== this.config.id) {
      this.messageBus.register(
        `worker:${this.position.id}` as Address,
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
     * Resolve Mastra agent
     */
    const fsPolicy = policyFromWorkspace(this.position.workspace);

    // Only the tools this position is allowed to use (plus the always-granted
    // communication tools) are built and shown to the model.
    // Execution tools are dropped when there is no sandbox runner.
    const execution = await this.resolveExecution(toolIds);
    const builtIds = execution
      ? toolIds
      : toolIds.filter(id => !EXECUTION_TOOL_IDS.includes(id));
    const rawTools = buildTools(builtIds, {
      rootDirectory: this.config.root_directory,
      fsPolicy,
      execution,
      web: this.web,
      embeddings: this.embeddings,
      docs: this.docs,
      settings: this.position.tools ?? {},
      workerTools: {
        ask_worker: () => this.createAskWorkerTool(),
        notify_worker: () => this.createNotifyWorkerTool(),
        respond: () => this.createRespondTool(),
        submit_plan: () => this.createSubmitPlanTool(),
        ask_user: () => this.createUserQuestionTool(),
      },
    });

    // Wrap tools with logging
    const wrappedTools: Record<string, any> = {};
    for (const [toolId, tool] of Object.entries(rawTools)) {
      const originalExecute = (tool as any).execute;
      wrappedTools[toolId] = {
        ...tool,
        execute: async (args: any, context: any) => {
          Logger.info(`Worker ${this.config.name} is using tool: ${toolId}`);
          Logger.debug(`Worker ${this.config.name} tool ${toolId} arguments`, {
            args,
          });
          const started = Date.now();
          try {
            if (!originalExecute) {
              throw new Error(`Tool ${toolId} has no execute function`);
            }
            const result = await originalExecute(args, context);
            Logger.debug(
              `Worker ${this.config.name} tool ${toolId} completed successfully`
            );
            this.record({
              type: 'tool.call',
              ...this.eventScope(),
              data: {
                tool: toolId,
                durationMs: Date.now() - started,
                ok: true,
              },
            });
            return result;
          } catch (error: any) {
            this.record({
              type: 'tool.call',
              ...this.eventScope(),
              data: {
                tool: toolId,
                durationMs: Date.now() - started,
                ok: false,
                error: error instanceof Error ? error.message : String(error),
              },
            });
            const errorDetails: any = {
              message: error instanceof Error ? error.message : String(error),
              name: error instanceof Error ? error.name : 'Error',
            };

            if (error instanceof Error && error.stack) {
              errorDetails.stack = error.stack;
            }

            // Capture any other properties
            if (error && typeof error === 'object') {
              for (const key of Object.getOwnPropertyNames(error)) {
                if (!['message', 'stack', 'name'].includes(key)) {
                  const value = error[key];
                  if (value instanceof Error) {
                    errorDetails[key] = {
                      message: value.message,
                      name: value.name,
                      stack: value.stack,
                    };
                  } else {
                    errorDetails[key] = value;
                  }
                }
              }
            }

            Logger.error(`Worker ${this.config.name} tool ${toolId} failed`, {
              error: errorDetails,
            });
            throw error;
          }
        },
      };
    }

    const baseInstructions = renderTemplate(this.position.system_prompt, {
      ...this.config.variables,
      name: this.config.name,
      id: this.config.id,
      team: this.config.team,
      project: this.config.current_project,
    });

    const extraInstructions = `
CRITICAL COMMUNICATION GUIDELINES:
- Minimize direct communication with other workers.
- Use 'notify_worker' ONLY for essential status updates (e.g., when you complete a task others depend on).
- Do NOT send "thank you", "okay", "received", or "confirmed" messages.
- Do NOT ask for permission to start a task that is already in the approved plan.
- Rely on project.md (Plan and TODO sections) to track team progress.
- If you receive a notification via 'notify_worker', do NOT respond unless you have a critical technical question.
`;

    this.setupMastraAgent({
      id: this.config.id,
      name: this.config.name,
      instructions: baseInstructions + extraInstructions,
      model: {
        backend: this.config.backend,
        id: this.config.model,
      },
      tools: wrappedTools,
    });

    /**
     * Save initial state and config to DB
     */
    await this.db.updateState(
      this.config.id,
      {
        currentProject: this.config.current_project,
        awaitingInput: false,
      },
      this.config
    );

    // A new worker is ready now; one that was mid-task when the daemon
    // stopped is not working any more
    const stored = await this.db.status();
    if (stored === 'hired') await this.setState('ready');
    else if (stored === 'working' || stored === 'waiting') {
      await this.setState('finish');
    }

    /**
     * Start processing
     */
    this.kickQueue();

    Logger.info(`Worker initialized`, {
      name: this.config.name,
      id: this.config.id,
      position: this.config.position,
    });
  }

  protected shouldProcess(): boolean {
    return !this.terminated;
  }

  protected getAgentIdentifier(): string {
    return `Worker ${this.config.name}`;
  }

  protected eventScope(): EventScope {
    return {
      actor: `worker:${this.config.id}`,
      workerId: this.config.id,
      projectId: this.config.current_project,
    };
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
      await this.setState('start');

      if (isFromMessageBus) {
        await this.db.updateInboxMessageStatus(message.id, 'processing');

        // Store team members from metadata if available
        const busMsg = message.payload as Message;
        if (
          busMsg.metadata?.teamMembers &&
          Array.isArray(busMsg.metadata.teamMembers)
        ) {
          this.teamMembers = busMsg.metadata.teamMembers;
        }
      }

      const history = await this.getHistory();

      let response;
      let retries = 3;
      let lastError;

      while (retries > 0) {
        try {
          response = await this.callModel(() =>
            this.mastraAgent!.generate([...history, taskDescription], {
              maxSteps: 20,
            })
          );
          break;
        } catch (error) {
          lastError = error;
          const isRetryable =
            error instanceof Error &&
            (error.message.includes('500') ||
              error.message.includes('Internal Server Error') ||
              error.message.includes('rate limit') ||
              error.message.includes('timeout'));

          if (isRetryable) {
            retries--;
            Logger.warn(
              `Worker ${this.config.name} encountered retryable error, retrying... (${retries} left)`,
              {
                error: error.message,
              }
            );
            await new Promise(resolve =>
              setTimeout(resolve, 2000 * (3 - retries))
            );
          } else {
            throw error;
          }
        }
      }

      if (!response) {
        throw (
          lastError || new Error('Failed to generate response after retries')
        );
      }

      // Save to conversation history
      await this.db.addConversationMessage('user', taskDescription);
      await this.db.addConversationMessage('assistant', response.text);

      Logger.info(`Worker ${this.config.name} completed task`, {
        taskId: message.id,
      });

      await this.setState('finish');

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
    } catch (error) {
      Logger.error(`Worker ${this.config.name} failed to execute task`, {
        taskId: message.id,
        error: error instanceof Error ? error.message : String(error),
      });

      if (isFromMessageBus) {
        await this.db.updateInboxMessageStatus(message.id, 'cancelled');
      }

      await this.setState('finish');
    }
  }

  /**
   * Apply a lifecycle event to this worker. An event the worker's state does
   * not allow (finishing while paused, say) changes nothing.
   */
  private async setState(event: WorkerEvent): Promise<void> {
    try {
      await this.db.transition(event);
    } catch (error) {
      if (!(error instanceof InvalidTransition)) throw error;
      Logger.debug(`Worker ${this.config.name} ignored ${event}`, {
        error: error.message,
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
      } else {
        // If it's a response but not in pendingRequests, just add to history and don't respond
        await this.db.addConversationMessage(
          'user',
          `Response from ${message.from}: ${message.markdown}`
        );
        await this.db.updateInboxMessageStatus(message.id, 'completed');
        return;
      }
    }

    /**
     * Handle Direct Messages (peer-to-peer) immediately to avoid deadlocks
     * during collaborative phases like planning.
     */
    if (
      (message.intent === 'request' || message.intent === 'inform') &&
      message.subject === 'Direct Message'
    ) {
      await this.handlePeerMessage({
        id: message.id,
        type: AgentMessageType.PEER_MESSAGE,
        sender: message.from,
        intent: message.intent,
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
   * Get conversation history formatted for Mastra Agent
   */
  private async getHistory(): Promise<any[]> {
    try {
      const history = await this.db.getConversationHistory();
      return history.map(m => ({
        role: m.role,
        content: m.content,
      }));
    } catch (error) {
      Logger.error(`Worker ${this.config.name} failed to get history`, {
        error: error instanceof Error ? error.message : String(error),
      });
      return [];
    }
  }

  /**
   * Handle message from another worker
   */
  private async handlePeerMessage(message: AgentMessage): Promise<void> {
    const payload = message.payload;
    const text =
      payload.text ||
      payload.markdown ||
      (typeof payload === 'string' ? payload : '');
    const requestId =
      payload.requestId ||
      (payload.id !== message.id ? payload.id : undefined) ||
      message.id;

    Logger.info(
      `Worker ${this.config.name} received message from ${message.sender}`,
      {
        requestId,
        text: text.length > 100 ? text.substring(0, 100) + '...' : text,
      }
    );

    try {
      const history = await this.getHistory();
      const prompt = `Message ID: ${message.id}\nFrom: ${message.sender}\nMessage: ${text}\n\nPlease provide a response to this message using the 'respond' tool with the Message ID provided above if you need to reply.`;

      let response;
      let retries = 3;
      let lastError;

      while (retries > 0) {
        try {
          response = await this.callModel(() =>
            this.mastraAgent!.generate([...history, prompt], {
              maxSteps: 5,
            })
          );
          break;
        } catch (error) {
          lastError = error;
          const isRetryable =
            error instanceof Error &&
            (error.message.includes('500') ||
              error.message.includes('Internal Server Error') ||
              error.message.includes('rate limit') ||
              error.message.includes('timeout'));

          if (isRetryable) {
            retries--;
            Logger.warn(
              `Worker ${this.config.name} encountered retryable error during peer message handling, retrying... (${retries} left)`,
              {
                error: error.message,
              }
            );
            await new Promise(resolve =>
              setTimeout(resolve, 2000 * (3 - retries))
            );
          } else {
            throw error;
          }
        }
      }

      if (!response) {
        throw (
          lastError ||
          new Error('Failed to generate peer response after retries')
        );
      }

      // Save to conversation history
      await this.db.addConversationMessage(
        'user',
        `Message from ${message.sender}: ${text}`
      );
      await this.db.addConversationMessage('assistant', response.text);

      const intent = message.intent || (payload.intent as MessageIntent);

      if (requestId && intent === 'request') {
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
   * The sandbox for execution tools, or undefined when no runner is available.
   * Execution never falls back to running on the host.
   */
  private async resolveExecution(
    toolIds: readonly ToolId[]
  ): Promise<ExecutionContext | undefined> {
    if (!toolIds.some(id => EXECUTION_TOOL_IDS.includes(id))) {
      return undefined;
    }
    const runner = (await this.execution?.runner()) ?? null;
    if (runner === null) {
      Logger.warn(
        `Worker ${this.config.name}: execution tools disabled, no sandbox runner available`
      );
      return undefined;
    }
    return {
      runner,
      image: this.position.execution?.image,
      network: this.position.execution?.network,
    };
  }

  /**
   * Create ask_worker tool
   */
  private createAskWorkerTool() {
    return createTool({
      id: 'ask_worker',
      description:
        'Ask another worker a technical question and WAIT for a response. Use this ONLY when you are blocked and cannot proceed without the answer.',
      inputSchema: z.object({
        workerId: z.string().describe('ID of the worker to ask'),
        message: z.string().describe('Message or question for the worker'),
      }),
      outputSchema: z.object({
        response: z.string(),
      }),
      execute: async ({ workerId, message: text }) => {
        // Validate workerId/position if we have team information
        if (this.teamMembers.length > 0) {
          const isValid = this.teamMembers.some(
            m => m.id === workerId || m.position === workerId
          );
          if (!isValid) {
            return {
              response: `Error: Worker or position '${workerId}' not found in your team. Your team members are: ${this.teamMembers.map(m => `${m.name} (${m.position})`).join(', ')}.`,
            };
          }
        }

        const requestId = `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`;

        Logger.info(`Worker ${this.config.name} is asking ${workerId}`, {
          requestId,
          text,
        });

        // Subscribe to response using pendingRequests map
        let timeout: NodeJS.Timeout;
        const responsePromise = new Promise<string>((resolve, reject) => {
          timeout = setTimeout(() => {
            this.pendingRequests.delete(requestId);
            const error = new Error(
              `Timeout waiting for response from ${workerId}`
            );
            Logger.warn(`Worker ${this.config.name}: ${error.message}`);
            reject(error);
          }, 60000); // 60s timeout

          this.pendingRequests.set(requestId, response => {
            if (timeout) {
              clearTimeout(timeout);
            }
            resolve(response);
          });
        });

        // Attach a catch to the promise immediately to avoid unhandled rejection crash
        // if the execute function is abandoned by Mastra
        responsePromise.catch(() => {});

        const toAddress =
          workerId === 'ceo'
            ? 'ceo'
            : workerId.startsWith('worker:')
              ? (workerId as Address)
              : (`worker:${workerId}` as Address);

        await this.messageBus.publish({
          id: requestId,
          from: `worker:${this.config.id}` as Address,
          to: toAddress,
          intent: 'request',
          subject: 'Direct Message',
          markdown: text,
          createdAt: new Date().toISOString(),
        });

        try {
          const response = await responsePromise;
          return { response };
        } catch (error) {
          return {
            response: `Error: ${error instanceof Error ? error.message : String(error)}. You might want to try again later or contact another peer.`,
          };
        }
      },
    });
  }

  /**
   * Create notify_worker tool
   */
  private createNotifyWorkerTool() {
    return createTool({
      id: 'notify_worker',
      description:
        'Send a non-blocking status update to another worker. Use this ONLY when you complete a task or have essential info to share. Do NOT expect a response.',
      inputSchema: z.object({
        workerId: z.string().describe('ID of the worker to notify'),
        message: z.string().describe('Message for the worker'),
      }),
      outputSchema: z.object({
        success: z.boolean(),
      }),
      execute: async ({ workerId, message: text }) => {
        const toAddress =
          workerId === 'ceo'
            ? 'ceo'
            : workerId.startsWith('worker:')
              ? (workerId as Address)
              : (`worker:${workerId}` as Address);

        await this.messageBus.publish({
          id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
          from: `worker:${this.config.id}` as Address,
          to: toAddress,
          intent: 'inform',
          subject: 'Direct Message',
          markdown: text,
          createdAt: new Date().toISOString(),
        });

        return { success: true };
      },
    });
  }

  /**
   * Create respond tool
   */
  private createRespondTool() {
    return createTool({
      id: 'respond',
      description: 'Respond to a specific message from your inbox.',
      inputSchema: z.object({
        messageId: z
          .string()
          .describe(
            'The ID of the message you are responding to (e.g., msg-123...). Do NOT use a worker ID.'
          ),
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
   * Create submit_plan tool
   */
  private createSubmitPlanTool() {
    return createTool({
      id: 'submit_plan',
      description:
        'Submit the completed project plan for user approval. Use this when the Plan section in project.md is ready.',
      inputSchema: z.object({
        planSummary: z
          .string()
          .describe('A brief summary of the plan you are submitting'),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        message: z.string(),
      }),
      execute: async ({ planSummary }) => {
        Logger.info(`Worker ${this.config.name} is submitting plan`, {
          planSummary,
        });

        await this.messageBus.publish({
          id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
          from: `worker:${this.config.id}` as Address,
          to: 'ceo',
          intent: 'request',
          subject: 'Submit Plan',
          markdown: `I have completed the project plan. Summary: ${planSummary}. Please review it for approval.`,
          metadata: {
            projectId: this.config.current_project,
            workerName: this.config.name,
          },
          createdAt: new Date().toISOString(),
        });

        return {
          success: true,
          message:
            'Plan submitted to CEO for user approval. The project status will be updated to awaiting_plan_approval.',
        };
      },
    });
  }

  /**
   * Create ask_user tool
   */
  private createUserQuestionTool() {
    return createTool({
      id: 'ask_user',
      description:
        'Ask the user a question when you need clarification or approval. Use this ONCE for each unique question. Your question will be shown to the user, and their answer will eventually appear in your inbox.',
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

        // Check if this question was already asked recently to avoid loops
        const normalizedQuestion = question.toLowerCase().trim();
        if (this.askedQuestions.has(normalizedQuestion)) {
          return {
            success: true,
            message:
              'You already sent this question to the user. Please wait for a response or proceed with other tasks.',
          };
        }

        this.askedQuestions.add(normalizedQuestion);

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
    this.terminated = true;
    await this.setState('terminate');
    this.record({
      type: 'worker.terminated',
      ...this.eventScope(),
      data: { name: this.config.name },
    });

    /**
     * Unregister from message bus
     */
    this.messageBus.unregister(
      `worker:${this.config.id}` as Address,
      this.messageHandler
    );

    if (this.position.id && this.position.id !== this.config.id) {
      this.messageBus.unregister(
        `worker:${this.position.id}` as Address,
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
  async getStatus(): Promise<WorkerStatus> {
    return (await this.db.status()) ?? 'hired';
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
