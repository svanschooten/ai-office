import { newId, resolveRef, shortId } from '@ai-office/core/ids';
import { InvalidTransition, WorkerEvent } from '@ai-office/core/lifecycle';
import { AIOfficeError, ValidationError } from '@ai-office/core/errors';
import { z } from 'zod';
import { WorkerSchema, PositionSchema } from '@ai-office/core/config/schemas';
import { templateVersion } from '@ai-office/core/config/positions';
import { WorkerStore } from '../../store/worker-store';
import type { DocSearch } from '../../tools/builtin/wikiTools';
import { createTool } from '@mastra/core/tools';
import {
  assertWriteAllowed,
  policyFromWorkspace,
  resolveInside,
  writeFileGuarded,
} from '@ai-office/core/fs-guard';
import { ToolId } from '@ai-office/core/tool-catalog';
import {
  EXECUTION_TOOL_IDS,
  ExecutionContext,
  buildTools,
  validatePositionTools,
} from '../../tools/registry';
import type { WebPolicy } from '../../tools/web-guard';
import type { ExecutionService } from '../../runtime/execution/service';
import { AgentMessage, WorkerStatus } from '@ai-office/core/types';
import { MessageBus, Address, Message } from '@ai-office/core/message-bus';
import type { StoredMessage } from '@ai-office/core/message';
import {
  BaseAgent,
  EventScope,
  NO_PROVIDER_RETRIES,
  usageOf,
} from '../base-agent';
import {
  AskedQuestion,
  Turn,
  TurnOptions,
  TurnResult,
  TurnRunner,
} from '../../runtime/turn-runner';
import type { Scheduler } from '../../runtime/scheduler';
import type { MessageIntent } from '@ai-office/core/message';
import { mailDigest, retryNote, urgentNote } from '../../runtime/turn-input';
import { ModelCallError } from '../../runtime/model-errors';
import { BudgetExhaustedError } from '../../runtime/budget-service';
import { TurnInterrupted } from '../../runtime/interrupts';
import {
  ConversationContext,
  DEFAULT_MAX_SUMMARY_CHARS,
  summaryPrompt,
} from '../../runtime/conversation-context';
import type { ConversationEntry } from '../../store/repositories/conversations';
import { Agent } from '@mastra/core/agent';
import * as fs from 'fs';
import type { EventSink } from '@ai-office/core/events';
import type { ModelResolver } from '../../runtime/backends/backend-service';
import type { Embedder } from '../../runtime/embedding-service';
import { Logger } from '@ai-office/core/logger';
import { renderTemplate } from '@ai-office/core/template-renderer';
import { isProjectManager, roleOf } from '@ai-office/core/roles';
import type { ProjectOversight } from '@ai-office/core/services';
import { createManagerTools } from './manager-tools';
import { createTaskTools } from './task-tools';
import type { MessageRenderer } from '@ai-office/core/message-templates';
import { builtinMessageTemplates } from '@ai-office/core/config/message-templates';
import type { TaskBoard } from '@ai-office/core/tasks';
import { TurnLedger } from './turn-ledger';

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
  /** Gives workers their turns; a worker without one schedules itself. */
  scheduler?: Scheduler | undefined;
  /** Called when the worker has terminated. */
  onTerminated?: ((workerId: string) => unknown) | undefined;
  /** Whether an idle worker may be retired now. */
  mayRetire?: ((config: WorkerConfig) => boolean) | undefined;
  /** What a project manager asks the office to do. */
  oversight?: ProjectOversight | undefined;
  /** Message templates; the package's alone when omitted. */
  messageTemplates?: MessageRenderer | undefined;
  /** The project's task board. */
  board?: TaskBoard | undefined;
  /** Keeps the template versions workers are pinned to. */
  templates?:
    | { save(version: string, config: PositionConfig): Promise<void> }
    | undefined;
  /** Configured variable values per position. */
  variableDefaults?: Record<string, Record<string, string>> | undefined;
  /** How turns lease, batch and retry messages. */
  turns?: Partial<TurnOptions> | undefined;
  /** How the prompt context is kept small. */
  context?: ContextSettings | undefined;
}

/** From the `context` config section. */
export interface ContextSettings {
  /** A cheaper model for summaries; the worker's own model otherwise. */
  summaryBackend?: string | undefined;
  summaryModel?: string | undefined;
  maxSummaryChars?: number | undefined;
  /** A history entry is cut to this length in the prompt. */
  maxEntryChars?: number | undefined;
}

/** What the running turn has done with its mail. */
interface TurnState {
  id: string;
  taskId?: string | undefined;
  /** Questions asked in this turn; the turn ends to wait for the replies. */
  asked: AskedQuestion[];
  mail: Set<string>;
  /** Board news in the mail that asks for a decision, by message id. */
  submissions: Map<string, Decision>;
  handled: Set<string>;
  responded: Set<string>;
  /** Whether the model reported what it handled with `mark_handled`. */
  marked: boolean;
}

/**
 * A message from the board that the manager answers by deciding on its task:
 * a submission while the task is in review, a block while it is blocked.
 */
interface Decision {
  taskId: string;
  waitsIn: 'review' | 'blocked';
}

/** The board news among a turn's mail that asks for a decision. */
function submissionsIn(mail: readonly StoredMessage[]): Map<string, Decision> {
  const decisions = new Map<string, Decision>();
  for (const message of mail) {
    const taskId = message.metadata?.['taskId'];
    if (typeof taskId !== 'string') continue;
    if (/ submitted: /.test(message.subject)) {
      decisions.set(message.id, { taskId, waitsIn: 'review' });
    } else if (/ blocked: /.test(message.subject)) {
      decisions.set(message.id, { taskId, waitsIn: 'blocked' });
    }
  }
  return decisions;
}

/** How to decide on a task, by where it waits. */
function howToDecide({ taskId, waitsIn }: Decision): string {
  return waitsIn === 'review'
    ? `${taskId} still waits in review: accept it with task_update status 'done', or send it back with status 'ready' and a note.`
    : `${taskId} is still blocked: hand it back to its owner with task_update status 'ready' and a note on how to go on, give it to someone else with task_assign, or call it off with status 'cancelled'.`;
}

/** How to decide on each task the news is about, once per task. */
function howToDecideAll(waiting: ReadonlyMap<string, Decision>): string {
  const byTask = new Map([...waiting.values()].map(d => [d.taskId, d]));
  return [...byTask.values()].map(howToDecide).join(' ');
}

/** What a manager is told about board news it hasn't decided on. */
function decideNote(waiting: ReadonlyMap<string, Decision>): string {
  return `Its message stays in your inbox until you decide. ${howToDecideAll(waiting)}`;
}

/** The reminder when a turn would end with board news undecided. */
function remindToDecide(waiting: ReadonlyMap<string, Decision>): string {
  return `Decide now, before your turn ends. ${howToDecideAll(waiting)}`;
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
  private messageHandler = this.handleIncomingMessage.bind(this);
  private teamMembers: Array<{ id: string; name: string; position: string }> =
    [];
  private askedQuestions: Set<string> = new Set();
  private execution: ExecutionService | undefined;
  private web: WebPolicy | undefined;
  private embeddings: Embedder;
  private docs: DocSearch;
  private turnOptions: Partial<TurnOptions> | undefined;
  private contextSettings: ContextSettings;
  private context: ConversationContext | null = null;
  private currentTurn: TurnState | null = null;
  private summarizer: Agent | null = null;
  /** How many tools have run, to tell whether a model call had effects. */
  private toolRuns = 0;
  private runningTools = new Set<Promise<unknown>>();
  /** The last note sent to each address, to refuse saying it again. */
  private readonly lastNotes = new Map<string, string>();
  /** What this turn's tools did with files. */
  private ledger = new TurnLedger(undefined);
  private onTerminated: WorkerDeps['onTerminated'];
  private mayRetire: WorkerDeps['mayRetire'];
  private oversight: WorkerDeps['oversight'];
  private templates: WorkerDeps['templates'];
  private board: WorkerDeps['board'];
  private messageTemplates: MessageRenderer;
  /** What the model agent was last built with. */
  private built:
    | { toolIds: readonly ToolId[]; messageRevision: number | undefined }
    | undefined;
  /** The tools the model agent was built with, by name. */
  private toolNames: string[] = [];
  private variableDefaults: WorkerDeps['variableDefaults'];
  /** A template version to work from at the next turn. */
  private nextTemplate: { config: PositionConfig; version: string } | null =
    null;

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
    super(deps.models, deps.events, deps.scheduler);
    this.config = config;
    this.onTerminated = deps.onTerminated;
    this.mayRetire = deps.mayRetire;
    this.oversight = deps.oversight;
    this.templates = deps.templates;
    this.board = deps.board;
    this.messageTemplates = deps.messageTemplates ?? builtinMessageTemplates();
    this.variableDefaults = deps.variableDefaults;
    this.turnOptions = deps.turns;
    this.contextSettings = deps.context ?? {};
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
  async initialize(): Promise<void> {
    // Fail fast, before registering anything, if the position names an unknown
    // tool or configures one in a way the runtime can't honour
    const toolIds: ToolId[] = validatePositionTools(
      this.position.tools,
      roleOf(this.position)
    );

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

    await this.buildAgent(toolIds);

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
    // stopped is not working any more. One that still waits for replies
    // keeps waiting (the waits are stored).
    const stored = await this.db.status();
    if (stored === 'hired') await this.setState('ready');
    else if (stored === 'working') await this.setState('finish');
    else if (stored === 'waiting' && (await this.db.waits()).length === 0) {
      await this.setState('finish');
      await this.db.updateState(this.config.id, { waitReason: null });
    }

    // A restart tries its backend again
    await this.resumeFromBackendPause();

    this.context = this.createContext();

    // Put back what a previous run was working on, then start taking turns
    await this.startTurns(
      new TurnRunner({
        database: this.db.database,
        events: this.events,
        options: this.turnOptions,
      })
    );

    // Messages sent while this worker was offline
    await this.messageBus.deliverPending?.(`worker:${this.config.id}`);

    Logger.info(`Worker initialized`, {
      name: this.config.name,
      id: this.config.id,
      position: this.config.position,
    });
  }

  /** This turn's ledger; a new turn starts a new one. */
  private turnLedger(): TurnLedger {
    if (this.ledger.turnId !== this.turnId) {
      this.ledger = new TurnLedger(this.turnId);
    }
    return this.ledger;
  }

  /** Remember a file a tool read or wrote, for the turn and the board. */
  private async noteFile(
    toolId: string,
    file: string,
    rewrite: boolean
  ): Promise<void> {
    const ledger = this.turnLedger();
    if (toolId === 'read_file') ledger.read(file);
    if (toolId !== 'write_file') return;
    if (rewrite) ledger.wrote(file);
    const projectId = this.config.current_project;
    if (this.board === undefined || projectId === undefined) return;
    try {
      await this.board.noteWrite(
        { workerId: this.config.id, projectId },
        TurnLedger.key(file)
      );
    } catch (error) {
      // Only a review hint depends on it
      Logger.warn(`Worker ${this.config.name}: could not note a write`, {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** The model agent, with the position's prompt and only its tools. */
  private async buildAgent(toolIds: readonly ToolId[]): Promise<void> {
    this.built = {
      toolIds,
      messageRevision: this.messageTemplates.revision,
    };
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
        mark_handled: () => this.createMarkHandledTool(),
        write_note: () => this.createWriteNoteTool(),
        submit_plan: () => this.createSubmitPlanTool(),
        ask_user: () => this.createUserQuestionTool(),
        ...createManagerTools({
          config: this.config,
          post: fields => this.post(fields),
          oversight: () => this.oversight,
          templates: this.messageTemplates,
          own: this.position.messages,
        }),
        ...createTaskTools({
          config: this.config,
          board: () => this.board,
          templates: this.messageTemplates,
          own: this.position.messages,
          hasRead: file => this.turnLedger().hasRead(file),
        }),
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
            if (this.terminated) {
              throw new Error(`Worker ${this.config.name} is terminated`);
            }
            const signal: AbortSignal | undefined =
              this.turnSignal ?? context?.abortSignal;
            signal?.throwIfAborted();
            if (!originalExecute) {
              throw new Error(`Tool ${toolId} has no execute function`);
            }
            const file: unknown = args?.path;
            // Appending adds to a file; replacing it again and again loops
            const rewrite = toolId === 'write_file' && args?.mode !== 'append';
            if (rewrite && typeof file === 'string') {
              this.turnLedger().checkWrite(file);
            }
            this.toolRuns++;
            const running = Promise.resolve(
              originalExecute(args, { ...context, abortSignal: signal })
            );
            this.runningTools.add(running);
            const result = await running.finally(() =>
              this.runningTools.delete(running)
            );
            if (typeof file === 'string') {
              await this.noteFile(toolId, file, rewrite);
            }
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
      ...promptVariablesOf(this.position, this.variableDefaults),
      ...this.config.variables,
      name: this.config.name,
      id: this.config.id,
      team: this.config.team,
      project: this.config.current_project,
    });

    // The same for every turn, so it stays at the front of the prompt with
    // the role, where a backend can cache it
    const extraInstructions = `
How you work:
- Your inbox lists each message with a short message ID (like 7bd2f35f). Answer one with respond; call mark_handled with the IDs you dealt with. Unmarked messages come back in a later turn.
- Task tools take a task ID (like T1), never a message ID.
- Message only when someone must act. No thanks, acknowledgements or "okay"; don't answer a notification or a reply unless you must.
- Don't ask permission for work that is already in the plan.
`;

    this.setupMastraAgent({
      id: this.config.id,
      name: this.config.name,
      instructions:
        baseInstructions + extraInstructions + teamInstructions(this.config),
      model: {
        backend: this.config.backend,
        id: this.config.model,
      },
      tools: wrappedTools,
    });
    this.toolNames = Object.keys(wrappedTools);
  }

  private createContext(): ConversationContext {
    return new ConversationContext(this.db.conversations, {
      maxMessages: this.position.limits?.max_context_messages ?? 50,
      maxSummaryChars:
        this.contextSettings.maxSummaryChars ?? DEFAULT_MAX_SUMMARY_CHARS,
      maxEntryChars: this.contextSettings.maxEntryChars,
      cacheHistory: this.backendType === 'anthropic',
      summarize: (previous, entries) => this.summarize(previous, entries),
    });
  }

  /**
   * Work from another version of the template from the next turn on. Its
   * role and the worker's backend and model stay as they are.
   */
  async reload(position: PositionConfig, version: string): Promise<void> {
    if (this.terminated) return;
    validatePositionTools(position.tools, roleOf(position));
    if (roleOf(position) !== roleOf(this.position)) {
      throw new ValidationError(
        'role',
        `the template's role changed to ${roleOf(position)}; hire a new worker instead`
      );
    }
    await this.templates?.save(version, position);
    this.config = { ...this.config, template_version: version };
    await this.db.updateState(this.config.id, {}, this.config);
    this.nextTemplate = { config: position, version };
  }

  private async applyNextTemplate(): Promise<void> {
    const next = this.nextTemplate;
    if (next === null) return;
    const previous = this.position;
    this.position = next.config;
    try {
      await this.buildAgent(
        validatePositionTools(next.config.tools, roleOf(next.config))
      );
    } catch (error) {
      // Keep working from the version that worked, or every turn would fail
      this.position = previous;
      if (this.nextTemplate === next) this.nextTemplate = null;
      await this.revertTemplate(previous, next.version, error);
      return;
    }
    await this.context?.idle();
    this.context = this.createContext();
    // A newer one may have arrived meanwhile
    if (this.nextTemplate === next) this.nextTemplate = null;
  }

  /** Pin the worker back to the template it works from, and say why. */
  private async revertTemplate(
    position: PositionConfig,
    failed: string,
    error: unknown
  ): Promise<void> {
    const reason = error instanceof Error ? error.message : String(error);
    Logger.error(
      `Worker ${this.config.name} could not use template ${failed}`,
      {
        workerId: this.config.id,
        error: reason,
      }
    );
    const version = templateVersion(position);
    await this.templates?.save(version, position);
    this.config = { ...this.config, template_version: version };
    await this.db.updateState(this.config.id, {}, this.config);
    await this.post({
      to: 'user',
      intent: 'notification',
      subject: `Reload of ${this.config.name} failed`,
      markdown: `${this.config.name} could not move to version ${failed} of template \`${position.id}\` and keeps working from version ${version}.\n\n${reason}`,
    }).catch(() => undefined);
  }

  /**
   * The message templates changed: build the agent again, so the tools that
   * send them ask for the fields the templates have now.
   */
  private async applyMessageTemplates(): Promise<void> {
    const built = this.built;
    if (
      built === undefined ||
      built.messageRevision === this.messageTemplates.revision
    ) {
      return;
    }
    try {
      await this.buildAgent(built.toolIds);
    } catch (error) {
      // The tools stay as they were; the next turn tries again
      this.built = { ...built };
      Logger.warn(`Worker ${this.config.name} kept its message tools`, {
        workerId: this.config.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  isRunning(): boolean {
    return !this.terminated;
  }

  get address(): Address {
    return `worker:${this.config.id}`;
  }

  get label(): string {
    return `Worker ${this.config.name}`;
  }

  eventScope(): EventScope {
    return {
      actor: `worker:${this.config.id}`,
      workerId: this.config.id,
      projectId: this.config.current_project,
    };
  }

  /**
   * One turn: the task, if any, and a digest of the mail, in one model call.
   * A failure is thrown, so the turn runner retries the messages.
   */
  async runTurn(turn: Turn): Promise<TurnResult> {
    await this.applyNextTemplate();
    await this.applyMessageTemplates();
    if (!this.mastraAgent) {
      throw new Error(`Worker ${this.config.name} is not initialized`);
    }
    const task = turn.task;
    const members = task?.metadata?.['teamMembers'];
    if (Array.isArray(members)) {
      this.teamMembers = members as typeof this.teamMembers;
    }

    const thread = conversationThread(turn);
    // A task resumed after its questions were answered is still in the
    // history: name it, don't repeat it
    const resumed =
      task !== undefined &&
      ((await this.context!.inWindow(
        this.config.id,
        thread,
        taskMarker(task)
      )) ||
        // As histories from before short message ids name it
        (await this.context!.inWindow(
          this.config.id,
          thread,
          `- Message ID: ${task.id}`
        )) ||
        // As histories from before 0.2.0 name it
        (await this.context!.inWindow(
          this.config.id,
          thread,
          `- ID: ${task.id}`
        )));
    const prompt = [
      task === undefined
        ? undefined
        : resumed
          ? `## Task (continued): ${task.subject}\n${taskMarker(task)}\n\nThe answers to your questions are below; carry on with this task.`
          : taskPrompt(task),
      turn.mail.length === 0
        ? undefined
        : mailDigest(turn.mail, turn.questions),
    ]
      .filter((part): part is string => part !== undefined)
      .join('\n\n');

    Logger.info(`Worker ${this.config.name} starts a turn`, {
      turnId: turn.id,
      task: task?.id,
      mail: turn.mail.length,
    });

    const state: TurnState = {
      id: turn.id,
      taskId: task?.id,
      asked: [],
      mail: new Set(turn.mail.map(m => m.id)),
      submissions: submissionsIn(turn.mail),
      handled: new Set(),
      responded: new Set(),
      marked: false,
    };
    // Paused after the scheduler chose this turn, before it claimed its
    // input: the input waits, untouched
    if ((await this.db.status()) === 'paused') {
      throw new TurnInterrupted('worker paused');
    }
    this.currentTurn = state;
    this.turnId = turn.id;
    this.turnSignal = turn.signal;
    // From waiting for a reply, or from idle
    await this.setState('wake');
    await this.setState('start');
    await this.db.updateState(this.config.id, { waitReason: null });
    try {
      const messages = await this.context!.build(
        this.config.id,
        thread,
        prompt
      );
      const { response, urgent } = await this.work(
        turn,
        state,
        messages,
        task === undefined ? 8 : 20,
        () =>
          this.context!.build(this.config.id, thread, prompt, {
            compact: true,
          })
      );

      // A request gets the result as its reply, unless the model replied or
      // the task waits for answers to its own questions
      if (
        task !== undefined &&
        task.intent === 'request' &&
        state.asked.length === 0 &&
        !state.responded.has(task.id)
      ) {
        await this.post({
          to: task.from,
          intent: 'response',
          subject: `Re: ${task.subject}`,
          markdown: response.text,
          replyTo: task.id,
          projectId: task.projectId,
        });
      }

      await this.carryOn(task, state);
      // A submission whose task waits in review, or a block whose task is
      // still blocked, comes back in a later turn
      const undecided = await this.undecided([...state.mail]);
      const handled =
        state.marked || undecided.size > 0
          ? [...(state.marked ? state.handled : state.mail)].filter(
              id => !undecided.has(id)
            )
          : undefined;
      return {
        asked: state.asked,
        handled,
        conversation: {
          workerId: this.config.id,
          threadId: thread,
          entries: [
            { role: 'user', content: [prompt, ...urgent].join('\n\n') },
            { role: 'assistant', content: response.text },
          ],
        },
      };
    } finally {
      // A tool still running finishes (or stops) before the turn is over
      await Promise.allSettled(this.runningTools);
      this.currentTurn = null;
      this.turnSignal = undefined;
    }
  }

  /**
   * The turn's model calls. Urgent messages that arrive meanwhile are put in
   * at the next step; ones that arrive during the last step get a call of
   * their own, so they reach the model before the turn ends. Returns the
   * last answer and the notes put in.
   */
  private async work(
    turn: Turn,
    state: TurnState,
    messages: any[],
    steps: number,
    shorter: () => Promise<any[]>
  ) {
    const urgent: string[] = [];
    const take = async (): Promise<string | undefined> => {
      const arrived = (await turn.urgent?.()) ?? [];
      if (arrived.length === 0) return undefined;
      for (const m of arrived) {
        state.mail.add(m.id);
        state.handled.add(m.id);
      }
      const note = urgentNote(arrived, turn.questions);
      urgent.push(note);
      return note;
    };
    // The turn's step and token ceilings hold over all of its calls
    const limits = this.scheduler.budgets?.turnLimits;
    let stepsLeft = Math.min(steps, limits?.maxSteps ?? steps);
    let spent = 0;
    const projectId = turn.task?.projectId;
    const toolRuns = this.toolRuns;
    let input = messages;
    // A small model reads a submission and ends its turn without deciding;
    // the submission then wakes it again and again. It is reminded once a
    // turn, so each turn that would end undecided costs one more call.
    let reminded = false;
    for (let call = 0; ; call++) {
      const response = await this.generate(
        input,
        stepsLeft,
        projectId,
        take,
        spent
      ).catch(async (error: unknown) => {
        // Too long for the model: once, with less history, if nothing ran
        if (
          call > 0 ||
          !isContextTooLong(error) ||
          this.toolRuns !== toolRuns
        ) {
          throw error;
        }
        Logger.warn(
          `Worker ${this.config.name}: prompt too long, trying a shorter one`,
          { turnId: turn.id }
        );
        this.context!.maybeSummarize(this.config.id, conversationThread(turn));
        input = await shorter();
        return this.generate(input, stepsLeft, projectId, take, spent);
      });
      // Stopped (paused, terminated, project paused): not finished, the
      // turn is put aside and runs again later
      turn.signal?.throwIfAborted();
      const done: unknown[] = Array.isArray(response.steps)
        ? response.steps
        : [];
      stepsLeft -= Math.max(1, done.length);
      spent += tokensOf(done);
      // At a ceiling: urgent input waits for the next turn
      if (stepsLeft <= 0 || spent >= (limits?.maxTokens ?? Infinity)) {
        return { response, urgent };
      }
      let note = await take();
      if (note === undefined && !reminded && state.asked.length === 0) {
        const waiting = await this.undecided([...state.mail]);
        if (waiting.size > 0) {
          reminded = true;
          note = remindToDecide(waiting);
          urgent.push(note);
        }
      }
      if (note === undefined) return { response, urgent };
      input = [
        ...input,
        ...(response.text === ''
          ? []
          : [{ role: 'assistant', content: response.text }]),
        { role: 'user', content: note },
      ];
    }
  }

  /** Waiting for a reply if a question is still open, idle otherwise. */
  async afterTurn(turn: Turn): Promise<void> {
    if (this.terminated) return;
    this.context?.maybeSummarize(this.config.id, conversationThread(turn));
    await this.rest();
  }

  /** Waiting for a reply if a question is open, idle otherwise. */
  private async rest(): Promise<void> {
    // A paused worker keeps its reason until it is resumed
    if ((await this.db.status()) === 'paused') return;
    const waits = await this.db.waits();
    await this.setState(waits.length > 0 ? 'wait' : 'finish');
    await this.db.updateState(this.config.id, {
      waitReason: waits.length > 0 ? 'reply' : null,
    });
  }

  async isPaused(): Promise<boolean> {
    return !this.terminated && (await this.db.status()) === 'paused';
  }

  /** Shown as `waiting` for `capacity` while it has work but no slot. */
  async setCapacityWait(waiting: boolean): Promise<void> {
    if (this.terminated) return;
    if (waiting) {
      await this.setState('wait');
      await this.db.updateState(this.config.id, { waitReason: 'capacity' });
      return;
    }
    const state = await this.db.getState(this.config.id);
    if (state?.waitReason === 'capacity') await this.rest();
  }

  /**
   * Stop working until resumed: the running turn, if any, is interrupted at
   * once, and its input waits.
   */
  async pause(): Promise<void> {
    if (this.terminated) return;
    if ((await this.db.status()) !== 'paused') await this.setState('pause');
    await this.db.updateState(this.config.id, { waitReason: 'user' });
    await this.interruptTurn('worker paused', TERMINATE_GRACE_MS);
  }

  async resume(): Promise<void> {
    if (this.terminated) return;
    if ((await this.db.status()) !== 'paused') return;
    await this.setState('resume');
    await this.rest();
    this.wake();
  }

  override refreshModel(): void {
    super.refreshModel();
    this.summarizer = null;
  }

  /** Paused while its backend can't be used. */
  override async setBackendFault(faulted: boolean): Promise<void> {
    if (this.terminated) return;
    const state = await this.db.getState(this.config.id);
    if (faulted) {
      // Someone else's pause is not this one to undo
      if (state?.status === 'paused') return;
      await this.setState('pause');
      await this.db.updateState(this.config.id, { waitReason: 'backend' });
      return;
    }
    await super.setBackendFault(false);
    this.summarizer = null;
    await this.resumeFromBackendPause();
  }

  private async resumeFromBackendPause(): Promise<void> {
    const state = await this.db.getState(this.config.id);
    if (state?.status !== 'paused' || state.waitReason !== 'backend') return;
    await this.setState('resume');
    await this.rest();
  }

  /** Terminate a worker that has had nothing to do for too long. */
  async retire(): Promise<void> {
    if (this.terminated || (await this.db.status()) !== 'idle') return;
    if (this.mayRetire?.(this.config) === false) return;
    Logger.info(`Worker ${this.config.name} was idle too long`, {
      workerId: this.config.id,
    });
    await this.terminate();
  }

  /**
   * Send a message from this worker. The runtime sets the sender, the
   * project and the thread, not the model.
   */
  private async post(fields: {
    to: Address;
    intent: MessageIntent;
    subject: string;
    markdown: string;
    replyTo?: string | undefined;
    projectId?: string | undefined;
    id?: string | undefined;
    metadata?: Record<string, unknown> | undefined;
  }): Promise<string> {
    const id = fields.id ?? newId();
    const projectId = fields.projectId ?? this.config.current_project;
    await this.messageBus.publish({
      id,
      from: this.address,
      to: fields.to,
      intent: fields.intent,
      subject: fields.subject,
      markdown: fields.markdown,
      replyTo: fields.replyTo,
      threadId: fields.replyTo === undefined ? id : undefined,
      projectId,
      metadata: {
        ...fields.metadata,
        ...(projectId === undefined ? {} : { projectId }),
        workerName: this.config.name,
      },
      createdAt: new Date().toISOString(),
    });
    return id;
  }

  /**
   * Where a question goes: one worker. A position or role that several
   * workers hold picks the least busy one.
   */
  private async pickRecipient(target: string): Promise<Address> {
    if (target === 'ceo' || target === 'user') return target;
    const address = this.addressOf(target);
    const candidates = (
      await this.messageBus.resolve?.(address, this.address)
    )?.filter(a => a !== this.address);
    if (candidates === undefined || candidates.length === 0) return address;
    if (candidates.length === 1) return candidates[0]!;
    let best = candidates[0]!;
    let least = Infinity;
    for (const candidate of candidates) {
      const load = await this.db.openCount(candidate);
      if (load < least) {
        best = candidate;
        least = load;
      }
    }
    return best;
  }

  /** The address a model means by a worker id, name, position or `pm`. */
  private addressOf(target: string): Address {
    if (target === 'pm' && this.config.current_project !== undefined) {
      return `pm:${this.config.current_project}`;
    }
    return (target.includes(':') ? target : `worker:${target}`) as Address;
  }

  /**
   * The turn's model call. Its agent loop stops at the step and token limits
   * of a turn, and when a budget is used up: then the turn is put aside, to
   * go on once the budget is raised. It is not made again once a tool
   * ran: the turn is retried instead, which tells the model to check what was
   * done.
   */
  private async generate(
    messages: any[],
    steps: number,
    projectId: string | undefined = this.config.current_project,
    urgent: () => Promise<string | undefined> = async () => undefined,
    /** Tokens earlier calls of the same turn used, for its ceiling. */
    spentBefore = 0
  ) {
    const toolRuns = this.toolRuns;
    const budgets = this.scheduler.budgets;
    const limits = budgets?.turnLimits;
    let outOfBudget = false;
    const response = await this.callModel(
      (feedback, meter) =>
        this.mastraAgent!.generate(
          feedback === undefined
            ? messages
            : [
                ...messages,
                {
                  role: 'user',
                  content: `Your previous answer could not be used: ${feedback}. Please answer again.`,
                },
              ],
          {
            maxSteps: Math.min(steps, limits?.maxSteps ?? steps),
            onStepFinish: meter.onStepFinish,
            abortSignal: meter.signal,
            prepareStep: async args => {
              await this.beforeStep(args);
              // A refused rewrite isn't tried again right away
              const activeTools = this.turnLedger().takeWritePause()
                ? this.toolNames.filter(name => name !== 'write_file')
                : undefined;
              const note = await urgent();
              if (note !== undefined) {
                args.messageList.add({ role: 'user', content: note }, 'input');
              }
              if (note === undefined && activeTools === undefined) {
                return undefined;
              }
              return {
                ...(note === undefined
                  ? {}
                  : { messageList: args.messageList }),
                ...(activeTools === undefined ? {} : { activeTools }),
              };
            },
            stopWhen: async ({ steps: done }: { steps: unknown[] }) => {
              // The meter may not have heard of the last step yet
              const spent = tokensOf(done);
              outOfBudget =
                projectId !== undefined &&
                (await budgets?.exhausted(projectId, this.config.id, spent)) ===
                  true;
              const stop =
                outOfBudget ||
                spentBefore + spent >= (limits?.maxTokens ?? Infinity);
              if (stop) {
                Logger.warn(
                  `Worker ${this.config.name}: turn stopped at a limit`,
                  {
                    tokens: spentBefore + spent,
                    projectId,
                  }
                );
              }
              return stop;
            },
          }
        ),
      { mayRetry: () => this.toolRuns === toolRuns, projectId }
    );
    // Cut short by the budget, not finished: the turn waits for more budget
    if (outOfBudget && response.finishReason === 'tool-calls') {
      throw new BudgetExhaustedError(projectId!);
    }
    return response;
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
   * A message from the bus. It is stored in this worker's queue and a turn
   * picks it up; a reply wakes the worker if it was waiting for it. Only
   * `terminate` is handled right away.
   */
  async handleIncomingMessage(message: Message): Promise<void> {
    // Control messages are the runtime's: the model never sees them
    const control = controlOf(message);
    if (control !== undefined) {
      await this.db.receive(message, 'completed');
      await this[control]();
      return;
    }

    await this.db.receive(message);
    this.wake();
  }

  /** The worker's open queue. */
  getMessageQueue(): Promise<AgentMessage[]> {
    return this.db.getMessages();
  }

  /** Fold older conversation into a thread summary, with the summary model. */
  private async summarize(
    previous: string | undefined,
    entries: readonly ConversationEntry[]
  ): Promise<string> {
    const backend = this.contextSettings.summaryBackend ?? this.config.backend;
    const model = this.contextSettings.summaryModel ?? this.config.model;
    this.summarizer ??= new Agent({
      ...NO_PROVIDER_RETRIES,
      id: `${this.config.id}-summarizer`,
      name: `${this.config.name} (summaries)`,
      instructions: 'You summarise work conversations concisely.',
      model: this.models(backend, model).modelConfig,
    });
    const summarizer = this.summarizer;
    const result = await this.callModel(
      () =>
        summarizer.generate([summaryPrompt(previous, entries)], {
          maxSteps: 1,
        }),
      { model: { backend, id: model }, background: true }
    );
    return result.text;
  }

  /** Resolves once no background summary is being made. */
  async waitForSummaries(): Promise<void> {
    await this.context?.idle();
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
   * Create ask_worker tool: send the question and end the turn. The reply
   * comes in a later turn, together with the task the question was for.
   */
  private createAskWorkerTool() {
    return createTool({
      id: 'ask_worker',
      description:
        'Ask another worker (by ID, name or position), your project manager ("pm") or the CEO a question. This does NOT wait: the question is sent and your turn should end. The reply arrives in a later turn, together with the task you asked it for. Use it only when you cannot go on without the answer.',
      inputSchema: z.object({
        workerId: z
          .string()
          .describe(
            'ID, name or position of the worker to ask, or "pm" or "ceo"'
          ),
        message: z.string().describe('The question'),
      }),
      outputSchema: z.object({
        response: z.string(),
      }),
      execute: async ({ workerId, message: text }) => {
        if (
          this.teamMembers.length > 0 &&
          workerId !== 'ceo' &&
          workerId !== 'pm' &&
          !workerId.startsWith('pm:')
        ) {
          const bare = workerId.replace(/^worker:/, '');
          const known = this.teamMembers.some(
            m => m.id === bare || m.position === bare || m.name === bare
          );
          if (!known) {
            return {
              response: `Error: Worker or position '${workerId}' not found in your team. Your team members are: ${this.teamMembers.map(m => `${m.name} (${m.position})`).join(', ')}.`,
            };
          }
        }

        const to = await this.pickRecipient(workerId);
        // A second question before the first is answered only adds noise
        const open = [
          ...(await this.db.waits()),
          ...(this.currentTurn?.asked ?? []),
        ].find(wait => wait.peer === to);
        if (open !== undefined) {
          return {
            response: `You already asked ${to} (message ${open.requestId}) and its reply will wake you. Don't ask again: end your turn, or go on with other work.`,
          };
        }
        const requestId = await this.post({
          to,
          intent: 'request',
          // Not 'Question': that is a question for the user (ask_user)
          subject: `Question from ${this.config.name}`,
          markdown: text,
        });
        this.currentTurn?.asked.push({ requestId, peer: to });
        Logger.info(`Worker ${this.config.name} asked ${to}`, { requestId });

        return {
          response: `Question sent to ${to} as message ${requestId}. End your turn now with a short note of where you are; the reply will come in a later turn.`,
        };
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
        const toAddress = workerId === 'ceo' ? 'ceo' : this.addressOf(workerId);
        const said = text.replace(/\s+/g, ' ').trim();
        if (this.lastNotes.get(toAddress) === said) {
          throw new AIOfficeError(
            `You already sent ${workerId} exactly this. Don't repeat it: they are told about task changes by the board.`
          );
        }
        this.lastNotes.set(toAddress, said);

        await this.post({
          to: toAddress,
          intent: 'inform',
          subject: 'Note',
          markdown: text,
        });

        return { success: true };
      },
    });
  }

  /**
   * The board news among `ids` whose task still waits for a decision. Marked
   * handled, a manager that answered without deciding would never see the
   * task again, and the project would stall.
   */
  private async undecided(
    ids: readonly string[]
  ): Promise<Map<string, Decision>> {
    const turn = this.currentTurn;
    const projectId = this.config.current_project;
    const waiting = new Map<string, Decision>();
    if (turn === null || this.board === undefined || projectId === undefined) {
      return waiting;
    }
    const asked = ids.filter(id => turn.submissions.has(id));
    if (asked.length === 0) return waiting;
    const status = new Map(
      (await this.board.list(projectId)).map(task => [task.id, task.status])
    );
    for (const id of asked) {
      const decision = turn.submissions.get(id)!;
      if (status.get(decision.taskId) === decision.waitsIn) {
        waiting.set(id, decision);
      }
    }
    return waiting;
  }

  /**
   * The turn waits for no answer, and tasks of this worker are still open:
   * its own task, and any it started in this turn or before. Nothing would
   * wake the worker for them again, so the board hands them back.
   */
  private async carryOn(
    task: StoredMessage | undefined,
    state: TurnState
  ): Promise<void> {
    const projectId = this.config.current_project;
    if (
      state.asked.length > 0 ||
      this.board === undefined ||
      projectId === undefined
    ) {
      return;
    }
    const board = this.board;
    const actor = { workerId: this.config.id, projectId };
    const own = task?.metadata?.['taskId'];
    const warn = (what: string, error: unknown) =>
      Logger.warn(`Worker ${this.config.name}: could not carry on ${what}`, {
        error: error instanceof Error ? error.message : String(error),
      });
    let started: string[];
    try {
      started = (await board.mine(actor))
        .filter(t => t.status === 'in_progress')
        .map(t => t.id);
    } catch (error) {
      warn('its tasks', error);
      started = [];
    }
    const ids = new Set([
      ...(typeof own === 'string' ? [own] : []),
      ...started,
    ]);
    // One task that can't carry on doesn't keep the others from it
    for (const taskId of ids) {
      await board.carryOn(actor, taskId).catch((error: unknown) => {
        warn(taskId, error);
      });
    }
  }

  /** A message is dealt with: by this turn, or else in the store. */
  private async markDealtWith(messageId: string): Promise<void> {
    const turn = this.currentTurn;
    if ((await this.undecided([messageId])).size > 0) return;
    if (
      turn !== null &&
      (turn.mail.has(messageId) || turn.taskId === messageId)
    ) {
      turn.handled.add(messageId);
    } else {
      await this.db.updateInboxMessageStatus(messageId, 'completed');
    }
  }

  /**
   * Create respond tool
   */
  private createRespondTool() {
    return createTool({
      id: 'respond',
      description:
        'Respond to a specific message from your inbox. A reply needs no answer.',
      inputSchema: z.object({
        messageId: z
          .string()
          .describe(
            'The message ID from your inbox (e.g. 7bd2f35f), not a worker or task ID'
          ),
        response: z.string().min(1).describe('Your response message'),
      }),
      outputSchema: z.object({
        success: z.boolean(),
        message: z.string(),
      }),
      execute: async ({ messageId: ref, response }) => {
        const turn = this.currentTurn;
        // The turn's own mail first: a short id an older message shares
        // still names the one in front of the model
        const inTurn =
          turn === null
            ? undefined
            : resolveRef(
                [
                  ...turn.mail,
                  ...(turn.taskId === undefined ? [] : [turn.taskId]),
                ],
                ref
              );
        const originalMessage = await this.db.received(inTurn ?? ref);

        if (!originalMessage) {
          throw new Error(`Message ${ref} not found in inbox`);
        }
        const messageId = originalMessage.id;
        // Thanks for thanks: replies to replies loop between two agents. Not
        // an error, which costs a step to recover from: it is dealt with.
        if (originalMessage.intent === 'response') {
          await this.markDealtWith(messageId);
          return {
            success: true,
            message: `Not sent: message ${ref} is itself a reply and needs no answer. It is marked handled.`,
          };
        }

        // A submission is answered by deciding on its task; a reply leaves
        // the worker unable to hand it in again
        const waiting = await this.undecided([messageId]);
        if (waiting.size > 0) {
          const decision = [...waiting.values()][0]!;
          throw new AIOfficeError(
            decision.waitsIn === 'review'
              ? `Not sent: answer a submission by deciding on ${decision.taskId}. Accept it with task_update status 'done', or send it back with status 'ready' and your feedback as the note, which reaches its owner.`
              : `Not sent: answer a blocked task by deciding on it. ${howToDecide(decision)}`
          );
        }

        Logger.info(`Worker ${this.config.name} is responding to ${messageId}`);

        await this.post({
          to: originalMessage.from,
          intent: 'response',
          subject: `Re: ${originalMessage.subject}`,
          markdown: response,
          replyTo: messageId,
          projectId: originalMessage.projectId,
        });

        turn?.responded.add(messageId);
        await this.markDealtWith(messageId);

        return {
          success: true,
          message: 'Response sent successfully',
        };
      },
    });
  }

  /**
   * Create write_note tool: long-term memory outside the prompt, in
   * `.ai-office/notes/<worker>.md` (indexed with the project's wiki).
   */
  private createWriteNoteTool() {
    return createTool({
      id: 'write_note',
      description:
        'Save a note to your long-term notes file (.ai-office/notes/<your worker id>.md in the project). Use it for facts and decisions you will need later; your conversation history is summarised and trimmed over time.',
      inputSchema: z.object({
        note: z.string().min(1).describe('The note, in markdown'),
      }),
      outputSchema: z.object({
        path: z.string(),
      }),
      execute: async ({ note }) => {
        const root = this.config.root_directory;
        const rel = notesPath(this.config.id);
        // Code in the sandbox can't write here, but the folder may predate
        // that: never follow a link out of the project
        const file = resolveInside(root, rel);
        const entry = `\n## ${new Date().toISOString()}\n\n${note.trim()}\n`;
        assertWriteAllowed(
          root,
          file,
          Buffer.byteLength(entry) +
            (fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0),
          undefined
        );
        writeFileGuarded(root, file, entry, { append: true });
        return { path: rel };
      },
    });
  }

  /**
   * Create mark_handled tool
   */
  private createMarkHandledTool() {
    return createTool({
      id: 'mark_handled',
      description:
        'Mark messages from your inbox digest as handled. Messages you leave unmarked come back in a later turn.',
      inputSchema: z.object({
        messageIds: z
          .array(z.string())
          .describe('IDs of the messages you have dealt with'),
      }),
      outputSchema: z.object({
        handled: z.array(z.string()),
        unknown: z.array(z.string()),
        note: z.string().optional(),
      }),
      execute: async ({ messageIds: refs }) => {
        const turn = this.currentTurn;
        if (turn === null) return { handled: [], unknown: refs };
        turn.marked = true;
        const ids = new Map(refs.map(ref => [ref, resolveRef(turn.mail, ref)]));
        const known = [...ids.values()].filter(
          (id): id is string => id !== undefined
        );
        const waiting = await this.undecided(known);
        const handled = known.filter(id => !waiting.has(id));
        for (const id of handled) turn.handled.add(id);
        return {
          handled: handled.map(shortId),
          unknown: refs.filter(ref => ids.get(ref) === undefined),
          ...(waiting.size === 0 ? {} : { note: decideNote(waiting) }),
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
        'Submit the completed project plan for user approval. Use this when the Plan section of the project document is ready.',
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

        await this.post({
          to: 'ceo',
          intent: 'request',
          subject: 'Submit Plan',
          markdown: `I have completed the project plan. Summary: ${planSummary}. Please review it for approval.`,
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
        'Ask the user a question when you need clarification or approval that you cannot decide yourself. You can have one question open at a time; the answer will appear in your inbox.',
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

        // One question at a time: a small model rewords the one it asked
        // and sends it again while the user hasn't answered yet
        const open = (await this.db.openQuestions())[0];
        if (open !== undefined) {
          return {
            success: false,
            message: `Not sent: the user hasn't answered your question ${shortId(open.id)} yet ("${clip(open.markdown, 80)}"). The answer will reach your inbox. Until then, decide what you can yourself, or end your turn.`,
          };
        }

        this.askedQuestions.add(normalizedQuestion);

        await this.post({
          to: 'ceo',
          intent: 'request',
          subject: 'Question',
          markdown: question,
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
   * Stop serving this worker without changing its state: the office is
   * stopping, and rebuilds it from the store when it starts again.
   */
  async unload(graceMs = TERMINATE_GRACE_MS): Promise<void> {
    if (this.terminated) return;
    this.terminated = true;
    await this.interruptTurn('office stopping', graceMs);
    await this.stopTurns(graceMs);
    await this.context?.idle();
    this.unregister();
  }

  private unregister(): void {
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
  }

  /**
   * Terminate the worker
   */
  async terminate(): Promise<void> {
    if (this.terminated) return;
    this.terminated = true;
    // Stop the running turn; its tools refuse to act from now on
    await this.interruptTurn('worker terminated', TERMINATE_GRACE_MS);
    await this.stopTurns(TERMINATE_GRACE_MS);
    // Nothing will wake it any more: drop its waits and their timeouts
    await this.db.clearWaits();
    await this.setState('terminate');
    this.record({
      type: 'worker.terminated',
      ...this.eventScope(),
      data: { name: this.config.name },
    });

    this.unregister();

    await this.db.close();
    await this.onTerminated?.(this.config.id);

    /**
     * Notify about termination
     */
    await this.post({
      to: 'ceo',
      intent: 'notification',
      subject: 'Worker Terminated',
      markdown: `Worker ${this.config.name} (${this.config.id}) has terminated.`,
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

/**
 * The conversation a turn belongs to. Work for a project shares one
 * conversation per worker (`project:<id>`): its tasks, the questions and
 * answers about them and the notes from teammates. Work outside a project
 * goes by its task's thread, and mail outside a project by `inbox`.
 */
function conversationThread(turn: Turn): string {
  if (turn.task !== undefined) {
    return turn.task.projectId === undefined
      ? turn.task.threadId
      : `project:${turn.task.projectId}`;
  }
  const projects = new Set(turn.mail.map(m => m.projectId));
  const [project] = projects;
  return projects.size === 1 && project !== undefined
    ? `project:${project}`
    : 'inbox';
}

/**
 * What a control message asks for. Only the CEO and the user may control a
 * worker.
 */
function controlOf(
  message: Message
): 'pause' | 'resume' | 'terminate' | undefined {
  if (message.from !== 'ceo' && message.from !== 'user') return undefined;
  if (message.lane !== 'control' && message.subject !== 'terminate') {
    return undefined;
  }
  const { subject } = message;
  return subject === 'pause' || subject === 'resume' || subject === 'terminate'
    ? subject
    : undefined;
}

/** The template's variables with their defaults, then configured values. */
function promptVariablesOf(
  position: PositionConfig,
  configured: Record<string, Record<string, string>> | undefined
): Record<string, string> {
  const defaults = Object.fromEntries(
    (position.variables ?? []).map(v => [v.name, v.default ?? ''])
  );
  return { ...defaults, ...configured?.[position.id] };
}

/** Who in the team a worker turns to. */
function teamInstructions(config: WorkerConfig): string {
  if (config.current_project === undefined || isProjectManager(config)) {
    return '';
  }
  return `
- Report on your tasks with task_start, task_block and task_submit; task_list_mine shows them.
- Your project manager answers questions about scope and priorities: send them to 'pm'. Ask peers technical questions directly. Don't ask the CEO.
`;
}

/** The tokens a loop's finished steps used. */
function tokensOf(steps: readonly unknown[]): number {
  let total = 0;
  for (const step of steps) {
    const { inputTokens, outputTokens } = usageOf(step);
    total += (inputTokens ?? 0) + (outputTokens ?? 0);
  }
  return total;
}

/** The model refused the prompt as too long for its context window. */
function isContextTooLong(error: unknown): boolean {
  return (
    error instanceof ModelCallError &&
    error.failure.reason === 'context_too_long'
  );
}

/** `text` on one line, cut to `max` characters. */
function clip(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}

/** The line that names a task message in its prompt, and the board's task. */
function taskMarker(task: StoredMessage): string {
  const boardTask = task.metadata?.['taskId'];
  return [
    `- Message ID: ${shortId(task.id)}`,
    ...(typeof boardTask === 'string' ? [`- Task: ${boardTask}`] : []),
  ].join('\n');
}

/** Where a worker's notes live: one file per worker, by its unique id. */
function notesPath(workerId: string): string {
  const slug =
    workerId
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'worker';
  return `.ai-office/notes/${slug}.md`;
}

/** How long terminating waits for a running turn to finish. */
const TERMINATE_GRACE_MS = 30_000;

/** The prompt for a task message. */
function taskPrompt(task: StoredMessage): string {
  const payload = task.metadata?.['payload'] as
    { task?: string; description?: string } | null | undefined;
  const body =
    task.metadata?.['internal'] === true
      ? (payload?.task ?? payload?.description ?? JSON.stringify(payload))
      : task.markdown;
  return [
    `## Task: ${task.subject}`,
    taskMarker(task),
    `- From: ${task.from}`,
    ...retryNote(task),
    '',
    body,
  ].join('\n');
}
