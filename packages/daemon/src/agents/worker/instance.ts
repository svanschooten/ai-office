import { newId } from '@svanschooten/ai-office-core/ids';
import { type ModelRef } from '@svanschooten/ai-office-core/config/model-choice';
import {
  InvalidTransition,
  WorkerEvent,
} from '@svanschooten/ai-office-core/lifecycle';
import { z } from 'zod';
import {
  DEFAULT_MESSAGE_STEPS,
  DEFAULT_TASK_STEPS,
  WorkerSchema,
  PositionSchema,
} from '@svanschooten/ai-office-core/config/schemas';
import { WorkerStore } from '../../store/worker-store';
import type { DocSearch } from '../../tools/builtin/wikiTools';
import { policyFromWorkspace } from '@svanschooten/ai-office-core/fs-guard';
import { ToolId } from '@svanschooten/ai-office-core/tool-catalog';
import {
  EXECUTION_TOOL_IDS,
  WEB_TOOL_IDS,
  ExecutionContext,
  ToolContext,
  WorkerTool,
  buildTools,
  validatePositionTools,
} from '../../tools/registry';
import { createConnectionTool } from '../../tools/connection-tools';
import type {
  ConnectionAccess,
  ConnectionUser,
  OutsideAccess,
} from '../../runtime/connections';
import type { WebPolicy } from '../../tools/web-guard';
import type { WebSearcher } from '../../tools/web-search';
import { withYes } from '../../runtime/execution/own-network';
import type { ExecutionService } from '../../runtime/execution/service';
import {
  AgentMessage,
  Project,
  WorkerStatus,
} from '@svanschooten/ai-office-core/types';
import {
  MessageBus,
  Address,
  Message,
} from '@svanschooten/ai-office-core/message-bus';
import type { StoredMessage } from '@svanschooten/ai-office-core/message';
import { BaseAgent, EventScope } from '../base-agent';
import {
  Turn,
  TurnOptions,
  TurnResult,
  TurnRunner,
} from '../../runtime/turn-runner';
import type { Scheduler, TurnWaitReason } from '../../runtime/scheduler';
import type { MessageIntent } from '@svanschooten/ai-office-core/message';
import { mailDigest, urgentNote } from '../../runtime/turn-input';
import { BudgetExhaustedError } from '../../runtime/budget-service';
import { TurnInterrupted } from '../../runtime/interrupts';
import {
  ConversationContext,
  DEFAULT_MAX_SUMMARY_CHARS,
  type ContextMessage,
} from '../../runtime/conversation-context';
import {
  canonicalJson,
  type EventSink,
} from '@svanschooten/ai-office-core/events';
import type { ModelResolver } from '../../runtime/backends/backend-service';
import type { Embedder } from '../../runtime/embedding-service';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { isProjectManager, roleOf } from '@svanschooten/ai-office-core/roles';
import type { ProjectOversight } from '@svanschooten/ai-office-core/services';
import {
  checkClaims,
  claimNote,
  claimsTooMuch,
  lostActions,
  lostNote,
} from './claims';
import { createManagerTools } from './manager-tools';
import { createTaskTools } from './task-tools';
import { jobTools, phaseTools } from './phase-tools';
import { TurnNotes } from '../turn-notes';
import type { MessageRenderer } from '@svanschooten/ai-office-core/message-templates';
import { builtinMessageTemplates } from '@svanschooten/ai-office-core/config/message-templates';
import type {
  CommandOutcome,
  RunAgain,
  TaskActor,
  TaskBoard,
} from '@svanschooten/ai-office-core/tasks';
import { nonEmpty } from '@svanschooten/ai-office-core/text';
import { withinRule } from '@svanschooten/ai-office-core/text-rule';
import { TurnLedger } from './turn-ledger';
import {
  createMessagingTools,
  type MessagingToolsContext,
} from './messaging-tools';
import {
  answerMetadata,
  describeAction,
  isAction,
  runOf,
} from './turn-actions';
import { newMarkId } from '@svanschooten/ai-office-core/external-content';
import type { Playbook } from '@svanschooten/ai-office-core/config/playbooks';
import { createReadPlaybookTool } from './playbook-tools';
import {
  rememberMark,
  wrapTools,
  type ToolWrapperContext,
} from './tool-wrapper';
import { WorkerChanges, type WorkerSetup } from './changes';
import {
  boardTaskOf,
  conversationThread,
  instructionsFor,
  objectiveOf,
  taskMarker,
  taskPrompt,
  textOf,
} from './prompt';
import { Summarizer } from './summarizer';
import {
  isContextTooLong,
  isLastStep,
  limitTokensOf,
  tokensOf,
} from './turn-limits';
import { UnfinishedWork } from './unfinished';
import {
  REMIND_TO_COMPLETE,
  REMIND_TO_SUBMIT_PLAN,
  remindToDecide,
  submissionsIn,
  type TurnState,
} from './turn-state';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

/**
 * Type for worker configuration
 */
type WorkerConfig = z.infer<typeof WorkerSchema>;

/**
 * Type for position configuration
 */
type PositionConfig = z.infer<typeof PositionSchema>;

/** An idle worker stays, leaves for good, or rests until it is needed. */
export type IdleChoice = 'stay' | 'leave' | 'rest';

/** What a worker needs from the office. */
export interface WorkerDeps {
  /** What the CEO calls now. */
  ceoModel?: (() => ModelRef) | undefined;
  /** False in an office from before 0.9.0, where summaries don't follow it. */
  followsCeo?: (() => boolean) | undefined;
  messageBus: MessageBus;
  models: ModelResolver;
  embeddings: Embedder;
  docs: DocSearch;
  /** Where events are recorded; defaults to nowhere. */
  events?: EventSink | undefined;
  /** Sandbox for execution tools; without it they are disabled. */
  execution?: ExecutionService | undefined;
  web?: WebPolicy | undefined;
  /** What `web_search` asks; follows the settings by itself. */
  search?: WebSearcher | undefined;
  /** Tools of the connections its project has, and whether it has the web. */
  connections?: ConnectionAccess | undefined;
  /** Gives workers their turns; a worker without one schedules itself. */
  scheduler?: Scheduler | undefined;
  /** Called when the worker has terminated. */
  onTerminated?: ((workerId: string) => unknown) | undefined;
  /** What becomes of a worker that was idle for long; it leaves when unset. */
  whenIdle?: ((config: WorkerConfig) => IdleChoice) | undefined;
  /** It rests: kept, but not served until its project goes on. */
  onResting?: ((workerId: string, projectId: string) => void) | undefined;
  /** What a project manager asks the office to do. */
  oversight?: ProjectOversight | undefined;
  /** Message templates; the package's alone when omitted. */
  messageTemplates?: MessageRenderer | undefined;
  /** The project's task board. */
  board?: TaskBoard | undefined;
  /** A project by id: a worker's prompt carries its objective. */
  project?: ((id: string) => Promise<Project | undefined>) | undefined;
  /** What the office remembers of the user, for the agents of a project. */
  memory?: ((projectId: string) => Promise<string>) | undefined;
  /** Keeps the template versions workers are pinned to. */
  templates?:
    | { save(version: string, config: PositionConfig): Promise<void> }
    | undefined;
  /** Keeps the playbook versions workers are pinned to (ADR-023). */
  playbooks?:
    { get(version: string): Promise<Playbook | undefined> } | undefined;
  /** Configured variable values per position. */
  variableDefaults?: Record<string, Record<string, string>> | undefined;
  /** How turns lease, batch and retry messages. */
  turns?: Partial<TurnOptions> | undefined;
  /** How the prompt context is kept small. */
  context?: ContextSettings | undefined;
}

/** The office settings a hired worker follows when they change (ADR-027). */
export type LiveSettings = Pick<
  WorkerDeps,
  'web' | 'variableDefaults' | 'turns' | 'context'
>;

/** From the `context` config section. */
export interface ContextSettings {
  /** A cheaper model for summaries; the worker's own model otherwise. */
  summaryBackend?: string | undefined;
  summaryModel?: string | undefined;
  maxSummaryChars?: number | undefined;
  /** A history entry is cut to this length in the prompt. */
  maxEntryChars?: number | undefined;
}

/**
 * Worker Instance class
 *
 * Represents a spawned worker agent with its own database,
 * position configuration, and connection to the message bus.
 */
export class WorkerInstance extends BaseAgent {
  /** What it works from now. */
  private readonly now: WorkerSetup;
  private readonly changes: WorkerChanges;
  private readonly unfinished: UnfinishedWork;
  private readonly summarizer: Summarizer;
  private db: WorkerStore;
  private messageBus: MessageBus;
  private terminated = false;
  private messageHandler = this.handleIncomingMessage.bind(this);
  private teamMembers: Array<{ id: string; name: string; position: string }> =
    [];
  private askedQuestions: Set<string> = new Set();
  private execution: ExecutionService | undefined;
  private readonly search: WebSearcher | undefined;
  private readonly connections: ConnectionAccess | undefined;
  /** The connection of each tool it was built with that is of one. */
  private connectionTools = new Map<string, string>();
  private embeddings: Embedder;
  private docs: DocSearch;
  private turnOptions: Partial<TurnOptions> | undefined;
  private context: ConversationContext | null = null;
  private currentTurn: TurnState | null = null;
  /** The projects of what the running turn was given to read. */
  private readonly turnProjects = new Set<string>();
  /** What the running turn was given that this worker may not read. */
  private readonly unread = new Set<string>();
  /** How many tools have run, to tell whether a model call had effects. */
  private toolRuns = 0;
  private runningTools = new Set<Promise<unknown>>();
  /** The ids of the marks this worker was given, in results and mail. */
  private readonly marks = new Set<string>();
  /** The last note sent to each address, to refuse saying it again. */
  private readonly lastNotes = new Map<string, string>();
  /** What this turn's tools did with files. */
  private ledger = new TurnLedger(undefined);
  private onTerminated: WorkerDeps['onTerminated'];
  private whenIdle: WorkerDeps['whenIdle'];
  private onResting: WorkerDeps['onResting'];
  private oversight: WorkerDeps['oversight'];
  private board: WorkerDeps['board'];
  /**
   * Makes a tool that runs a command as `execute_command` does, but never with
   * a network, in the folder the project is in by then.
   */
  private rerunTool: (() => WorkerTool | undefined) | undefined;
  private readonly project: WorkerDeps['project'];
  private messageTemplates: MessageRenderer;
  /** The tools the model agent was built with, by name. */
  private toolNames: string[] = [];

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
    this.now = {
      config,
      position,
      playbooks: [],
      playbookPins: undefined,
      web: deps.web,
      variableDefaults: deps.variableDefaults,
      contextSettings: deps.context ?? {},
      memory: '',
    };
    this.onTerminated = deps.onTerminated;
    this.whenIdle = deps.whenIdle;
    this.onResting = deps.onResting;
    this.oversight = deps.oversight;
    this.board = deps.board;
    this.project = deps.project;
    this.messageTemplates = deps.messageTemplates ?? builtinMessageTemplates();
    this.turnOptions = deps.turns;
    this.db = db;
    this.messageBus = deps.messageBus;
    this.execution = deps.execution;
    this.search = deps.search;
    this.connections = deps.connections;
    this.embeddings = deps.embeddings;
    this.docs = deps.docs;
    this.changes = new WorkerChanges(this.now, {
      terminated: () => this.terminated,
      outside: async () => canonicalJson(await this.outside()),
      buildAgent: toolIds => this.buildAgent(toolIds),
      renewContext: async () => {
        await this.context?.idle();
        this.context = this.createContext();
      },
      saveConfig: () => this.db.updateState(this.config.id, {}, this.config),
      post: fields => this.post(fields),
      templates: deps.templates,
      playbookStore: deps.playbooks,
      memory: deps.memory,
      messageTemplates: () => this.messageTemplates,
    });
    this.unfinished = new UnfinishedWork({
      config: () => this.config,
      turn: () => this.currentTurn,
      board: () => this.board,
      oversight: () => this.oversight,
      db: this.db,
      waitingCalls: async () =>
        (await this.connections?.waitingCalls(this.config.id)) ?? [],
    });
    this.summarizer = new Summarizer({
      config: () => this.config,
      settings: () => this.now.contextSettings,
      isLocal: (backend, model) =>
        this.scheduler.textRules.allows('local', backend, model),
      follows: () =>
        deps.followsCeo?.() === false ? undefined : deps.ceoModel?.(),
      models: (backend, model) => this.models(backend, model),
      callModel: (call, options) => this.callModel(call, options),
      mayUse: (backend, model) =>
        this.scheduler.textRules.mayUse(
          this.config.current_project,
          backend,
          model
        ),
      beforeStep: this.beforeStep,
      maxTokensPerCall: backend =>
        this.scheduler.backends.for(backend).maxTokensPerCall,
    });
  }

  private get config(): WorkerConfig {
    return this.now.config;
  }

  private get position(): PositionConfig {
    return this.now.position;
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

    if (nonEmpty(this.config.current_project) !== undefined) {
      this.messageBus.register(
        `project:${this.config.current_project}` as Address,
        this.messageHandler
      );
    }

    this.now.playbookPins = this.config.playbook_versions;
    this.now.playbooks = await this.changes.loadPlaybooks(
      this.position,
      this.now.playbookPins
    );
    await this.changes.build(toolIds);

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

  /** What the messaging tools ask of this worker. */
  private messagingContext(): MessagingToolsContext {
    return {
      config: () => this.config,
      turn: () => this.currentTurn,
      teamMembers: () => this.teamMembers,
      post: fields => this.post(fields),
      pickRecipient: target => this.pickRecipient(target),
      addressOf: target => this.addressOf(target),
      waits: () => this.db.waits(),
      openQuestions: () => this.db.openQuestions(),
      received: id => this.db.received(id),
      undecided: ids => this.unfinished.undecided(ids),
      markDealtWith: id => this.markDealtWith(id),
      lastNotes: this.lastNotes,
      askedQuestions: this.askedQuestions,
    };
  }

  /** A new id to mark outside text with, remembered for the tool wrapper. */
  private newMark(): string {
    const id = newMarkId();
    rememberMark(this.marks, id);
    return id;
  }

  /** What the tool wrapper asks of this worker. */
  private toolWrapperContext(): ToolWrapperContext {
    return {
      name: () => this.config.name,
      marks: this.marks,
      terminated: () => this.terminated,
      signal: () => this.turnSignal,
      checkWrite: (file, rewrite) =>
        this.turnLedger().checkWrite(file, rewrite),
      noteFile: (toolId, file, rewrite) => this.noteFile(toolId, file, rewrite),
      started: () => {
        this.toolRuns++;
      },
      track: run => {
        this.runningTools.add(run);
        return this.offTheClock(run).finally(() =>
          this.runningTools.delete(run)
        );
      },
      succeeded: async (toolId, args, result) => {
        this.currentTurn?.ran.add(toolId);
        this.currentTurn?.lost.delete(toolId);
        if (isAction(toolId, args)) {
          this.currentTurn?.actions.push(describeAction(toolId, args, result));
        }
        const run = runOf(toolId, args, result);
        if (run !== undefined) {
          await this.tellBoard('a command', (board, actor) =>
            board.noteRun(actor, run, this.runsAgain(toolId, args))
          );
        }
      },
      lost: toolIds => {
        Logger.warn(
          `Worker ${this.config.name}: calls written inside another did not run`,
          { tools: toolIds }
        );
        for (const id of toolIds) this.currentTurn?.lost.add(id);
      },
      connectionOf: toolId => this.connectionTools.get(toolId),
      goesOut: async (toolId, args) => {
        const { url, query } = (args ?? {}) as Record<string, unknown>;
        if (toolId === 'web_browse') {
          await this.connections?.web(
            this.connectionUser(),
            'browse',
            String(url)
          );
        } else if (toolId === 'web_search') {
          await this.connections?.web(
            this.connectionUser(),
            'search',
            String(query)
          );
        }
      },
      recordCall: data =>
        this.record({ type: 'tool.call', ...this.eventScope(), data }),
    };
  }

  /**
   * How to run a command once more, for the board. Not a script: the board
   * shows a command, and a manager can't tell what a script was for.
   */
  private runsAgain(toolId: string, args: unknown): RunAgain | undefined {
    if (toolId !== 'execute_command' || this.rerunTool === undefined) {
      return undefined;
    }
    const offline =
      (this.position.execution?.network ??
        this.execution?.config.network ??
        'none') !== 'none';
    return async signal => {
      const execute = this.rerunTool?.()?.execute as
        | ((
            args: unknown,
            context: { abortSignal?: AbortSignal | undefined }
          ) => Promise<CommandOutcome>)
        | undefined;
      if (execute === undefined) {
        throw new Error(`${this.config.name} can't run commands any more`);
      }
      const ended = await execute(args, { abortSignal: signal });
      return offline ? { ...ended, offline } : ended;
    };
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
    await this.tellBoard('a write', (board, actor) =>
      board.noteWrite(actor, TurnLedger.key(file))
    );
  }

  /** Note something on the board for the task this worker is on. */
  private async tellBoard(
    what: string,
    note: (board: TaskBoard, actor: TaskActor) => Promise<void>
  ): Promise<void> {
    const projectId = this.config.current_project;
    if (this.board === undefined || projectId === undefined) return;
    try {
      await note(this.board, { workerId: this.config.id, projectId });
    } catch (error) {
      // Only a hint for a review depends on it
      Logger.warn(`Worker ${this.config.name}: could not note ${what}`, {
        error: errorMessage(error),
      });
    }
  }

  /** The model agent, with the position's prompt and only its tools. */
  private async buildAgent(toolIds: readonly ToolId[]): Promise<void> {
    /**
     * Resolve Mastra agent
     */
    const fsPolicy = policyFromWorkspace(this.position.workspace);

    // Only the tools this position is allowed to use (plus the always-granted
    // communication tools) are built and shown to the model.
    // Execution tools are dropped when there is no sandbox runner.
    const { tools: offered, web } = await this.outside();
    const sandbox = await this.resolveExecution(toolIds);
    const execution =
      sandbox === undefined || web
        ? sandbox
        : { ...sandbox, network: 'none' as const };
    const granted: readonly ToolId[] =
      this.now.playbooks.length > 0 && !toolIds.includes('read_playbook')
        ? [...toolIds, 'read_playbook']
        : toolIds;
    const builtIds = granted.filter(
      id =>
        (execution !== undefined || !EXECUTION_TOOL_IDS.includes(id)) &&
        (web || !WEB_TOOL_IDS.includes(id))
    );
    const toolContext: ToolContext = {
      workerId: this.config.id,
      rootDirectory: this.config.root_directory,
      fsPolicy,
      execution,
      images: {
        // As it is now: the worker or the backend's settings may change
        model: () => {
          const { backend, model } = this.config;
          const { seesImages } = this.models(backend, model);
          return seesImages === true ? undefined : `${model} on ${backend}`;
        },
        show: () => this.turnLedger().showImage(),
      },
      web: this.now.web,
      search: this.search,
      embeddings: this.embeddings,
      docs: this.docs,
      settings: this.position.tools ?? {},
      workerTools: {
        ...createMessagingTools(this.messagingContext()),
        read_playbook: () => createReadPlaybookTool(() => this.now.playbooks),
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
          sentBack: () => this.turnLedger().allowRewrites(),
          waitingCalls: async () =>
            (await this.connections?.waitingCalls(this.config.id)) ?? [],
        }),
      },
    };
    const rawTools = buildTools(builtIds, toolContext);
    // Nobody asked for the second run: it reaches nothing outside the project
    this.rerunTool =
      execution && builtIds.includes('execute_command')
        ? () =>
            buildTools(['execute_command'], {
              ...toolContext,
              rootDirectory: this.config.root_directory,
              execution: { ...execution, network: 'none' },
            })['execute_command']
        : undefined;

    // Wrap tools with logging
    this.connectionTools = new Map(offered.map(t => [t.id, t.connection]));
    const wrappedTools = wrapTools(
      {
        ...rawTools,
        ...Object.fromEntries(
          offered.map(tool => [
            tool.id,
            createConnectionTool(tool, async (args, signal) =>
              this.connections!.call(
                {
                  ...this.connectionUser(),
                  taskId: await this.unfinished.currentTask(),
                },
                tool.id,
                args,
                signal
              )
            ),
          ])
        ),
      },
      this.toolWrapperContext()
    );

    this.setupMastraAgent({
      id: this.config.id,
      name: this.config.name,
      instructions: instructionsFor(
        this.config,
        this.position,
        this.now.variableDefaults,
        this.now.playbooks,
        await this.objective(),
        await this.worksAlone(),
        this.now.memory
      ),
      model: {
        backend: this.config.backend,
        id: this.config.model,
      },
      tools: wrappedTools,
    });
    this.toolNames = Object.keys(wrappedTools);
  }

  private connectionUser(): ConnectionUser {
    return {
      workerId: this.config.id,
      projectId: this.config.current_project,
      position: this.config.position,
      manager: isProjectManager(this.config),
    };
  }

  /** What it has from connections, and whether it may use the web. */
  private async outside(): Promise<OutsideAccess> {
    return (
      (await this.connections?.access(this.connectionUser())) ?? {
        tools: [],
        web: true,
      }
    );
  }

  /** Whether it does a small job, without a team or a manager. */
  private async worksAlone(): Promise<boolean> {
    const id = this.config.current_project;
    if (id === undefined) return false;
    try {
      return (await this.project?.(id))?.kind === 'job';
    } catch {
      // Logged for the objective, which needs the same
      return false;
    }
  }

  /** What its project is for; a manager has that from its kick-off. */
  private async objective(): Promise<string | undefined> {
    const id = this.config.current_project;
    if (id === undefined || isProjectManager(this.config)) return undefined;
    try {
      return objectiveOf(await this.project?.(id));
    } catch (error) {
      Logger.warn('Could not read the project for a worker prompt', {
        projectId: id,
        error: errorMessage(error),
      });
      return undefined;
    }
  }

  /**
   * The tools a project manager is offered in its project's phase and the
   * worker of a small job, or undefined for all of them.
   */
  private async toolsForPhase(
    projectId: string | undefined
  ): Promise<string[] | undefined> {
    if (projectId === undefined) return undefined;
    try {
      const project = await this.project?.(projectId);
      if (project?.kind === 'job') return jobTools(this.toolNames);
      if (!isProjectManager(this.config)) return undefined;
      const checkpoints = this.board?.checkpoints;
      return phaseTools(this.toolNames, project?.status, {
        propose:
          this.config.lead !== false &&
          (checkpoints?.mayPropose(projectId) ?? 0) > 0,
        place: (await checkpoints?.toPlace(projectId)) === true,
      });
    } catch (error) {
      // Offering every tool is safe; a lookup failure shouldn't stop the turn
      Logger.warn(`Worker ${this.config.name}: kept all tools`, {
        error: errorMessage(error),
      });
      return undefined;
    }
  }

  private createContext(): ConversationContext {
    return new ConversationContext(this.db.conversations, {
      maxMessages: this.position.limits?.max_context_messages ?? 50,
      maxSummaryChars:
        this.now.contextSettings.maxSummaryChars ?? DEFAULT_MAX_SUMMARY_CHARS,
      maxEntryChars: this.now.contextSettings.maxEntryChars,
      cacheHistory: this.backendType === 'anthropic',
      project: () => this.config.current_project,
      summarize: (previous, entries) =>
        this.summarizer.summarize(previous, entries),
    });
  }

  /**
   * Call another backend and model from the next turn on, also after a
   * restart. A turn running now finishes on the old one. Throws, changing
   * nothing, when the worker could not call the model.
   */
  async moveTo(backend: string, model: string): Promise<void> {
    this.checkModel({ backend, id: model });
    const { textRules } = this.scheduler;
    textRules.check(
      textRules.ruleOf(this.config.current_project),
      backend,
      model,
      'this'
    );
    const config = { ...this.config, backend, model };
    await this.db.updateState(this.config.id, {}, config);
    this.now.config = config;
    this.moveModel({ backend, id: model });
    // Paused because the old backend failed: the new one may work
    if (this.backendId === backend && this.modelId === model) {
      await this.resumeFromBackendPause();
    }
  }

  protected override modelMoved(): void {
    // The prompt history is cached per backend type: set up again before the
    // next turn, once the old context is done
    this.changes.modelMoved();
  }

  /** Work in another folder from the next turn on. */
  useFolder(folder: string): void {
    this.changes.useFolder(folder);
  }

  /**
   * Work from another version of the template from the next turn on. Its
   * role and the worker's backend and model stay as they are. With
   * `playbooks`, the playbook versions move as well.
   */
  reload(
    position: PositionConfig,
    version: string,
    playbooks?: Record<string, string>
  ): Promise<void> {
    return this.changes.reload(position, version, playbooks);
  }

  /**
   * The office settings changed. How turns lease and retry follows at once,
   * the rest from the next turn.
   */
  applySettings(settings: LiveSettings): void {
    this.turnOptions = settings.turns;
    this.configureTurns(settings.turns);
    this.changes.useSettings(settings);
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

  /** It can't go on, so its project waits for the user. */
  protected override async textRefused(projectId: string): Promise<void> {
    // Refused for a message of another project: only that message waits
    if (projectId !== this.config.current_project) return;
    await this.scheduler.textRules.hold(projectId);
  }

  /** Its own project is in every prompt, whatever the turn is about. */
  protected override readsOf(): readonly string[] {
    const own = this.config.current_project;
    return [...(own === undefined ? [] : [own]), ...this.turnProjects];
  }

  /**
   * Whether this worker may read a message. One of another project was sent
   * before it came here, or by the user: never what a worker there wrote,
   * and the rest only where that project's rule allows this model, and any
   * it gets later: what it read stays in its history, by its own project's rule.
   */
  private mayRead({ from, projectId }: StoredMessage): boolean {
    const { current_project: own, backend, model } = this.config;
    if (projectId === undefined || projectId === own) return true;
    const { textRules } = this.scheduler;
    return (
      !from.startsWith('worker:') &&
      withinRule(textRules.ruleOf(own), textRules.ruleOf(projectId)) &&
      textRules.mayUse(
        projectId,
        this.backendId ?? backend,
        this.modelId ?? model
      )
    );
  }

  /** Those of `messages` it may read; the others are noted as not read. */
  private setAside(messages: readonly StoredMessage[]): StoredMessage[] {
    return messages.filter(m => {
      if (this.mayRead(m)) return true;
      this.unread.add(m.id);
      return false;
    });
  }

  /** The turn without what was set aside. */
  private readable(turn: Turn): Turn {
    const { task } = turn;
    return {
      ...turn,
      task: task !== undefined && this.unread.has(task.id) ? undefined : task,
      mail: turn.mail.filter(m => !this.unread.has(m.id)),
    };
  }

  /** The questions that replies quote, where this worker may read them. */
  private quotes(turn: Turn): Turn['questions'] {
    return Object.fromEntries(
      Object.entries(turn.questions).filter(([, q]) => this.mayRead(q))
    );
  }

  /** Note whose text a call is about to hold, for the check at the call. */
  private noteProjects(
    messages: readonly StoredMessage[],
    questions: Turn['questions']
  ): void {
    for (const m of messages) {
      const quoted = m.replyTo === undefined ? undefined : questions[m.replyTo];
      for (const id of [m.projectId, quoted?.projectId]) {
        if (id !== undefined) this.turnProjects.add(id);
      }
    }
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
  async runTurn(given: Turn): Promise<TurnResult> {
    await this.changes.applyAll();
    if (!this.mastraAgent) {
      throw new Error(`Worker ${this.config.name} is not initialized`);
    }
    this.unread.clear();
    this.setAside([...(given.task ? [given.task] : []), ...given.mail]);
    const turn = this.readable(given);
    /** What it may not read: told to the user, and not tried again. */
    const failed = () =>
      [...this.unread].map(id => ({
        id,
        error: OF_ANOTHER_PROJECT,
        permanent: true,
      }));
    if (
      this.unread.size > 0 &&
      turn.task === undefined &&
      turn.mail.length === 0
    ) {
      return { failed: failed() };
    }
    const task = turn.task;
    const questions = this.quotes(turn);
    this.turnProjects.clear();
    this.noteProjects([...(task ? [task] : []), ...turn.mail], questions);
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
    // One mark for the turn's text from staff workers (ADR-024)
    const mark = this.newMark();
    const prompt = [
      task === undefined
        ? undefined
        : resumed
          ? `## Task (continued): ${task.subject}\n${taskMarker(task)}\n\nThe answers to your questions are below; carry on with this task.`
          : taskPrompt(task, mark),
      turn.mail.length === 0
        ? undefined
        : mailDigest(turn.mail, questions, mark),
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
      boardTask: boardTaskOf(task),
      asked: [],
      mail: new Set(turn.mail.map(m => m.id)),
      submissions: submissionsIn(turn.mail),
      handled: new Set(),
      responded: new Set(),
      marked: false,
      actions: [],
      ran: new Set(),
      lost: new Set(),
      cutShort: false,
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
        this.stepsFor(task),
        () =>
          this.context!.build(this.config.id, thread, prompt, {
            compact: true,
          })
      );

      // A request gets the result as its reply, unless the model replied or
      // the task waits for answers to its own questions
      if (
        task?.intent === 'request' &&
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

      await this.unfinished.carryOn(task, state);
      await this.tellBoard('the end of a turn', (board, actor) =>
        board.recheckBlocked(actor, turn.signal)
      );
      // A submission whose task waits in review, or a block whose task is
      // still blocked, comes back in a later turn
      const undecided = await this.unfinished.undecided([...state.mail]);
      const handled =
        state.marked || undecided.size > 0
          ? [...(state.marked ? state.handled : state.mail)].filter(
              id => !undecided.has(id)
            )
          : undefined;
      return {
        cutShort: state.cutShort,
        asked: state.asked,
        handled,
        failed: failed(),
        ...(await this.unfinished.stopWaking(
          this.readable(given).mail,
          undecided,
          state
        )),
        conversation: {
          workerId: this.config.id,
          threadId: thread,
          entries: [
            { role: 'user', content: [prompt, ...urgent].join('\n\n') },
            // What the turn did is kept beside its answer: tool results
            // are not kept, and without it a later turn does the same again
            {
              role: 'assistant',
              content: response.text,
              metadata: answerMetadata(state.actions),
            },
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

  /** Most steps of a turn, from the position: one on a task, or one that only answers messages. */
  private stepsFor(task: StoredMessage | undefined): number {
    const limits = this.position.limits;
    return task === undefined
      ? (limits?.max_message_steps ?? DEFAULT_MESSAGE_STEPS)
      : (limits?.max_task_steps ?? DEFAULT_TASK_STEPS);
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
    messages: ContextMessage[],
    steps: number,
    shorter: () => Promise<ContextMessage[]>
  ) {
    const urgent: string[] = [];
    const take = async (): Promise<string | undefined> => {
      // What it may not read stays claimed, and is dealt with as the turn ends
      const arrived = this.setAside((await turn.urgent?.()) ?? []);
      if (arrived.length === 0) return undefined;
      for (const m of arrived) {
        state.mail.add(m.id);
        state.handled.add(m.id);
      }
      const questions = this.quotes(turn);
      this.noteProjects(arrived, questions);
      const note = urgentNote(arrived, questions, this.newMark());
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
    // The same for a lead that closes the last task and only says that the
    // project is complete
    let toldToComplete = false;
    // And for a lead that plans the project and doesn't submit the plan
    let toldToSubmitPlan = false;
    let toldToPlace = false;
    // An answer that claims a call that didn't run, or a call that was lost
    // inside another, is asked for once
    let nudged = false;
    // The answer that was asked about, kept if the retry says nothing
    let challenged: string | undefined;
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
        this.summarizeThread(turn);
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
      spent += limitTokensOf(done);
      // Copies of the office's record and calls written as text are taken
      // out: kept, the next turn would copy them again
      const claims = checkClaims(
        response.text,
        this.toolNames,
        state.ran,
        textOf(input)
      );
      const text = claims.text === '' ? (challenged ?? '') : claims.text;
      const answer = text === response.text ? response : { ...response, text };
      if (claimsTooMuch(claims)) {
        Logger.warn(
          `Worker ${this.config.name}: answer claims calls that did not run`,
          { turnId: turn.id, unbacked: claims.unbacked, markup: claims.markup }
        );
        this.record({
          type: 'turn.unbacked_claim',
          ...this.eventScope(),
          data: {
            turnId: turn.id,
            unbacked: claims.unbacked,
            markup: claims.markup,
          },
        });
      }
      // At a ceiling: urgent input waits for the next turn
      if (stepsLeft <= 0 || spent >= (limits?.maxTokens ?? Infinity)) {
        state.cutShort = true;
        return { response: answer, urgent };
      }
      let note = await take();
      if (note === undefined && !nudged && claimsTooMuch(claims)) {
        nudged = true;
        challenged = answer.text;
        note = claimNote(claims);
        urgent.push(note);
      }
      const lost = lostActions(state.lost, this.toolNames);
      if (note === undefined && !nudged && lost.length > 0) {
        nudged = true;
        challenged = answer.text;
        note = lostNote(lost);
        urgent.push(note);
      }
      if (note === undefined && !reminded && state.asked.length === 0) {
        const waiting = await this.unfinished.undecided([...state.mail]);
        if (waiting.size > 0) {
          reminded = true;
          note = remindToDecide(waiting);
          urgent.push(note);
        }
      }
      if (
        note === undefined &&
        !toldToComplete &&
        (await this.unfinished.leftToComplete(state))
      ) {
        toldToComplete = true;
        note = REMIND_TO_COMPLETE;
        urgent.push(note);
      }
      if (
        note === undefined &&
        !toldToSubmitPlan &&
        (await this.unfinished.leftToSubmitPlan(state))
      ) {
        toldToSubmitPlan = true;
        note = REMIND_TO_SUBMIT_PLAN;
        urgent.push(note);
      }
      if (note === undefined && !toldToPlace) {
        note = await this.unfinished.leftToPlace(state);
        if (note !== undefined) {
          toldToPlace = true;
          urgent.push(note);
        }
      }
      if (note === undefined) return { response: answer, urgent };
      input = [
        ...input,
        ...(answer.text.trim() === ''
          ? []
          : [{ role: 'assistant' as const, content: answer.text }]),
        { role: 'user' as const, content: note },
      ];
    }
  }

  /** Waiting for a reply if a question is still open, idle otherwise. */
  async afterTurn(turn: Turn): Promise<void> {
    if (this.terminated) return;
    this.summarizeThread(this.readable(turn));
    await this.rest();
  }

  /** Not another project's thread: a summary goes by the own project's rule. */
  private summarizeThread(turn: Turn): void {
    const thread = conversationThread(turn);
    const own = this.config.current_project;
    if (
      own !== undefined &&
      thread.startsWith('project:') &&
      thread !== `project:${own}`
    ) {
      return;
    }
    this.context?.maybeSummarize(this.config.id, thread);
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
    return !this.terminated && (await this.db.lastStatus()) === 'paused';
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

  /** Shown as `waiting` while its running turn stands still. */
  async setTurnWait(reason: TurnWaitReason | undefined): Promise<void> {
    if (this.terminated) return;
    const state = await this.db.getState(this.config.id);
    const standing =
      state?.status === 'waiting' &&
      ['sandbox', 'room', 'capacity'].includes(state.waitReason ?? '');
    if (reason !== undefined) {
      // Paused meanwhile: that is what it waits for
      if (!standing && state?.status !== 'working') return;
      // Only a new state has an event, so from one wait to another it wakes
      if (standing && state.waitReason !== reason) {
        await this.setState('wake');
        if ((await this.db.status()) !== 'working') return;
      }
      // Before the state, whose event has clients look again
      await this.db.updateState(this.config.id, { waitReason: reason });
      await this.setState('wait');
    } else if (standing) {
      if (this.currentTurn === null) return this.rest();
      await this.db.updateState(this.config.id, { waitReason: null });
      await this.setState('wake');
    }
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
    await this.resumeFromBackendPause();
  }

  private async resumeFromBackendPause(): Promise<void> {
    const state = await this.db.getState(this.config.id);
    if (state?.status !== 'paused' || state.waitReason !== 'backend') return;
    await this.setState('resume');
    await this.rest();
  }

  /** Let a worker go, or rest, that has had nothing to do for too long. */
  async retire(): Promise<void> {
    if (this.terminated || (await this.db.status()) !== 'idle') return;
    // The outcome of its call has to find it
    const calls = await this.connections?.waitingCalls(this.config.id);
    if (calls !== undefined && calls.length > 0) return;
    const choice = this.whenIdle?.(this.config) ?? 'leave';
    if (choice === 'stay') return;
    if (choice === 'rest') {
      Logger.info(`Worker ${this.config.name} rests`, {
        workerId: this.config.id,
      });
      await this.unload();
      this.onResting?.(this.config.id, this.config.current_project ?? '');
      return;
    }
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
    // Its words are its own project's text, also in answer to another's
    const projectId = this.config.current_project ?? fields.projectId;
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
        // A staff worker's message is marked as material where another
        // worker reads it; a manager's is an instruction (ADR-024)
        senderRole: isProjectManager(this.config)
          ? 'project_manager'
          : 'worker',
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
    messages: ContextMessage[],
    steps: number,
    projectId: string | undefined = this.config.current_project,
    urgent: () => Promise<string | undefined> = async () => undefined,
    /** Tokens earlier calls of the same turn used, for its ceiling. */
    spentBefore = 0
  ) {
    const toolRuns = this.toolRuns;
    const budgets = this.scheduler.budgets;
    const limits = budgets?.turnLimits;
    const maxSteps = Math.min(steps, limits?.maxSteps ?? steps);
    let outOfBudget = false;
    // Looked up once a call: the tools stay the same from step to step, so
    // the prompt's front does too, where a backend can cache it
    const phase = await this.toolsForPhase(projectId);
    const response = await this.callModel(
      (feedback, meter) => {
        const turnNotes = new TurnNotes();
        // As this loop's agent was set up: the backend may change meanwhile
        const appendOnly = this.appendOnly;
        return this.mastraAgent!.generate(
          feedback === undefined
            ? messages
            : [
                ...messages,
                {
                  role: 'user' as const,
                  content: `Your previous answer could not be used: ${feedback}. Please answer again.`,
                },
              ],
          {
            inputProcessors: [
              ...this.promptFilters,
              turnNotes,
              ...this.imageMessages,
            ],
            maxSteps,
            onStepFinish: meter.onStepFinish,
            abortSignal: meter.signal,
            prepareStep: async args => {
              const changed = await this.beforeStep(args);
              // A refused rewrite isn't tried again right away. Where the
              // tools must stay the same, only the ledger refuses it
              const paused = this.turnLedger().takeWritePause();
              const activeTools =
                paused && !appendOnly
                  ? (phase ?? this.toolNames).filter(
                      name => name !== 'write_file'
                    )
                  : phase;
              const last = isLastStep(args.steps, {
                steps: maxSteps,
                tokens: (limits?.maxTokens ?? Infinity) - spentBefore,
              });
              const notes = [
                await urgent(),
                last ? await this.unfinished.beforeCutOff() : undefined,
              ].filter(text => text !== undefined);
              if (notes.length > 0) turnNotes.add(notes.join('\n\n'));
              return {
                ...changed,
                ...(activeTools === undefined ? {} : { activeTools }),
              };
            },
            stopWhen: async ({ steps: done }: { steps: unknown[] }) => {
              // The meter may not have heard of the last step yet
              const tokens = tokensOf(done);
              const spent = spentBefore + limitTokensOf(done);
              outOfBudget =
                projectId !== undefined &&
                (await budgets?.exhausted(
                  projectId,
                  this.config.id,
                  tokens
                )) === true;
              const stop =
                outOfBudget || spent >= (limits?.maxTokens ?? Infinity);
              if (stop) {
                Logger.warn(
                  `Worker ${this.config.name}: turn stopped at a limit`,
                  { tokens, countedForLimit: spent, projectId }
                );
              }
              return stop;
            },
          }
        );
      },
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
    const network = this.position.execution?.network;
    return {
      runner:
        network === 'own_network'
          ? withYes(
              runner,
              this.config.position,
              () =>
                this.execution?.ownNetwork.has(this.config.template_version) ===
                true
            )
          : runner,
      image: this.position.execution?.image,
      browserImage:
        this.position.execution?.browser_image ??
        this.execution?.config.browser_image,
      network,
    };
  }

  /** A message is dealt with: by this turn, or else in the store. */
  private async markDealtWith(messageId: string): Promise<void> {
    const turn = this.currentTurn;
    if ((await this.unfinished.undecided([messageId])).size > 0) return;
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

    if (nonEmpty(this.config.current_project) !== undefined) {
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

const OF_ANOTHER_PROJECT =
  'It belongs to another project, so this worker does not read it';

/** How long terminating waits for a running turn to finish. */
const TERMINATE_GRACE_MS = 30_000;
