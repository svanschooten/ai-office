/**
 * CEO Agent for AI.Office
 *
 * The central governing agent: it analyses projects, answers workers and
 * keeps the office running. What the office does with projects, teams and
 * the inbox is in the services it sets up: `projects`, `hiring`, `proposals`
 * and `inbox`. How it answers is in `CeoRequests`.
 */

import { JOB_TEMPLATE_ID } from '@svanschooten/ai-office-core/roles';
import { Attachments, type ForModel } from '../../runtime/attachments';
import { warningsFor, type SentWith, type Viewer } from './file-warnings';
import type { Attachment } from '@svanschooten/ai-office-core/attachments';
import { choiceOf } from '@svanschooten/ai-office-core/notifications';
import { newId } from '@svanschooten/ai-office-core/ids';
import {
  ConflictError,
  UnavailableError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import {
  ProjectId,
  AgentMessage,
  AgentMessageType,
  MessagePriority,
} from '@svanschooten/ai-office-core/types';
import {
  MessageBus,
  Address,
  Message,
  InboxMessage,
} from '@svanschooten/ai-office-core/message-bus';
import { BaseAgent } from '../base-agent';
import {
  defaultLane,
  type StoredMessage,
} from '@svanschooten/ai-office-core/message';
import { allDone, runStopSteps } from '../../runtime/stop-steps';
import { Scheduler, SchedulerSnapshot } from '../../runtime/scheduler';
import {
  BackendAwayError,
  BackendUnavailableError,
} from '../../runtime/model-errors';
import {
  FailedInput,
  Turn,
  TurnResult,
  TurnRunner,
  UnhandledMessageError,
  failureCause,
  isPermanent,
  turnOptions,
} from '../../runtime/turn-runner';
import { toAgentMessage } from '../../store/repositories/agent-queue';
import { Office } from '../office';
import { notifyUser } from '../../runtime/user-notices';
import type { SavePoint } from '@svanschooten/ai-office-core/save-points';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { ProjectDocument } from '@svanschooten/ai-office-core/project-document';
import { ProjectManager } from './project-manager';
import type { PositionCatalog } from '@svanschooten/ai-office-core/config/positions';
import { type PlaybookCatalog } from '../worker/playbook-pins';
import { WorkerInstance, type IdleChoice } from '../worker/instance';
import { WorkerSpawner } from '../worker/spawner';
import type {
  ExecutionService,
  ExecutionStatus,
} from '../../runtime/execution/service';
import type { OwnNetwork } from '../../runtime/execution/own-network';
import type {
  RoomLimits,
  RoomStatus,
} from '../../runtime/execution/sandbox-room';
import type { ModelResolver } from '../../runtime/backends/backend-service';
import type { Embedder } from '../../runtime/embedding-service';
import type { WebSearcher } from '../../tools/web-search';
import type { EventSink } from '@svanschooten/ai-office-core/events';
import type { EventScope } from '../base-agent';
import { NameAllocator } from '@svanschooten/ai-office-core/names';
import { renderTemplate } from '@svanschooten/ai-office-core/template-renderer';
import { Oversight } from './oversight';
import type { MessageRenderer } from '@svanschooten/ai-office-core/message-templates';
import { builtinMessageTemplates } from '@svanschooten/ai-office-core/config/message-templates';
import type { LessonBook } from '@svanschooten/ai-office-core/config/lessons';
import { FactDrafter } from './draft-facts';
import { LessonDrafter } from './draft-lessons';
import type { DraftingDeps } from './drafting';
import { SavePoints } from '../../runtime/save-points/service';
import { OwnGit } from '../../runtime/own-git/service';
import { OFFICE_VERSION } from '../../version';
import { TaskBoardService } from '../../runtime/task-board';
import { TaskChecks } from '../../runtime/task-checks';
import { isProjectManager } from '@svanschooten/ai-office-core/roles';
import {
  CeoContext,
  FINAL_PROJECT_STATES,
  type CEOConfig,
  type GlobalConfig,
} from './context';
import { ProjectLifecycle } from './projects';
import { SmallJobs } from './jobs';
import { Routines } from './routines';
import type {
  ConnectionAccess,
  ConnectionGiver,
} from '../../runtime/connections';
import { OfficeMemory } from '../../runtime/memory';
import { TeamHiring } from './hiring';
import { TeamProposals } from './team-proposals';
import { ProjectCheckpoints } from './checkpoints';
import { OfficeInbox } from './inbox';
import { OfficeNotifications } from './notifications';
import { reloadWorker, type Reloaded } from './reload-worker';
import { CeoRequests, projectOf } from './requests';

/** What the CEO needs from the office. */
export interface CEODeps {
  office: Office;
  config: CEOConfig;
  globalConfig: GlobalConfig;
  positions: PositionCatalog;
  /** Playbooks workers are pinned to (ADR-023); none when omitted. */
  playbooks?: PlaybookCatalog | undefined;
  /** What earlier reviews taught a position; nothing when omitted. */
  lessons?: Pick<LessonBook, 'list' | 'forPosition'> | undefined;
  messageBus: MessageBus;
  models: ModelResolver;
  embeddings: Embedder;
  /** Where events are recorded. */
  events: EventSink;
  /** Message templates; the package's alone when omitted. */
  messageTemplates?: MessageRenderer | undefined;
  /** The file new worker names are drawn from. */
  namesFile: string;
  /** Sandbox for execution tools; created from the config when omitted. */
  execution?: ExecutionService | undefined;
  /** What the workers' `web_search` asks. */
  search?: WebSearcher | undefined;
  /** What workers have from outside (ADR-033). */
  connections?: (ConnectionAccess & ConnectionGiver) | undefined;
  /** Gives the CEO and its workers their turns; its own when omitted. */
  scheduler?: Scheduler | undefined;
  /** Where the save points of projects are kept; none are made without. */
  savePointsDir?: string | undefined;
  /** Where uploaded files wait to be sent; without it, none are taken. */
  uploadsDir?: string | undefined;
  /** The office's own folders, which no project may reach. */
  deniedRoots?: readonly string[] | undefined;
}

/** How long stopping waits for running turns, unless configured. */
const STOP_GRACE_MS = 30_000;
/** `1` in the office state while the office runs. */
const RUNNING_KEY = 'running';

/** What the CEO is doing: `waiting` is for a free turn slot. */
export interface CEOState {
  name: string;
  backend: string;
  model: string;
  status: 'working' | 'waiting' | 'idle' | 'stopped';
}

/**
 * CEO Agent class. The composition root creates exactly one per office.
 */
export class CEOWorker extends BaseAgent {
  private office: Office;
  private config: CEOConfig;
  private globalConfig: GlobalConfig;
  private positions: PositionCatalog;
  private readonly playbooks: PlaybookCatalog | undefined;
  private spawner: WorkerSpawner;
  private projectManager: ProjectManager;
  private oversight: Oversight;
  /** The projects' task boards. */
  readonly board: TaskBoardService;
  readonly savePoints: SavePoints | undefined;
  /** The photos and files the user sends. */
  readonly attachments: Attachments | undefined;
  readonly checkpoints: ProjectCheckpoints;
  private messageBus: MessageBus;
  private messageHandler = this.handleIncomingMessage.bind(this);
  /** What the CEO's services share, its running state included. */
  private readonly context: CeoContext;
  readonly projects: ProjectLifecycle;
  readonly jobs: SmallJobs;
  readonly routines: Routines;
  /** What the office remembers of the user. */
  readonly memory: OfficeMemory;
  readonly git: OwnGit;
  readonly hiring: TeamHiring;
  readonly proposals: TeamProposals;
  readonly inbox: OfficeInbox;
  readonly notifications: OfficeNotifications;
  private readonly requests: CeoRequests;
  private readonly lessonDrafter: LessonDrafter;
  private readonly factDrafter: FactDrafter;

  constructor(deps: CEODeps) {
    // The CEO and its workers share one scheduler
    const scheduler = deps.scheduler ?? new Scheduler();
    super(deps.models, deps.events, scheduler);
    this.office = deps.office;
    this.config = deps.config;
    this.globalConfig = deps.globalConfig;
    this.positions = deps.positions;
    this.playbooks = deps.playbooks;
    const messageTemplates = deps.messageTemplates ?? builtinMessageTemplates();
    this.messageBus = deps.messageBus;
    this.board = new TaskBoardService({
      database: deps.office.getDatabase(),
      messageBus: deps.messageBus,
      events: deps.events,
      project: id => deps.office.getProject(id),
      maxProposed: () => deps.globalConfig.checkpoints.max_proposed,
      lessons: (position, root) =>
        deps.lessons?.forPosition(position, root) ?? [],
      waitsForUser: (id, waits) => {
        // Its place among the teams at work may go to another, or come back
        if (deps.office.setWaitingForUser(id, waits)) this.scheduler.wake();
      },
      // Made below, as they need this board
      jobs: {
        done: id => this.jobs.done(id),
        stopped: task => this.jobs.stopped(task),
      },
      checks: new TaskChecks({
        database: deps.office.getDatabase(),
        // The spawner is made below, with this board
        execution: () => this.spawner.getExecutionService(),
      }),
    });
    this.savePoints =
      deps.savePointsDir === undefined
        ? undefined
        : new SavePoints({
            folder: deps.savePointsDir,
            database: deps.office.getDatabase(),
            events: deps.events,
            project: id => deps.office.getProject(id),
            takeBack: (projectId, point) =>
              this.board.takeBack(projectId, point),
            ignoreChanged: (projectId, changed, point) =>
              this.tellOfIgnored(projectId, changed, point),
          });
    const { savePoints } = this;
    this.attachments =
      deps.uploadsDir === undefined
        ? undefined
        : new Attachments(
            deps.office.getDatabase().attachments,
            deps.uploadsDir
          );
    this.git = new OwnGit({
      database: deps.office.getDatabase(),
      events: deps.events,
      project: id => deps.office.getProject(id),
      settings: () => deps.globalConfig.git,
      work: savePoints && ((id, use) => savePoints.work(id, use)),
      version: OFFICE_VERSION,
    });
    this.oversight = new Oversight({
      board: this.board,
      templates: messageTemplates,
      office: deps.office,
      positions: deps.positions,
      messageBus: deps.messageBus,
      events: deps.events,
      completed: projectId => this.learnFrom(projectId),
      accept: projectId => this.projects.acceptProject(projectId),
    });
    const drafting: DraftingDeps = {
      models: deps.models,
      callModel: (call, options) => this.callModel(call, options),
      mayUse: (projectId, { backend, model }) =>
        scheduler.textRules.mayUse(projectId, backend, model),
      isLocal: ({ backend, model }) =>
        scheduler.textRules.allows('local', backend, model),
      followsCeo: () => deps.globalConfig.kept_models?.positions === undefined,
      beforeStep: this.beforeStep,
      maxTokensPerCall: backend =>
        scheduler.backends.for(backend).maxTokensPerCall,
    };
    this.lessonDrafter = new LessonDrafter({
      ...drafting,
      database: deps.office.getDatabase(),
      project: id => deps.office.getProject(id),
      settings: () => deps.globalConfig.lessons,
      ceo: () => this.config,
      lessons: deps.lessons ?? { list: () => [] },
      embeddings: deps.embeddings,
      events: deps.events,
    });
    this.factDrafter = new FactDrafter({
      ...drafting,
      database: deps.office.getDatabase(),
      project: id => deps.office.getProject(id),
      settings: () => deps.globalConfig.memory,
      ceo: () => this.config,
      events: deps.events,
    });
    this.memory = new OfficeMemory(deps.office.getDatabase(), deps.events, {
      project: id => deps.office.getProject(id),
      proposes: () => deps.globalConfig.memory.propose,
    });
    this.spawner = new WorkerSpawner(deps.globalConfig, {
      memory: id => this.memory.briefFor(deps.office.getProject(id)),
      ceoModel: () => this.config,
      messageBus: deps.messageBus,
      models: deps.models,
      embeddings: deps.embeddings,
      execution: deps.execution,
      search: deps.search,
      connections: deps.connections,
      store: deps.office.getDatabase(),
      playbooks: deps.playbooks,
      events: deps.events,
      scheduler,
      oversight: this.oversight,
      board: this.board,
      messageTemplates,
      onTerminated: id => this.onWorkerTerminated(id),
      whenIdle: config => this.whenIdle(config),
      onResting: (id, projectId) => {
        this.office.removeWorker(id);
        void this.projects.wakeTeam(projectId);
      },
    });
    this.context = new CeoContext({
      office: deps.office,
      config: deps.config,
      globalConfig: deps.globalConfig,
      positions: deps.positions,
      playbooks: deps.playbooks,
      messageBus: deps.messageBus,
      models: deps.models,
      events: deps.events,
      messageTemplates,
      scheduler,
      connections: deps.connections,
      attachments: this.attachments,
      deniedRoots: deps.deniedRoots ?? [],
      board: this.board,
      savePoints: this.savePoints,
      oversight: this.oversight,
      spawner: this.spawner,
      nameAllocator: new NameAllocator(deps.namesFile),
      enqueue: message => this.enqueueMessage(message),
      updateSubscriptions: () => this.updateProjectSubscriptions(),
      unsubscribeProject: id =>
        this.messageBus.unregister(
          `project:${id}` as Address,
          this.messageHandler
        ),
      managerLost: (workerId, reason) => this.managerLost(workerId, reason),
    });
    this.proposals = new TeamProposals(this.context);
    this.hiring = new TeamHiring(this.context);
    this.projectManager = new ProjectManager(
      deps.office,
      deps.messageBus,
      deps.positions,
      () => this.mastraAgent,
      () => this.backendType,
      (call, options) => this.callModel(call, options),
      deps.events,
      (project, analysis) => this.proposals.proposedSlots(project, analysis),
      messageTemplates,
      async projectId => scheduler.budgets?.enforce(projectId),
      async projectId =>
        (await this.board.checksBrief(projectId)) +
        (await this.board.checkpoints.brief(projectId)),
      this.beforeStep,
      () => deps.globalConfig.max_workers_per_team,
      project => this.memory.briefFor(project),
      id => this.jobs.mayPropose(id),
      id => this.filesFor(id)
    );
    this.projects = new ProjectLifecycle(this.context, this.projectManager);
    this.jobs = new SmallJobs(this.context, this.projects);
    this.routines = new Routines(this.context, this.projects, this.jobs);
    this.checkpoints = new ProjectCheckpoints(this.context);
    this.context.checkpoints = this.checkpoints;
    this.inbox = new OfficeInbox(this.context, this.checkpoints);
    this.notifications = new OfficeNotifications(
      this.context,
      this.checkpoints,
      this.routines
    );
    this.requests = new CeoRequests({
      office: deps.office,
      messageBus: deps.messageBus,
      board: this.board,
      events: deps.events,
      agent: () => this.mastraAgent,
      backendType: () => this.backendType,
      callModel: (call, options) => this.callModel(call, options),
      mayAnswer: id => this.context.ceoMayRead(id),
      beforeStep: this.beforeStep,
      files: (id, ids) => this.filesFor(id, ids),
    });
    this.context.projects = this.projects;
    this.context.hiring = this.hiring;
    this.context.proposals = this.proposals;
    this.context.jobs = this.jobs;
  }

  /**
   * Start the CEO agent
   */
  async start(): Promise<void> {
    if (this.context.isActive) {
      throw new ConflictError('CEO agent is already running');
    }

    /**
     * Initialize office (loads projects)
     */
    await this.office.initialize();

    this.context.isActive = true;
    this.context.isStopping = false;

    /**
     * Detect the execution sandbox in the background and report the result
     */
    this.getExecutionStatus().then(
      status => {
        if (status.available) {
          Logger.info(
            `Execution runner: ${status.runner} ${status.version ?? ''}`.trim(),
            status.reason === undefined ? {} : { note: status.reason }
          );
        } else {
          Logger.warn(`Execution tools disabled: ${status.reason ?? ''}`);
        }
      },
      () => undefined
    );

    /**
     * Register with message bus
     */
    this.updateProjectSubscriptions();

    /**
     * Initialize the Mastra agent
     */
    this.setupMastraAgent({
      id: 'ceo',
      name: this.config.name,
      instructions: renderTemplate(this.config.system_prompt, {
        user_prompt_extension: this.config.user_prompt_extension ?? '',
      }),
      model: {
        backend: this.config.backend,
        id: this.config.model,
      },
      // No tools to look things up: what the CEO's calls need is in their
      // prompt, and a small model calls such a tool step after step instead
      // of answering
    });

    const database = this.office.getDatabase();
    const crashed = (await database.state.get(RUNNING_KEY)) === '1';
    await database.state.set(RUNNING_KEY, '1');
    // Before any turn runs, so none works on a project about to pause
    await this.projects.pauseAroundOffice();
    if (crashed) await this.projects.pauseAfterCrash();
    await this.projects.endOrphans();
    await this.memory.tidy();
    await this.projects.finishCancelled();
    await this.projects.moveStrayWorkers();
    await this.savePoints?.finishRestoring(this.office.listProjects());
    this.scheduler.accept();

    // Put back what a previous run was working on, then start taking turns
    await this.startTurns(
      new TurnRunner({
        database: this.office.getDatabase().db,
        events: this.events,
        options: turnOptions(this.globalConfig.turns),
      })
    );

    // Messages sent while the CEO was offline
    await this.messageBus.deliverPending?.('ceo');

    await this.projects.restoreTeams();
    await this.jobs.finishToProject();

    Logger.info('CEO agent started', {
      backend: this.config.backend,
      model: this.config.model,
    });
  }

  /** The names the next workers get. */
  useNames(names: readonly string[]): void {
    this.context.nameAllocator.replace(names);
  }

  /**
   * An idle worker is not retired while its project only waits: for the
   * user, or for a team slot. A project manager stays while its project
   * lasts. The team of a completed project rests: it goes on, with what it
   * remembers, when the user asks for a change.
   */
  private whenIdle(config: {
    position: string;
    role?: 'worker' | 'project_manager' | undefined;
    current_project?: string | undefined;
  }): IdleChoice {
    const projectId = config.current_project;
    if (projectId === undefined) return 'leave';
    const project = this.office.getProject(projectId);
    const status = project?.status;
    if (status === 'completed') return 'rest';
    // Nobody else would do a small job while it waits for the user
    if (
      project?.kind === 'job' &&
      !FINAL_PROJECT_STATES.includes(project.status)
    ) {
      return 'stay';
    }
    if (
      isProjectManager(config) &&
      status !== undefined &&
      !FINAL_PROJECT_STATES.includes(status)
    ) {
      return 'stay';
    }
    if (status === 'awaiting_plan_approval' || status === 'paused') {
      return 'stay';
    }
    return this.office.admission(projectId) === 'queued' ? 'stay' : 'leave';
  }

  isRunning(): boolean {
    return this.context.isActive;
  }

  private async onWorkerTerminated(workerId: string): Promise<void> {
    this.office.removeWorker(workerId);
    if (this.context.isStopping) return;
    const record = await this.office.getDatabase().workers.get(workerId);
    const projectId = record?.config.current_project;
    if (this.context.leaving.has(projectId ?? '')) return;
    await this.board.releaseOwner(workerId).catch((error: unknown) => {
      Logger.warn('Could not release the tasks of a worker', {
        workerId,
        error: errorMessage(error),
      });
    });
    if (projectId !== undefined) await this.jobs.workerLeft(projectId);
    await this.managerLost(workerId, 'it was terminated');
  }

  /**
   * A project manager was terminated or can't do its work: its project
   * pauses until the user approves a replacement. Other workers are ignored.
   */
  async managerLost(workerId: string, reason: string): Promise<void> {
    if (!this.context.isActive) return;
    try {
      await this.oversight.managerLost(workerId, reason);
    } catch (error) {
      Logger.error('Could not replace a project manager', {
        workerId,
        error: errorMessage(error),
      });
    }
  }

  /**
   * Messages put aside for a backend that is away, which may be another than
   * the CEO's own: a draft can have a model of its own.
   */
  private readonly waitsFor = new Map<string, string>();

  readonly address: Address = 'ceo';
  readonly label = 'CEO';

  eventScope(): EventScope {
    return { actor: 'ceo' };
  }

  /**
   * A worker's question waits for the user, not for a turn; work for a
   * project that is out of budget waits until it is resumed.
   */
  accepts(message: StoredMessage): boolean {
    if (isQuestion(message)) return false;
    const backend = this.waitsFor.get(message.id);
    if (backend !== undefined) {
      if (this.scheduler.waits?.has(backend) === true) return false;
      this.waitsFor.delete(message.id);
    }
    const projectId = projectOf(message);
    return (
      projectId === undefined ||
      this.office.getProject(projectId)?.pauseReason !== 'budget'
    );
  }

  /**
   * The task, then each piece of mail, in order. Each message is handled on
   * its own: one that fails is retried (or is dead, if it can never be
   * handled) without failing, and so repeating, the others.
   */
  async runTurn(turn: Turn): Promise<TurnResult> {
    this.turnId = turn.id;
    this.turnSignal = turn.signal;
    const failed: FailedInput[] = [];
    const inputs = [...(turn.task ? [turn.task] : []), ...turn.mail];
    const aborted = () => turn.signal?.aborted === true;
    /** The rest of the input waits for a later turn, no attempt spent. */
    const postponeFrom = (index: number, reason: string) => {
      for (const { id } of inputs.slice(index)) {
        failed.push({ id, error: reason, postponed: true });
      }
    };
    for (const [index, input] of inputs.entries()) {
      if (aborted()) {
        postponeFrom(index, 'interrupted');
        break;
      }
      try {
        await this.handleMessage(toAgentMessage(input));
      } catch (error) {
        Logger.error('CEO could not handle a message', {
          messageId: input.id,
          error: errorMessage(error),
        });
        const reason = errorMessage(error);
        if (error instanceof BackendAwayError) {
          this.waitsFor.set(input.id, error.backend);
        }
        // Nothing after this would get further; an interrupted message is
        // not at fault either
        if (error instanceof BackendUnavailableError || aborted()) {
          postponeFrom(index, reason);
          break;
        }
        failed.push({
          id: input.id,
          error: reason,
          permanent: isPermanent(error),
          cause: failureCause(error),
        });
      }
    }
    return { failed };
  }

  /** The CEO's open queue. */
  getMessageQueue(): Promise<AgentMessage[]> {
    return this.office.getDatabase().getMessages();
  }

  /** Queue an internal task for the CEO and start on it. */
  private async enqueueMessage(message: AgentMessage): Promise<void> {
    await this.office.getDatabase().enqueueMessage(message);
    this.wake();
  }

  /** Tell the user, who asked to be told, that a `.gitignore` changed. */
  private async tellOfIgnored(
    projectId: ProjectId,
    changed: readonly string[],
    { id, ignored }: SavePoint
  ): Promise<void> {
    const { notifications } = this.globalConfig;
    // A switch that was on sends it, also where it leaves no way to be told
    if (
      notifications.kinds.gitignore !== true &&
      choiceOf('gitignore', notifications) === 'none'
    ) {
      return;
    }
    const name = this.office.getProject(projectId)?.name ?? projectId;
    const code = (text: string) => `\`${text.replace(/[`\n\r]/g, '')}\``;
    const files = changed.slice(0, 10).map(file => `- ${code(file)}`);
    const { count = 0, hidden = [], atLeast } = ignored ?? {};
    const some = hidden.slice(0, 10).map(({ path }) => code(path));
    await notifyUser(this.office.getDatabase().messages, {
      notify: {
        kind: 'gitignore',
        text: `A .gitignore of ${name} changed`,
      },
      subject: `A .gitignore of ${name} changed`,
      markdown: [
        `Changed before save point ${id}:`,
        files.join('\n'),
        count === 0
          ? 'No files are hidden by changes since the start.'
          : `Since the start, such changes hide ${atLeast === true ? 'at least ' : ''}${count} ${count === 1 ? 'file' : 'files'} from the changes and the save points, such as ${some.join(', ')}.`,
        `See all of it with \`ai-office save-point diff --project ${projectId}\`.`,
      ].join('\n\n'),
      projectId,
    });
  }

  /**
   * Have lessons drafted from a completed project that opted in, and facts to
   * remember from what the user typed for it, if they want that.
   */
  private async learnFrom(projectId: ProjectId): Promise<void> {
    await this.memory.tidy();
    if (await this.factDrafter.wanted(projectId)) {
      await this.queueDraft(AgentMessageType.DRAFT_FACTS, projectId);
    }
    // A small job has no manager, whose reviews lessons come from
    const job = this.office.getProject(projectId)?.kind === 'job';
    if (!job && this.lessonDrafter.wanted(projectId)) {
      await this.queueDraft(AgentMessageType.DRAFT_LESSONS, projectId);
    }
  }

  private queueDraft(
    type: AgentMessageType,
    projectId: ProjectId
  ): Promise<void> {
    return this.enqueueMessage({
      id: newId(),
      type,
      sender: 'SYSTEM',
      payload: { projectId },
      priority: MessagePriority.LOW,
      createdAt: new Date().toISOString(),
    });
  }

  public getMessageBus(): MessageBus {
    return this.messageBus;
  }

  private async handleMessage(message: AgentMessage): Promise<void> {
    switch (message.type) {
      case AgentMessageType.ANALYZE_PROJECT: {
        const { projectId } = message.payload as { projectId: ProjectId };
        this.context.currentProjectId = projectId;
        await this.projectManager.handleAnalyzeProject(projectId);
        return;
      }
      case AgentMessageType.REEVALUATE_PROJECT: {
        const { projectId, rejection } = message.payload as {
          projectId: ProjectId;
          rejection?: string;
        };
        this.context.currentProjectId = projectId;
        await this.projectManager.handleReEvaluateProject(projectId, rejection);
        return;
      }
      case AgentMessageType.DRAFT_LESSONS:
        await this.lessonDrafter.draft(
          (message.payload as { projectId: ProjectId }).projectId
        );
        return;
      case AgentMessageType.DRAFT_FACTS:
        await this.factDrafter.draft(
          (message.payload as { projectId: ProjectId }).projectId
        );
        return;
      case AgentMessageType.PEER_MESSAGE:
        // Progress reports and notifications from workers
        await this.requests.record(message.payload as Message);
        return;
      case AgentMessageType.EXECUTE_TASK:
        await this.requests.answer(message.payload as Message);
        return;
      default:
        Logger.warn(`CEO cannot handle message type ${message.type}`, {
          messageId: message.id,
        });
        throw new UnhandledMessageError(
          `CEO cannot handle message type ${message.type}`,
          message.id
        );
    }
  }

  /**
   * Stop the CEO agent
   */
  async stop(): Promise<void> {
    if (!this.context.isActive) {
      throw new UnavailableError('CEO agent is not running');
    }

    this.context.isStopping = true;
    const graceMs =
      this.globalConfig.shutdown?.timeout_seconds === undefined
        ? STOP_GRACE_MS
        : this.globalConfig.shutdown.timeout_seconds * 1000;

    // No new turns; running ones are interrupted, their input waits
    const stuck = await this.scheduler.drain('office stopping', graceMs);
    if (stuck.length > 0) {
      Logger.warn('Stopping with turns still running', { agents: stuck });
    }
    const left = stuck.length > 0 ? 1000 : graceMs;
    const workers = Array.from(this.office.getActiveWorkers().values());
    const projects = this.office.listProjects();
    try {
      await runStopSteps([
        // Workers keep their state, and are rebuilt at the next start
        [
          'unload every worker',
          () => allDone(workers.map(worker => worker.unload(left))),
        ],
        ['finish the save points', () => this.savePoints?.close()],
        [
          'unregister the CEO',
          () => {
            this.messageBus.unregister('ceo', this.messageHandler);
            for (const project of projects) {
              this.messageBus.unregister(
                `project:${project.id}` as Address,
                this.messageHandler
              );
            }
          },
        ],
        ...projects
          .filter(project => !FINAL_PROJECT_STATES.includes(project.status))
          .map(
            project =>
              [
                `save project ${project.id}`,
                () => this.context.persistProject(project.id),
              ] as const
          ),
        ["end the CEO's turns", () => this.stopTurns(left)],
      ]);
      // Only after a clean stop: else the next start pauses the projects, as
      // it does after a crash
      await this.office.getDatabase().state.set(RUNNING_KEY, '0');
    } finally {
      this.office.getActiveWorkers().clear();
      this.context.isActive = false;
      this.context.currentProjectId = null;
      this.context.managedTeams.clear();
    }

    Logger.info('CEO agent stopped');
  }

  /**
   * Call another backend and model from the next turn on. Saving it in
   * `ceo.yaml`, so that a restart keeps it, is the caller's.
   */
  moveTo(backend: string, model: string): void {
    this.moveModel({ backend, id: model });
    this.config = { ...this.config, backend, model };
    this.context.config = this.config;
  }

  /** Whether the CEO's model, as it is now, can see images. */
  private ceoSees(): boolean {
    const { backend, model } = this.config;
    return this.context.models(backend, model).seesImages === true;
  }

  /** What the CEO is given of the files sent to a project. */
  private async filesFor(
    projectId: ProjectId,
    ids?: readonly string[]
  ): Promise<ForModel> {
    const found = await this.attachments?.forModel(
      projectId,
      this.ceoSees(),
      ids
    );
    return found ?? { text: '', images: [] };
  }

  /** What to know of an uploaded file before it is sent. */
  async fileWarnings(file: Attachment, sent: SentWith): Promise<string[]> {
    return warningsFor(file, await this.fileViewers(sent));
  }

  /** Who a message of the user's to `to` would reach; throws for nobody. */
  private async recipientsOf(to: string): Promise<Address[]> {
    return (await this.messageBus.resolve?.(to as Address, 'user')) ?? [];
  }

  /** The models that get what is sent with `sent`. */
  async fileViewers(sent: SentWith): Promise<Viewer[]> {
    const viewers: Viewer[] = [];
    const add = (who: string, backend: string, model: string) => {
      try {
        const { seesImages } = this.context.models(backend, model);
        viewers.push({
          who,
          model: `${model} on ${backend}`,
          sees: seesImages === true,
        });
      } catch {
        // Its backend is gone, which the send says
      }
    };
    if (sent.for === 'message' && sent.to !== undefined) {
      for (const recipient of await this.recipientsOf(sent.to)) {
        if (recipient === 'ceo') {
          // A note is only recorded, and a project can keep its text from it
          const answers = defaultLane(sent.intent ?? 'inform') === 'task';
          const may =
            sent.project === undefined ||
            this.context.ceoMayRead(sent.project as ProjectId);
          if (answers && may) {
            add('The CEO', this.config.backend, this.config.model);
          }
          continue;
        }
        const id = recipient.slice('worker:'.length);
        const worker = await this.office.getDatabase().workers.get(id);
        if (worker !== undefined) {
          const { name, backend, model } = worker.config;
          add(name, backend, model);
        }
      }
      return viewers;
    }
    // A change is planned by the CEO first
    const toCeo = ['project', 'message', 'change'].includes(sent.for);
    if (toCeo) {
      add('The CEO', this.config.backend, this.config.model);
    }
    const project =
      sent.project === undefined
        ? undefined
        : this.office.getProject(sent.project);
    if (sent.for === 'job' && project === undefined) {
      const id = sent.position ?? JOB_TEMPLATE_ID;
      // Without a position of that id, the send says so
      const position = this.positions.find(id)?.config;
      if (position !== undefined) {
        const chosen = this.context.modelFor(position);
        add(
          'The worker',
          sent.backend ?? chosen.backend,
          sent.model ?? chosen.model
        );
      }
    } else if (project !== undefined) {
      const { workers } = this.office.getDatabase();
      for (const worker of await workers.listActive()) {
        const { config } = worker;
        if ((worker.currentProject ?? config.current_project) === project.id) {
          add(config.name, config.backend, config.model);
        }
      }
    }
    // With nobody at work on it yet, the CEO reads what was sent
    if (!toCeo && sent.for !== 'job' && viewers.length === 0) {
      add('The CEO', this.config.backend, this.config.model);
    }
    return viewers;
  }

  /**
   * Get the current status of the CEO
   * @returns CEO status information
   */
  getStatus(): {
    isActive: boolean;
    currentProjectId: ProjectId | null;
    managedTeamsCount: number;
    activeWorkersCount: number;
    isGenerating: boolean;
    scheduler: SchedulerSnapshot & { queuedProjects: ProjectId[] };
    sandboxes: RoomStatus;
    ceo: CEOState;
  } {
    const scheduler = this.scheduler.snapshot();
    return {
      scheduler: {
        ...scheduler,
        queuedProjects: this.office.queuedProjects(),
      },
      sandboxes: this.spawner.getExecutionService().room.status(),
      ceo: {
        name: this.config.name,
        backend: this.config.backend,
        model: this.config.model,
        status: !this.context.isActive
          ? 'stopped'
          : this.isGenerating
            ? 'working'
            : scheduler.waiting.includes(this.address)
              ? 'waiting'
              : 'idle',
      },
      isActive: this.context.isActive,
      currentProjectId: this.context.currentProjectId,
      managedTeamsCount: this.context.managedTeams.size,
      activeWorkersCount: this.office.getActiveWorkers().size,
      isGenerating: this.isGenerating,
    };
  }

  /** How much of this PC the sandboxes may take; applies at once. */
  limitSandboxes(limits: RoomLimits): void {
    this.spawner.getExecutionService().room.configure(limits);
  }

  /** Take over this office's sandboxes, also those a crash left running. */
  claimSandboxes(officeId: string): void {
    this.spawner.getExecutionService().claim(officeId);
  }

  /** The positions the user lets reach their own network. */
  get ownNetwork(): OwnNetwork {
    return this.spawner.getExecutionService().ownNetwork;
  }

  /** Why code can't be given the internet only, if there is a runner. */
  async internetOnlyProblem(): Promise<string | undefined> {
    const runner = await this.spawner.getExecutionService().runner();
    return runner?.internetOnlyProblem?.();
  }

  /**
   * Status of the sandbox used by execution tools
   */
  getExecutionStatus(): Promise<ExecutionStatus> {
    return this.spawner.getExecutionService().status();
  }

  /**
   * Get all active workers
   */
  public getActiveWorkers(): Map<string, WorkerInstance> {
    return this.office.getActiveWorkers();
  }

  /**
   * Move a worker, by id or name, to the latest version of its template from
   * its next turn on.
   */
  reloadWorker(target: string): Promise<Reloaded> {
    return reloadWorker(target, {
      office: this.office,
      positions: this.positions,
      playbooks: this.playbooks,
      events: this.events,
    });
  }

  /**
   * Handle an incoming message from the Message Bus
   */
  async handleIncomingMessage(message: Message): Promise<void> {
    // A worker's question waits for the user. Everything else is the CEO's
    // own work: it stays open in the CEO's queue until it has been handled,
    // so a restart picks it up again.
    if (isQuestion(message)) {
      const inboxMessage: InboxMessage = {
        ...message,
        status: 'awaiting_user',
        receivedAt: new Date().toISOString(),
      };
      await this.office.getDatabase().addToInbox(inboxMessage);
      this.office.getDatabase().messages.onNotice?.(message);
    }

    // Handle Submit Plan from worker
    if (message.intent === 'request' && message.subject === 'Submit Plan') {
      const projectId = message.metadata?.projectId as string;
      if (projectId) {
        const project = this.office.getProject(projectId);
        if (
          project?.status === 'planning' &&
          (await this.requests.managerFor(message)) === undefined
        ) {
          Logger.info(`CEO received plan submission for project ${projectId}`, {
            from: message.from,
          });
          await this.office.lifecycle.project(project, 'plan_submitted', 'ceo');

          await new ProjectDocument(project.rootDirectory).update(doc =>
            doc.setStatus(project.status)
          );
        }
      }
    }

    // Into the CEO's queue; a turn picks it up
    await this.office.getDatabase().messages.receive('ceo', message);
    if (!isQuestion(message)) this.wake();
  }

  /**
   * Update message bus subscriptions for active projects
   */
  private updateProjectSubscriptions(): void {
    if (!this.context.isActive) return;

    // Register for 'ceo' address
    this.messageBus.register('ceo', this.messageHandler);

    const projects = this.office.listProjects();
    for (const project of projects) {
      const address = `project:${project.id}` as Address;
      const isActive =
        !FINAL_PROJECT_STATES.includes(project.status) &&
        project.status !== 'paused';

      if (isActive) {
        this.messageBus.register(address, this.messageHandler);
      } else {
        this.messageBus.unregister(address, this.messageHandler);
      }
    }
  }
}

/**
 * A worker's question for the user, sent through the CEO. The user's own, with
 * that subject when they reply to one, is for the CEO.
 */
function isQuestion(message: Message): boolean {
  return (
    message.intent === 'request' &&
    message.subject === 'Question' &&
    message.from !== 'user'
  );
}
