/**
 * CEO Agent for AI.Office
 *
 * The central governing agent: it analyses projects, answers workers and
 * keeps the office running. What the office does with projects, teams and
 * the inbox lives in the services it composes (ProjectLifecycle, TeamHiring,
 * TeamProposals, OfficeInbox); the CEO hands their methods on.
 */

import { newId } from '@ai-office/core/ids';
import { ConflictError, UnavailableError } from '@ai-office/core/errors';
import { ENDED_PROJECT_STATES } from '@ai-office/core/lifecycle';
import {
  ProjectId,
  TeamId,
  Project,
  ProjectBudget,
  InboxItem,
  AgentMessage,
  AgentMessageType,
  MessagePriority,
} from '@ai-office/core/types';
import {
  MessageBus,
  Address,
  Message,
  InboxMessage,
} from '@ai-office/core/message-bus';
import { BaseAgent } from '../base-agent';
import { replySubject, type StoredMessage } from '@ai-office/core/message';
import { allDone, runStopSteps } from '../../runtime/stop-steps';
import { Scheduler, SchedulerSnapshot } from '../../runtime/scheduler';
import { BackendUnavailableError } from '../../runtime/model-errors';
import { InvalidOutputError } from '../../runtime/model-call';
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
import { Office, PendingTeam } from '../office';
import { Logger } from '@ai-office/core/logger';
import { z } from 'zod';
import { ProjectDocument } from '@ai-office/core/project-document';
import { ProjectManager } from './project-manager';
import { answerByTool, answersByTool } from '../answer-tool';
import { SEND_REPLY } from './send-reply';
import {
  PROGRESS_RULES,
  questionsNote,
  officeProgress,
  projectProgress,
} from './progress';
import type { PositionCatalog } from '@ai-office/core/config/positions';
import {
  pinPlaybooks,
  samePins,
  type PlaybookCatalog,
} from '../worker/playbook-pins';
import { WorkerInstance } from '../worker/instance';
import { WorkerSpawner } from '../worker/spawner';
import type {
  ExecutionService,
  ExecutionStatus,
} from '../../runtime/execution/service';
import type { ModelResolver } from '../../runtime/backends/backend-service';
import type { Embedder } from '../../runtime/embedding-service';
import type { WebSearcher } from '../../tools/web-search';
import type { EventSink } from '@ai-office/core/events';
import type { EventScope } from '../base-agent';
import type {
  HiringService,
  InboxService,
  ProjectService,
  SubmitProjectParams,
} from '@ai-office/core/services';
import { NameAllocator } from '@ai-office/core/names';
import { renderTemplate } from '@ai-office/core/template-renderer';
import { Oversight } from './oversight';
import type { MessageRenderer } from '@ai-office/core/message-templates';
import { builtinMessageTemplates } from '@ai-office/core/config/message-templates';
import type {
  ProposalOperation,
  ProposalService,
  TeamProposal,
} from '@ai-office/core/team-proposal';
import type { LessonBook } from '@ai-office/core/config/lessons';
import { LessonDrafter } from './draft-lessons';
import { TaskBoardService } from '../../runtime/task-board';
import { TaskChecks } from '../../runtime/task-checks';
import { isProjectManager } from '@ai-office/core/roles';
import { NotFoundError } from '@ai-office/core/errors';
import {
  CeoContext,
  FINAL_PROJECT_STATES,
  type CEOConfig,
  type GlobalConfig,
} from './context';
import { ProjectLifecycle } from './projects';
import { TeamHiring } from './hiring';
import { TeamProposals } from './team-proposals';
import { OfficeInbox } from './inbox';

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
  /** Gives the CEO and its workers their turns; its own when omitted. */
  scheduler?: Scheduler | undefined;
  /** The office's own folders, which no project may reach. */
  deniedRoots?: readonly string[] | undefined;
}

const StatusReportSchema = z.object({
  status: z.string(),
  done: z.string(),
  next: z.string(),
  blockers: z.string(),
  risks: z.string(),
});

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
export class CEOWorker
  extends BaseAgent
  implements ProjectService, InboxService, HiringService, ProposalService
{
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
  private messageBus: MessageBus;
  private messageHandler = this.handleIncomingMessage.bind(this);
  /** What the CEO's services share, its running state included. */
  private readonly context: CeoContext;
  private readonly projects: ProjectLifecycle;
  private readonly hiring: TeamHiring;
  private readonly proposals: TeamProposals;
  private readonly inbox: OfficeInbox;
  private readonly lessonDrafter: LessonDrafter;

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
      lessons: (position, root) =>
        deps.lessons?.forPosition(position, root) ?? [],
      checks: new TaskChecks({
        database: deps.office.getDatabase(),
        // The spawner is made below, with this board
        execution: () => this.spawner.getExecutionService(),
      }),
    });
    this.oversight = new Oversight({
      board: this.board,
      templates: messageTemplates,
      office: deps.office,
      positions: deps.positions,
      messageBus: deps.messageBus,
      events: deps.events,
      completed: projectId => this.queueLessons(projectId),
    });
    this.lessonDrafter = new LessonDrafter({
      database: deps.office.getDatabase(),
      project: id => deps.office.getProject(id),
      settings: () => deps.globalConfig.lessons,
      lessons: deps.lessons ?? { list: () => [] },
      models: deps.models,
      embeddings: deps.embeddings,
      events: deps.events,
      callModel: (call, options) => this.callModel(call, options),
      beforeStep: this.beforeStep,
      maxTokensPerCall: backend =>
        scheduler.backends.for(backend).maxTokensPerCall,
    });
    this.spawner = new WorkerSpawner(deps.globalConfig, {
      messageBus: deps.messageBus,
      models: deps.models,
      embeddings: deps.embeddings,
      execution: deps.execution,
      search: deps.search,
      store: deps.office.getDatabase(),
      playbooks: deps.playbooks,
      events: deps.events,
      scheduler,
      oversight: this.oversight,
      board: this.board,
      messageTemplates,
      onTerminated: id => this.onWorkerTerminated(id),
      mayRetire: config => this.mayRetireWorker(config),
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
      deniedRoots: deps.deniedRoots ?? [],
      board: this.board,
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
      projectId => this.board.checksBrief(projectId),
      this.beforeStep
    );
    this.projects = new ProjectLifecycle(this.context, this.projectManager);
    this.inbox = new OfficeInbox(this.context);
    this.context.projects = this.projects;
    this.context.hiring = this.hiring;
    this.context.proposals = this.proposals;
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
        user_prompt_extension: this.config.user_prompt_extension || '',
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
    await this.projects.finishCancelled();
    await this.projects.moveStrayWorkers();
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

    Logger.info('CEO agent started', {
      backend: this.config.backend,
      model: this.config.model,
    });
    Logger.debug('CEO initialization details', {
      dataDirectory: this.globalConfig.data_directory,
    });
  }

  /**
   * An idle worker is not retired while its project only waits: for the
   * user, or for a team slot. A project manager stays while its project
   * lasts.
   */
  private mayRetireWorker(config: {
    position: string;
    role?: 'worker' | 'project_manager' | undefined;
    current_project?: string | undefined;
  }): boolean {
    const projectId = config.current_project;
    if (projectId === undefined) return true;
    const status = this.office.getProject(projectId)?.status;
    if (
      isProjectManager(config) &&
      status !== undefined &&
      !FINAL_PROJECT_STATES.includes(status)
    ) {
      return false;
    }
    if (status === 'awaiting_plan_approval' || status === 'paused') {
      return false;
    }
    return this.office.admission(projectId) !== 'queued';
  }

  isRunning(): boolean {
    return this.context.isActive;
  }

  private async onWorkerTerminated(workerId: string): Promise<void> {
    this.office.removeWorker(workerId);
    if (this.context.isStopping) return;
    const record = await this.office.getDatabase().workers.get(workerId);
    if (this.context.leaving.has(record?.config.current_project ?? '')) return;
    await this.board.releaseOwner(workerId).catch((error: unknown) => {
      Logger.warn('Could not release the tasks of a worker', {
        workerId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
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
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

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
          error: error instanceof Error ? error.message : String(error),
        });
        const reason = error instanceof Error ? error.message : String(error);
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

  /** Have lessons drafted from a completed project that opted in. */
  private async queueLessons(projectId: ProjectId): Promise<void> {
    if (!this.lessonDrafter.wanted(projectId)) return;
    await this.enqueueMessage({
      id: newId(),
      type: AgentMessageType.DRAFT_LESSONS,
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
        const projectId = message.payload.projectId;
        this.context.currentProjectId = projectId;
        await this.projectManager.handleAnalyzeProject(projectId);
        return;
      }
      case AgentMessageType.REEVALUATE_PROJECT: {
        const projectId = message.payload.projectId;
        this.context.currentProjectId = projectId;
        await this.projectManager.handleReEvaluateProject(
          projectId,
          (message.payload as { rejection?: string }).rejection
        );
        return;
      }
      case AgentMessageType.DRAFT_LESSONS:
        await this.lessonDrafter.draft(message.payload.projectId);
        return;
      case AgentMessageType.PEER_MESSAGE:
        // Progress reports and notifications from workers
        await this.handleWorkerMessage(message);
        return;
      case AgentMessageType.EXECUTE_TASK:
        await this.handleWorkerRequest(message.payload as Message);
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
   * A worker or the user asked the CEO something, or handed it work. A plan submission
   * was handled when it arrived; anything else gets an answer from the
   * CEO's model, so the asker is never left waiting.
   */
  private async handleWorkerRequest(request: Message): Promise<void> {
    const manager = await this.managerFor(request);
    if (
      request.subject === 'Submit Plan' &&
      request.from !== 'user' &&
      manager === undefined
    ) {
      return;
    }
    // The CEO never manages a project: its workers ask their manager
    if (manager !== undefined) {
      await this.reply(
        request,
        "Ask your project manager: send this to 'pm' with ask_worker."
      );
      return;
    }
    if (this.mastraAgent === null) {
      throw new Error('CEO model is not set up');
    }
    const projectId = projectOf(request);
    const project =
      projectId === undefined ? undefined : this.office.getProject(projectId);
    const byUser = request.from === 'user';
    const context = await this.progressFor(project, byUser);
    const prompt =
      `${byUser ? 'The user' : request.from} asks you (${request.intent}):\n\n${request.markdown}\n\n` +
      `${context}\n\nAnswer briefly and concretely.` +
      (byUser
        ? ''
        : ' If only the user can decide, say so and tell them to use the ask_user tool.');
    const type = this.backendType;
    let answer = '';
    let byTool = false;
    try {
      await this.callModel(
        async (feedback, meter) => {
          const ask =
            feedback === undefined
              ? prompt
              : `${prompt}\n\nYour previous answer was not usable: ${feedback}`;
          answer = '';
          byTool = false;
          if (answersByTool(type)) {
            const reply = await answerByTool(
              this.mastraAgent!,
              ask,
              SEND_REPLY,
              { backendType: type, meter, beforeStep: this.beforeStep }
            );
            if (reply !== undefined) {
              byTool = true;
              answer = reply.given?.message.trim() ?? reply.text;
              return reply.result;
            }
          }
          const response = await this.mastraAgent!.generate([ask], {
            maxSteps: 1,
            onStepFinish: meter.onStepFinish,
            abortSignal: meter.signal,
            prepareStep: this.beforeStep,
          });
          answer = response.text;
          return response;
        },
        {
          projectId,
          validate: () =>
            answer.trim() === ''
              ? `it was empty. ${byTool ? 'Call send_reply with your answer.' : 'Answer in plain text.'}`
              : undefined,
        }
      );
    } catch (error) {
      if (!(error instanceof InvalidOutputError)) throw error;
      // Never an empty reply: the asker would wait on nothing
      Logger.warn('CEO gave no answer to a request', {
        requestId: request.id,
        from: request.from,
      });
      answer =
        'The CEO could not answer this.' +
        (byUser ? '' : ' If only the user can decide, use the ask_user tool.');
    }
    await this.reply(request, answer);
  }

  /**
   * What the CEO may say of the progress: the request's project with its task
   * board, or, when the user asks without one, every open project.
   */
  private async progressFor(
    project: Project | undefined,
    byUser: boolean
  ): Promise<string> {
    if (project !== undefined) {
      const [tasks, workers] = await Promise.all([
        this.board.list(project.id),
        this.office.getDatabase().workers.list(),
      ]);
      const names = new Map(workers.map(w => [w.id, w.config.name]));
      return [
        projectProgress(project, tasks, id => names.get(id) ?? id),
        ...(byUser ? questionsNote(project) : []),
        PROGRESS_RULES,
      ].join('\n\n');
    }
    // Workers hear of their own project only
    if (!byUser) return 'No project is linked to this request.';
    // A failed one too: the user can still have it evaluated again
    const open = this.office
      .listProjects()
      .filter(p => !ENDED_PROJECT_STATES.includes(p.status));
    const projects = await Promise.all(
      open.map(async p => ({ project: p, tasks: await this.board.list(p.id) }))
    );
    return `${officeProgress(projects)}\n\n${PROGRESS_RULES}`;
  }

  private async reply(request: Message, markdown: string): Promise<void> {
    const projectId = projectOf(request);
    await this.messageBus.publish({
      id: newId(),
      from: 'ceo',
      to: request.from,
      intent: 'response',
      subject: replySubject(request.subject),
      markdown,
      replyTo: request.id,
      // In the conversation the user asked in. A worker's answer begins its
      // own: mail waits for what is open before it in its conversation
      threadId: request.from === 'user' ? request.threadId : undefined,
      projectId,
      metadata: projectId === undefined ? undefined : { projectId },
      createdAt: new Date().toISOString(),
    });
  }

  /**
   * The project manager the sender of a request should have asked: set when
   * it is a plain worker whose project has one.
   */
  private async managerFor(request: Message): Promise<string | undefined> {
    const workers = await this.office.getDatabase().workers.listActive();
    const sender = workers.find(w => `worker:${w.id}` === request.from);
    if (sender === undefined || isProjectManager(sender.config)) {
      return undefined;
    }
    const projectId = sender.config.current_project;
    if (projectId === undefined) return undefined;
    return workers.find(
      w => w.config.current_project === projectId && isProjectManager(w.config)
    )?.id;
  }

  /** Mail from workers; the lead managers' reports are recorded. */
  private async handleWorkerMessage(message: AgentMessage): Promise<void> {
    const busMsg = message.payload as Message;
    const projectId = projectOf(busMsg);
    if (projectId === undefined || !this.office.getProject(projectId)) return;
    if (busMsg.metadata?.['report'] !== true) return;
    const report = StatusReportSchema.safeParse(busMsg.metadata['fields']);
    if (!report.success) return;
    Logger.info(`Status report for project ${projectId}`, {
      from: busMsg.from,
      status: report.data.status,
    });
    await this.events.emit({
      type: 'project.status_reported',
      actor: busMsg.from,
      projectId,
      data: report.data,
    });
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
    ceo: CEOState;
  } {
    const scheduler = this.scheduler.snapshot();
    return {
      scheduler: {
        ...scheduler,
        queuedProjects: this.office.queuedProjects(),
      },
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

  /** Take over this office's sandboxes, also those a crash left running. */
  claimSandboxes(officeId: string): void {
    this.spawner.getExecutionService().claim(officeId);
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
  async reloadWorker(target: string): Promise<{
    id: string;
    from: string | undefined;
    to: string;
    /** Whether its template or its playbooks changed. */
    moved: boolean;
  }> {
    const workers = this.office.getActiveWorkers();
    const worker =
      workers.get(target) ??
      Array.from(workers.values()).find(
        w => w.getConfig().name.toLowerCase() === target.toLowerCase()
      );
    if (worker === undefined) throw new NotFoundError('Worker', target);
    const config = worker.getConfig();
    const template = this.positions.find(
      config.position,
      config.root_directory
    );
    if (template === undefined) {
      throw new NotFoundError('Position', config.position);
    }
    const from = config.template_version;
    // Its playbooks move to their latest versions too
    const playbooks = await pinPlaybooks(template.config.playbooks ?? [], {
      catalog: this.playbooks,
      store: this.office.getDatabase().playbookVersions,
      projectRoot: config.root_directory,
    });
    const playbooksMoved = !samePins(playbooks, config.playbook_versions);
    const moved = from !== template.version || playbooksMoved;
    if (moved) {
      await worker.reload(template.config, template.version, playbooks);
      await this.events.emit({
        type: 'worker.reloaded',
        actor: 'user',
        workerId: config.id,
        projectId: config.current_project,
        data: {
          from,
          to: template.version,
          ...(playbooksMoved ? { playbooks } : {}),
        },
      });
    }
    return { id: config.id, from, to: template.version, moved };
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
    }

    // Handle Submit Plan from worker
    if (message.intent === 'request' && message.subject === 'Submit Plan') {
      const projectId = message.metadata?.projectId as string;
      if (projectId) {
        const project = this.office.getProject(projectId);
        if (
          project?.status === 'planning' &&
          (await this.managerFor(message)) === undefined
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

  // The services the CEO composes, as the API and the CLI reach them

  submitProject(
    params: SubmitProjectParams
  ): Promise<{ projectId: ProjectId; projectUrl: string }> {
    return this.projects.submitProject(params);
  }

  addProject(project: Project): Promise<void> {
    return this.projects.addProject(project);
  }

  listProjects(): Project[] {
    return this.projects.listProjects();
  }

  getProject(id: ProjectId): Project | undefined {
    return this.projects.getProject(id);
  }

  updateProject(
    id: ProjectId,
    update: Partial<Project>,
    options?: { acceptOfficeFiles?: boolean | undefined }
  ): Promise<Project> {
    return this.projects.updateProject(id, update, options);
  }

  pauseProject(id: ProjectId): Promise<Project> {
    return this.projects.pauseProject(id);
  }

  resumeProject(id: ProjectId): Promise<void> {
    return this.projects.resumeProject(id);
  }

  answerQuestion(
    id: ProjectId,
    question: string,
    answer: string
  ): Promise<Project> {
    return this.projects.answerQuestion(id, question, answer);
  }

  dismissAmbiguity(id: ProjectId, ambiguity: string): Promise<Project> {
    return this.projects.dismissAmbiguity(id, ambiguity);
  }

  cancelProject(id: ProjectId): Promise<Project> {
    return this.projects.cancelProject(id);
  }

  archiveProject(id: ProjectId): Promise<Project> {
    return this.projects.archiveProject(id);
  }

  deleteProject(id: ProjectId): Promise<void> {
    return this.projects.deleteProject(id);
  }

  setProjectBudget(id: ProjectId, budget: ProjectBudget): Promise<Project> {
    return this.projects.setProjectBudget(id, budget);
  }

  reEvaluateProject(
    id: ProjectId,
    description?: string,
    rejection?: string
  ): Promise<void> {
    return this.projects.reEvaluateProject(id, description, rejection);
  }

  approveProjectPlan(
    id: ProjectId,
    budget?: ProjectBudget,
    plan?: string
  ): Promise<void> {
    return this.projects.approveProjectPlan(id, budget, plan);
  }

  rejectProjectPlan(
    id: ProjectId,
    reason: string,
    plan?: string
  ): Promise<void> {
    return this.projects.rejectProjectPlan(id, reason, plan);
  }

  getProjectTeam(id: ProjectId): PendingTeam | undefined {
    return this.projects.getProjectTeam(id);
  }

  updateProjectTeam(
    id: ProjectId,
    update: Record<string, unknown>
  ): Promise<PendingTeam> {
    return this.projects.updateProjectTeam(id, update);
  }

  approveTeam(
    teamId: TeamId,
    options?: { budget?: ProjectBudget | undefined }
  ): Promise<void> {
    return this.hiring.approveTeam(teamId, options);
  }

  rejectTeam(teamId: TeamId): Promise<void> {
    return this.hiring.rejectTeam(teamId);
  }

  approveStaff(requestId: string): Promise<void> {
    return this.hiring.approveStaff(requestId);
  }

  rejectStaff(requestId: string): Promise<void> {
    return this.hiring.rejectStaff(requestId);
  }

  getTeamProposal(projectId: ProjectId): Promise<TeamProposal> {
    return this.proposals.getTeamProposal(projectId);
  }

  changeTeamProposal(
    projectId: ProjectId,
    operations: readonly ProposalOperation[],
    options?: { dryRun?: boolean | undefined }
  ): Promise<TeamProposal> {
    return this.proposals.changeTeamProposal(projectId, operations, options);
  }

  approveTeamProposal(
    projectId: ProjectId,
    options?: { budget?: ProjectBudget | undefined }
  ): Promise<void> {
    return this.proposals.approveTeamProposal(projectId, options);
  }

  rejectTeamProposal(projectId: ProjectId, reason: string): Promise<void> {
    return this.proposals.rejectTeamProposal(projectId, reason);
  }

  listInbox(): Promise<InboxItem[]> {
    return this.inbox.listInbox();
  }

  respondToInbox(messageId: string, response: string): Promise<void> {
    return this.inbox.respondToInbox(messageId, response);
  }

  dismissInboxItem(messageId: string): Promise<void> {
    return this.inbox.dismissInboxItem(messageId);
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

/** The project a message belongs to. */
function projectOf(message: Message): string | undefined {
  const payload = message.metadata?.['payload'] as
    { projectId?: unknown } | null | undefined;
  const fromMetadata = message.metadata?.['projectId'] ?? payload?.projectId;
  return (
    message.projectId ??
    (typeof fromMetadata === 'string' ? fromMetadata : undefined)
  );
}
