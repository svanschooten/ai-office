/**
 * CEO Agent for AI.Office
 *
 * The central governing agent responsible for project analysis, team management,
 * and coordination of all office activities.
 */

import { newId } from '@ai-office/core/ids';
import {
  AIOfficeError,
  LimitExceededError,
  NotFoundError,
  ValidationError,
  ConflictError,
  UnavailableError,
} from '@ai-office/core/errors';
import {
  ProjectId,
  TeamId,
  Project,
  ProjectBudget,
  InboxItem,
  AgentMessage,
  AgentMessageType,
  MessagePriority,
  ProjectStatus,
} from '@ai-office/core/types';
import {
  InvalidTransition,
  TEAM_PROJECT_STATES,
  TEAM_STATES,
  TeamState,
  nextProjectState,
} from '@ai-office/core/lifecycle';
import {
  MessageBus,
  Address,
  Message,
  InboxMessage,
} from '@ai-office/core/message-bus';
import { BaseAgent } from '../base-agent';
import type { StoredMessage } from '@ai-office/core/message';
import { Scheduler, SchedulerSnapshot } from '../../runtime/scheduler';
import { BackendUnavailableError } from '../../runtime/model-errors';
import {
  FailedInput,
  Turn,
  TurnResult,
  TurnRunner,
  UnhandledMessageError,
  isPermanent,
  turnOptions,
} from '../../runtime/turn-runner';
import { toAgentMessage } from '../../store/repositories/agent-queue';
import { Office, PendingTeam } from '../office';
import { Logger } from '@ai-office/core/logger';
import { notifyUser } from '../../runtime/user-notices';
import { z } from 'zod';
import { createTool } from '@mastra/core/tools';
import * as path from 'path';
import { ProjectDocument } from '@ai-office/core/project-document';
import { ProjectManager } from './project-manager';
import { CEOPositionSchema, GlobalConfigSchema } from '@ai-office/core/config/schemas';
import type { PositionCatalog, Template } from '@ai-office/core/config/positions';
import { WorkerInstance } from '../worker/instance';
import { WorkerSpawner } from '../worker/spawner';
import type {
  ExecutionService,
  ExecutionStatus,
} from '../../runtime/execution/service';
import type { ModelResolver } from '../../runtime/backends/backend-service';
import type { Embedder } from '../../runtime/embedding-service';
import type { EventSink } from '@ai-office/core/events';
import type { EventScope } from '../base-agent';
import {
  PATCHABLE_TEAM_FIELDS,
  type HiringService,
  type InboxService,
  type ProjectService,
  type SubmitProjectParams,
} from '@ai-office/core/services';
import { NameAllocator } from '@ai-office/core/names';
import { renderTemplate } from '@ai-office/core/template-renderer';
import {
  RosterMember,
  renderPlanningKickoff,
  withProjectManagers,
  workstreamNames,
} from './team';
import { Oversight } from './oversight';
import type { MessageRenderer } from '@ai-office/core/message-templates';
import { builtinMessageTemplates } from '@ai-office/core/config/message-templates';
import {
  ProposalContext,
  applyOperations,
  slotsOf,
  validateSlots,
} from './proposals';
import type {
  ProposalOperation,
  ProposalService,
  ProposalState,
  TeamProposal,
  TeamSlot,
} from '@ai-office/core/team-proposal';
import { parseTemplate } from '@ai-office/core/config/template-validation';
import { templateVersion } from '@ai-office/core/config/positions';
import { TaskBoardService } from '../../runtime/task-board';
import { isProjectManager, roleOf } from '@ai-office/core/roles';
import type { Workstream } from '../../store/repositories/teams';
import type { StaffRequest } from '../../store/repositories/staff-requests';

/**
 * Type for CEO configuration
 */
type CEOConfig = z.infer<typeof CEOPositionSchema>;

/**
 * Type for Global configuration
 */
type GlobalConfig = z.infer<typeof GlobalConfigSchema>;

/** What the CEO needs from the office. */
export interface CEODeps {
  office: Office;
  config: CEOConfig;
  globalConfig: GlobalConfig;
  positions: PositionCatalog;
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
  /** Gives the CEO and its workers their turns; its own when omitted. */
  scheduler?: Scheduler | undefined;
}

const StatusReportSchema = z.object({
  status: z.string(),
  done: z.string(),
  next: z.string(),
  blockers: z.string(),
  risks: z.string(),
});

/**
 * CEO Agent class. The composition root creates exactly one per office.
 */
/** How long stopping waits for running turns, unless configured. */
const STOP_GRACE_MS = 30_000;
/** `1` in the office state while the office runs. */
const RUNNING_KEY = 'running';
/** Project states in which a crash can leave work half done. */
const CRASH_PAUSED_STATES: readonly ProjectStatus[] = [
  'staffing',
  'planning',
  'executing',
];

/** States a project is done in; a failed one can still be re-evaluated. */
const ENDED_PROJECT_STATES: readonly ProjectStatus[] = [
  'completed',
  'cancelled',
  'archived',
];
const FINAL_PROJECT_STATES: readonly ProjectStatus[] = [
  ...ENDED_PROJECT_STATES,
  'failed',
];

export class CEOWorker
  extends BaseAgent
  implements ProjectService, InboxService, HiringService, ProposalService
{
  private isActive: boolean = false;
  private currentProjectId: ProjectId | null = null;
  private managedTeams: Set<TeamId> = new Set();
  private office: Office;
  private config: CEOConfig;
  private globalConfig: GlobalConfig;
  private positions: PositionCatalog;
  private spawner: WorkerSpawner;
  private messageTemplates: MessageRenderer;
  private projectManager: ProjectManager;
  private oversight: Oversight;
  /** The projects' task boards. */
  readonly board: TaskBoardService;
  /** Workers terminated while the office stops are not lost. */
  private isStopping = false;
  private messageBus: MessageBus;
  private nameAllocator: NameAllocator;
  private messageHandler = this.handleIncomingMessage.bind(this);
  /** Team approvals hire one after the other, so limits hold. */
  private hiring: Promise<unknown> = Promise.resolve();
  /** Template versions of proposals being kept. */
  private remembering: Promise<void> = Promise.resolve();

  constructor(deps: CEODeps) {
    // The CEO and its workers share one scheduler
    const scheduler = deps.scheduler ?? new Scheduler();
    super(deps.models, deps.events, scheduler);
    this.office = deps.office;
    this.config = deps.config;
    this.globalConfig = deps.globalConfig;
    this.positions = deps.positions;
    this.messageTemplates = deps.messageTemplates ?? builtinMessageTemplates();
    this.messageBus = deps.messageBus;
    this.board = new TaskBoardService({
      database: deps.office.getDatabase(),
      messageBus: deps.messageBus,
      events: deps.events,
      project: id => deps.office.getProject(id),
    });
    this.oversight = new Oversight({
      board: this.board,
      templates: this.messageTemplates,
      office: deps.office,
      positions: deps.positions,
      messageBus: deps.messageBus,
      events: deps.events,
    });
    this.spawner = new WorkerSpawner(deps.globalConfig, {
      messageBus: deps.messageBus,
      models: deps.models,
      embeddings: deps.embeddings,
      execution: deps.execution,
      store: deps.office.getDatabase(),
      events: deps.events,
      scheduler,
      oversight: this.oversight,
      board: this.board,
      messageTemplates: this.messageTemplates,
      onTerminated: id => this.onWorkerTerminated(id),
      mayRetire: config => this.mayRetireWorker(config),
    });
    this.projectManager = new ProjectManager(
      deps.office,
      deps.messageBus,
      deps.positions,
      () => this.mastraAgent,
      () => this.backendType,
      (call, options) => this.callModel(call, options),
      deps.events,
      (project, analysis) => this.proposedSlots(project, analysis),
      this.messageTemplates,
      async projectId => scheduler.budgets?.enforce(projectId)
    );
    this.nameAllocator = new NameAllocator(deps.namesFile);
  }

  /**
   * Start the CEO agent
   */
  async start(): Promise<void> {
    if (this.isActive) {
      throw new ConflictError('CEO agent is already running');
    }

    /**
     * Initialize office (loads projects)
     */
    await this.office.initialize();

    this.isActive = true;
    this.isStopping = false;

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
      tools: {
        get_message_queue: this.createGetQueueTool(),
      },
    });

    const database = this.office.getDatabase();
    const crashed = (await database.state.get(RUNNING_KEY)) === '1';
    await database.state.set(RUNNING_KEY, '1');
    // Before any turn runs, so none works on a project about to pause
    if (crashed) await this.pauseAfterCrash();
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

    await this.restoreTeams();

    Logger.info('CEO agent started', {
      backend: this.config.backend,
      model: this.config.model,
    });
    Logger.debug('CEO initialization details', {
      dataDirectory: this.globalConfig.data_directory,
    });
  }

  /**
   * The office did not stop cleanly: projects that were at work are paused,
   * and wait for the user to look and resume them.
   */
  private async pauseAfterCrash(): Promise<void> {
    for (const project of this.office.listProjects()) {
      if (!CRASH_PAUSED_STATES.includes(project.status)) continue;
      const was = project.status;
      await this.office.pauseBySystem(project.id, 'recovered_after_crash');
      await notifyUser(this.office.getDatabase().messages, {
        subject: 'Project paused after a crash',
        markdown: `The office stopped unexpectedly while project '${project.name ?? project.id}' was ${was}. Check its files, then run \`ai-office project resume ${project.id}\` to carry on.`,
        projectId: project.id,
        metadata: { projectId: project.id },
      });
    }
  }

  /** Rebuild the workers of the projects that are at work. */
  private async restoreTeams(): Promise<void> {
    for (const project of this.office.listProjects()) {
      if (!TEAM_PROJECT_STATES.includes(project.status)) continue;
      try {
        await this.restoreWorkers(project);
        await this.requireManager(project);
      } catch (error) {
        Logger.error(`Could not restore the team of project ${project.id}`, {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  /** Bring back a project's workers that aren't running. */
  private async restoreWorkers(project: Project): Promise<void> {
    const teamId = project.teamId ?? `team-${project.id}`;
    const workers = await this.spawner.recoverWorkers(
      this.positions,
      ({ id, config }) =>
        !this.office.getActiveWorkers().has(id) &&
        (config.current_project === project.id || config.team === teamId)
    );
    if (workers.length === 0) return;
    Logger.info(
      `Recovered ${workers.length} workers for project ${project.id}`
    );
    for (const worker of workers) {
      this.office.addWorker(worker.getConfig().id, worker);
    }
    this.managedTeams.add(teamId);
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
    return this.isActive;
  }

  private async onWorkerTerminated(workerId: string): Promise<void> {
    this.office.removeWorker(workerId);
    if (this.isStopping) return;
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
    if (!this.isActive) return;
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

  public getMessageBus(): MessageBus {
    return this.messageBus;
  }

  private async handleMessage(message: AgentMessage): Promise<void> {
    switch (message.type) {
      case AgentMessageType.ANALYZE_PROJECT: {
        const projectId = message.payload.projectId;
        this.currentProjectId = projectId;
        await this.projectManager.handleAnalyzeProject(projectId);
        return;
      }
      case AgentMessageType.REEVALUATE_PROJECT: {
        const projectId = message.payload.projectId;
        this.currentProjectId = projectId;
        await this.projectManager.handleReEvaluateProject(
          projectId,
          (message.payload as { rejection?: string }).rejection
        );
        return;
      }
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
   * A worker asked the CEO something, or handed it work. A plan submission
   * was handled when it arrived; anything else gets an answer from the
   * CEO's model, so the asker is never left waiting.
   */
  private async handleWorkerRequest(request: Message): Promise<void> {
    const manager = await this.managerFor(request);
    if (request.subject === 'Submit Plan' && manager === undefined) return;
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
    const context =
      project === undefined
        ? 'No project is linked to this request.'
        : `Project ${project.name ?? project.id} (${project.id}), status ${project.status}.\n\n${project.description}`;
    const prompt =
      `${request.from} asks you (${request.intent}):\n\n${request.markdown}\n\n` +
      `${context}\n\nAnswer briefly and concretely. If only the user can ` +
      'decide, say so and tell them to use the ask_user tool.';
    const response = await this.callModel(
      (_feedback, meter) =>
        this.mastraAgent!.generate([prompt], {
          maxSteps: 3,
          onStepFinish: meter.onStepFinish,
          abortSignal: meter.signal,
          prepareStep: this.beforeStep,
        }),
      { projectId }
    );
    await this.reply(request, response.text);
  }

  private async reply(request: Message, markdown: string): Promise<void> {
    const projectId = projectOf(request);
    await this.messageBus.publish({
      id: newId(),
      from: 'ceo',
      to: request.from,
      intent: 'response',
      subject: `Re: ${request.subject}`,
      markdown,
      replyTo: request.id,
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
   * Create a tool for the agent to inspect its own queue
   */
  private createGetQueueTool() {
    return createTool({
      id: 'get_message_queue',
      description: 'Get the current list of pending messages in the CEO queue',
      inputSchema: z.object({}),
      outputSchema: z.object({
        messages: z.array(z.any()),
      }),
      execute: async () => {
        return { messages: await this.getMessageQueue() };
      },
    });
  }

  /**
   * Persist a project state (delegate to Office)
   */
  private async persistProject(projectId: ProjectId): Promise<void> {
    const project = this.office.getProject(projectId);
    if (project) {
      project.updatedAt = new Date().toISOString();
      // An internal save: not a user update, so no project.updated event
      await this.office.saveProject(projectId);
    }
  }

  /**
   * Stop the CEO agent
   */
  async stop(): Promise<void> {
    if (!this.isActive) {
      throw new UnavailableError('CEO agent is not running');
    }

    this.isStopping = true;
    const graceMs =
      this.globalConfig.shutdown?.timeout_seconds === undefined
        ? STOP_GRACE_MS
        : this.globalConfig.shutdown.timeout_seconds * 1000;

    // No new turns; running ones are interrupted, their input waits
    const stuck = await this.scheduler.drain('office stopping', graceMs);
    if (stuck.length > 0) {
      Logger.warn('Stopping with turns still running', { agents: stuck });
    }
    // Workers keep their state, and are rebuilt at the next start
    const left = stuck.length > 0 ? 1000 : graceMs;
    await Promise.all(
      Array.from(this.office.getActiveWorkers().values(), worker =>
        worker.unload(left)
      )
    );
    this.office.getActiveWorkers().clear();

    /**
     * Unregister from message bus
     */
    this.messageBus.unregister('ceo', this.messageHandler);
    for (const project of this.office.listProjects()) {
      this.messageBus.unregister(
        `project:${project.id}` as Address,
        this.messageHandler
      );
    }

    /**
     * Persist all active projects
     */
    for (const project of this.office.listProjects()) {
      if (!FINAL_PROJECT_STATES.includes(project.status)) {
        await this.persistProject(project.id);
      }
    }

    /**
     * Clean up resources
     */
    await this.stopTurns(left);
    await this.office.getDatabase().state.set(RUNNING_KEY, '0');
    this.isActive = false;
    this.currentProjectId = null;
    this.managedTeams.clear();

    Logger.info('CEO agent stopped');
  }

  /**
   * Submit a new project: register it, write its initial project.md and
   * queue the analysis.
   */
  async submitProject(
    params: SubmitProjectParams
  ): Promise<{ projectId: ProjectId; projectUrl: string }> {
    if (!this.isActive) {
      throw new UnavailableError('CEO agent is not running');
    }

    const projectId = newId();
    const now = new Date().toISOString();
    const project: Project = {
      id: projectId,
      name: params.name,
      description: params.description,
      rootDirectory: params.rootDirectory,
      status: 'analyzing',
      createdAt: now,
      updatedAt: now,
    };

    await this.addProject(project);
    const projectUrl = await this.writeInitialProjectDocument(project);

    await this.enqueueMessage({
      id: newId(),
      type: AgentMessageType.ANALYZE_PROJECT,
      sender: 'SYSTEM',
      payload: { projectId },
      priority: MessagePriority.HIGH,
      createdAt: now,
    });

    return { projectId, projectUrl };
  }

  /**
   * Write the initial project.md shown while analysis is pending
   */
  private async writeInitialProjectDocument(project: Project): Promise<string> {
    const document = new ProjectDocument(project.rootDirectory!);
    await document.regenerate(
      () =>
        `# Project: ${project.name ?? 'Analyzing...'}\n` +
        `ID: ${project.id}\n` +
        `Status: ${project.status}\n\n` +
        `## Description\n${project.description}\n\n` +
        `*Analysis in progress...*\n`
    );
    // A file of the project, not a page's `document`
    // nosemgrep: react-unsanitized-method
    await document.writeManifest({
      id: project.id,
      name: project.name ?? '',
      created: project.createdAt,
    });

    return path.relative(process.cwd(), document.path);
  }

  /**
   * Add a project to the office
   */
  public async addProject(project: Project): Promise<void> {
    await this.office.addProject(project);
    this.updateProjectSubscriptions();
  }

  /**
   * Re-evaluate a project based on updated project.md or a new description
   * @param projectId Project ID to re-evaluate
   * @param description Optional description if project.md is missing
   * @param rejection Why the user turned the team proposal down
   */
  async reEvaluateProject(
    projectId: ProjectId,
    description?: string,
    rejection?: string
  ): Promise<void> {
    if (!this.isActive) {
      throw new UnavailableError('CEO agent is not running');
    }

    const project = this.office.getProject(projectId);
    if (!project) {
      throw new NotFoundError('Project', projectId);
    }

    if (description) {
      project.description = description;
    }
    // A project taken up again is searchable again
    this.office.startProjectEngine(projectId);

    if (project.status === 'analyzing') {
      project.updatedAt = new Date().toISOString();
      await this.persistProject(projectId);
    } else {
      await this.office.lifecycle.project(project, 'reevaluate', 'user');
    }

    await this.enqueueMessage({
      id: newId(),
      type: AgentMessageType.REEVALUATE_PROJECT,
      sender: 'user',
      payload: { projectId, rejection },
      priority: MessagePriority.HIGH,
      createdAt: new Date().toISOString(),
    });
  }

  /**
   * Approve a plan for a project
   * @param projectId Project ID to approve plan for
   */
  async approveProjectPlan(
    projectId: ProjectId,
    budget?: ProjectBudget
  ): Promise<void> {
    // The budget comes with the approval: set only if the plan is approved
    await this.projectManager.approveProjectPlan(
      projectId,
      budget === undefined
        ? undefined
        : project => this.setProjectBudget(project.id, budget).then(() => {})
    );
    // Tasks planned beforehand go out now
    await this.board.dispatch(projectId);
  }

  /** Have the lead manager revise the plan the user turned down. */
  async rejectProjectPlan(projectId: ProjectId, reason: string): Promise<void> {
    await this.projectManager.rejectProjectPlan(projectId, reason);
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
  } {
    return {
      scheduler: {
        ...this.scheduler.snapshot(),
        queuedProjects: this.office.queuedProjects(),
      },
      isActive: this.isActive,
      currentProjectId: this.currentProjectId,
      managedTeamsCount: this.managedTeams.size,
      activeWorkersCount: this.office.getActiveWorkers().size,
      isGenerating: this.isGenerating,
    };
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
   * Approve a team proposal
   * @param teamId Team ID to approve
   */
  async approveTeam(
    teamId: TeamId,
    options: { budget?: ProjectBudget | undefined } = {}
  ): Promise<void> {
    const approval = this.hiring.then(() =>
      this.hireTeam(teamId, options.budget)
    );
    this.hiring = approval.catch(() => undefined);
    return approval;
  }

  private async hireTeam(
    teamId: TeamId,
    budget: ProjectBudget | undefined
  ): Promise<void> {
    if (!this.isActive) {
      throw new UnavailableError('CEO agent is not running');
    }

    const pendingTeam = this.office.getTeam(teamId);
    if (!pendingTeam) {
      throw new NotFoundError('Team proposal', teamId);
    }

    // Only a proposal can be approved (anything else is a 409)
    if (pendingTeam.status !== 'proposed') {
      throw new InvalidTransition('team', pendingTeam.status, 'approve');
    }

    const proposed = this.office.getProject(pendingTeam.projectId);
    if (!proposed) {
      throw new NotFoundError('Project', pendingTeam.projectId);
    }
    const proposal = this.proposalOf(proposed, pendingTeam);
    // The versions the user saw, as they will be hired
    const pinned = new Map<string, Template | undefined>();
    for (const slot of proposal.slots) {
      pinned.set(
        slot.slot_id,
        await this.slotTemplate(slot, proposed.rootDirectory)
      );
    }
    validateSlots(proposal.slots, (_id, slot) =>
      slot === undefined ? undefined : pinned.get(slot.slot_id)
    );
    await this.checkHiringLimits(proposal.slots.length);

    Logger.info('Approving team proposal', {
      teamId,
      projectId: pendingTeam.projectId,
    });

    await this.events.emit({
      type: 'team.approved',
      actor: 'user',
      projectId: pendingTeam.projectId,
      data: { teamId },
    });
    const project = this.office.getProject(pendingTeam.projectId);
    if (!project) {
      throw new NotFoundError('Project', pendingTeam.projectId);
    }
    // Check both lifecycles before changing either
    nextProjectState(project.status, 'approve_team');
    const wanted = budget ?? proposal.budget;
    if (wanted !== undefined) await this.applyBudget(project, wanted);
    await this.office.lifecycle.team(teamId, pendingTeam, 'approve', 'user');
    await this.office.lifecycle.project(project, 'approve_team', 'user');
    this.managedTeams.add(teamId);

    await new ProjectDocument(project.rootDirectory).update(doc =>
      doc.setStatus(project.status)
    );

    pendingTeam.proposal = proposal;
    await this.office.saveTeam(teamId, pendingTeam);
    await this.assembleTeam(project, teamId, pendingTeam, proposal.slots);
  }

  /** Hire an approved team and brief its lead. */
  private async assembleTeam(
    project: Project,
    teamId: TeamId,
    team: PendingTeam,
    slots: readonly TeamSlot[]
  ): Promise<void> {
    try {
      const hired = await this.staffTeam(project, teamId, team, slots);

      if (team.status === 'approved') {
        await this.office.lifecycle.team(teamId, team, 'activate', 'ceo');
      }
      await this.office.lifecycle.project(project, 'team_ready', 'ceo');
      Logger.info('Team assembly complete', { teamId });

      // The lead manager plans; it brings in the others as it needs them
      const lead = hired.find(w => w.getConfig().lead === true);
      if (!lead) {
        throw new AIOfficeError(`Team ${teamId} has no lead project manager`);
      }
      await this.kickOff(project, teamId, lead, hired);
    } catch (error) {
      Logger.error('Failed to assemble team', {
        teamId,
        error: error instanceof Error ? error.message : String(error),
      });
      // A pause or a stop meanwhile is not a failure
      if (!this.isStopping && project.status !== 'paused') {
        await this.office.lifecycle
          .project(project, 'fail', 'ceo')
          .catch(() => undefined);
      }
      throw error;
    }

    await this.persistProject(project.id);
  }

  private async kickOff(
    project: Project,
    teamId: TeamId,
    lead: WorkerInstance,
    team: readonly WorkerInstance[]
  ): Promise<void> {
    const members = team.filter(w => w !== lead).map(rosterEntry);
    await this.messageBus.publish({
      id: newId(),
      from: 'ceo',
      to: `worker:${lead.getConfig().id}` as Address,
      intent: 'delegate',
      subject: 'project',
      markdown: renderPlanningKickoff(
        {
          teamId,
          projectTitle: project.name || project.id,
          description: project.description,
          members,
        },
        this.messageTemplates,
        lead.getPosition().messages
      ),
      projectId: project.id,
      metadata: { projectId: project.id, teamMembers: members },
      priority: MessagePriority.HIGH,
      createdAt: new Date().toISOString(),
    });
  }

  /**
   * Hire a team: the managers first, then the workers, spread over the
   * workstreams of the managers after the lead.
   */
  private async staffTeam(
    project: Project,
    teamId: TeamId,
    team: PendingTeam,
    slots: readonly TeamSlot[]
  ): Promise<WorkerInstance[]> {
    const managers = slots.filter(s => s.role === 'project_manager');
    const workers = slots.filter(s => s.role !== 'project_manager');
    const names = workstreamNames(team.analysis, managers.length);
    const workstreams: Workstream[] = [];
    const hired: WorkerInstance[] = [];
    // Hired already, when an assembly cut short is finished
    const present = Array.from(this.office.getActiveWorkers().values()).filter(
      w => w.getConfig().team === teamId
    );
    const claim = (
      slot: TeamSlot,
      legacy: (w: WorkerInstance) => boolean
    ): WorkerInstance | undefined => {
      // Workers hired before slots had ids match by position and place
      const index = present.findIndex(
        w => w.getConfig().slot_id === slot.slot_id
      );
      const at =
        index !== -1
          ? index
          : present.findIndex(
              w =>
                w.getConfig().slot_id === undefined &&
                w.getConfig().position === slot.template_id &&
                legacy(w)
            );
      return at === -1 ? undefined : present.splice(at, 1)[0];
    };

    for (const [index, slot] of managers.entries()) {
      const workstream = index === 0 ? undefined : names[index - 1];
      const worker =
        claim(
          slot,
          w =>
            (w.getConfig().lead === true) === (index === 0) &&
            w.getConfig().workstream === workstream
        ) ??
        (await this.hireWorker(project, teamId, slot, {
          lead: index === 0,
          workstream,
        }));
      hired.push(worker);
      if (workstream !== undefined) {
        workstreams.push({
          name: workstream,
          managerId: worker.getConfig().id,
          workerIds: [],
        });
      }
    }
    // The lead keeps a share of the workers: theirs have no workstream
    for (const [index, slot] of workers.entries()) {
      const stream =
        workstreams.length === 0
          ? undefined
          : workstreams[(index % (workstreams.length + 1)) - 1];
      const worker =
        claim(slot, w => w.getConfig().workstream === stream?.name) ??
        (await this.hireWorker(project, teamId, slot, {
          workstream: stream?.name,
        }));
      hired.push(worker);
      stream?.workerIds.push(worker.getConfig().id);
    }
    if (workstreams.length > 0) {
      team.workstreams = workstreams;
      await this.office.saveTeam(teamId, team);
    }
    return hired;
  }

  private async hireWorker(
    project: Project,
    teamId: TeamId,
    slot: Pick<TeamSlot, 'template_id' | 'reason'> &
      Partial<
        Pick<
          TeamSlot,
          'slot_id' | 'variables' | 'backend' | 'model' | 'template_version'
        >
      >,
    assignment: { lead?: boolean; workstream?: string | undefined }
  ): Promise<WorkerInstance> {
    const template = await this.slotTemplate(slot, project.rootDirectory);
    if (template === undefined) {
      throw new NotFoundError('Position', slot.template_id);
    }
    const position = template.config;
    const role = roleOf(position);
    const name = this.nameAllocator.allocate(
      this.globalConfig.name_collision_strategy
    );
    Logger.info(`Spawning worker: ${name} (${position.id})`);

    const worker = await this.spawner.spawn(name, position, {
      team: teamId,
      rootDirectory: project.rootDirectory,
      projectId: project.id,
      spawnReason: slot.reason.slice(0, 500),
      slotId: slot.slot_id,
      version: template.version,
      backend: slot.backend ?? position.default_backend ?? this.config.backend,
      model: slot.model ?? position.default_model ?? this.config.model,
      role,
      lead: role === 'project_manager' ? assignment.lead === true : undefined,
      workstream: assignment.workstream,
      // An empty value switches off a `{{#lead}}` part of the prompt
      variables:
        role === 'project_manager'
          ? {
              ...slot.variables,
              lead: assignment.lead === true ? 'true' : '',
              workstream: assignment.workstream ?? '',
            }
          : slot.variables,
    });
    this.office.addWorker(worker.getConfig().id, worker);
    return worker;
  }

  /** Hire the staff the user approves, replacing a lost manager. */
  async approveStaff(requestId: string): Promise<void> {
    const approval = this.hiring.then(() => this.hireStaff(requestId));
    this.hiring = approval.catch(() => undefined);
    return approval;
  }

  private async hireStaff(requestId: string): Promise<void> {
    if (!this.isActive) {
      throw new UnavailableError('CEO agent is not running');
    }
    const request = await this.oversight.requireOpenRequest(requestId);
    if (request.status !== 'proposed') {
      throw new InvalidTransition('staff request', request.status, 'approve');
    }
    const project = this.office.getProject(request.projectId);
    const teamId = project?.teamId;
    const team = teamId === undefined ? undefined : this.office.getTeam(teamId);
    if (project === undefined || teamId === undefined || team === undefined) {
      throw new NotFoundError('Project team', request.projectId);
    }
    if (FINAL_PROJECT_STATES.includes(project.status)) {
      throw new InvalidTransition('project', project.status, 'staff');
    }
    const position = this.positions.require(
      request.positionId,
      project.rootDirectory
    );
    const requests = this.office.getDatabase().staffRequests;

    // Checked before anything changes; the manager being replaced makes room
    const current = (
      await this.office.getDatabase().workers.listActive()
    ).filter(w => w.config.team === teamId && w.id !== request.replaces).length;
    await this.checkHiringLimits(request.count, current, request.replaces);
    if (!(await requests.setStatus(requestId, 'proposed', 'approved'))) {
      throw new InvalidTransition('staff request', 'answered', 'approve');
    }
    if (request.replaces !== undefined) {
      await this.office.getActiveWorkers().get(request.replaces)?.terminate();
    }

    const hired: WorkerInstance[] = [];
    try {
      for (let i = 0; i < request.count; i++) {
        hired.push(
          await this.hireAdditional(project, teamId, team, position, request)
        );
      }
    } catch (error) {
      // What could not be hired stays open
      if (hired.length === 0) {
        await requests.setStatus(requestId, 'approved', 'proposed');
      }
      throw error;
    }
    await this.events.emit({
      type: 'staff.approved',
      actor: 'user',
      projectId: project.id,
      data: staffData(request),
    });
    const roster = hired.map(
      w => `${w.getConfig().name} ('${w.getConfig().id}')`
    );
    await this.oversight.answer(
      request,
      `The user approved your staff request. Hired: ${roster.join(', ')}.`
    );

    if (request.replaces === undefined) return;
    if (
      project.status === 'paused' &&
      project.pauseReason === 'project_manager' &&
      (await this.oversight.openRequests(project.id)).every(
        r => r.replaces === undefined
      )
    ) {
      await this.resumeProject(project.id);
    }
    await this.handOver(project, hired[0]!);
  }

  /** One more member of a running team, in the requested place. */
  private async hireAdditional(
    project: Project,
    teamId: TeamId,
    team: PendingTeam,
    position: { id: string; role?: 'worker' | 'project_manager' | undefined },
    request: StaffRequest
  ): Promise<WorkerInstance> {
    const manager = roleOf(position) === 'project_manager';
    let workstream = request.workstream;
    // An added manager owns a workstream of its own
    if (manager && request.replaces === undefined) {
      workstream = `workstream-${(team.workstreams?.length ?? 0) + 1}`;
    }
    const worker = await this.hireWorker(
      project,
      teamId,
      { template_id: position.id, reason: request.reason },
      { lead: manager && request.lead, workstream }
    );
    const id = worker.getConfig().id;
    const streams = [...(team.workstreams ?? [])];
    const index = streams.findIndex(s => s.name === workstream);
    const stream = streams[index];
    if (workstream !== undefined) {
      if (stream === undefined) {
        if (manager) {
          streams.push({ name: workstream, managerId: id, workerIds: [] });
        }
      } else {
        streams[index] = manager
          ? { ...stream, managerId: id }
          : { ...stream, workerIds: [...stream.workerIds, id] };
      }
      team.workstreams = streams;
      await this.office.saveTeam(teamId, team);
    }
    return worker;
  }

  /** Bring a replacement manager up to date. */
  private async handOver(
    project: Project,
    manager: WorkerInstance
  ): Promise<void> {
    const members = Array.from(this.office.getActiveWorkers().values())
      .filter(
        w => w !== manager && w.getConfig().current_project === project.id
      )
      .map(rosterEntry);
    const list = members
      .map(m => `- ${m.name} (${m.position}): use '${m.id}'`)
      .join('\n');
    await this.messageBus.publish({
      id: newId(),
      from: 'ceo',
      to: `worker:${manager.getConfig().id}` as Address,
      intent: 'delegate',
      subject: 'Take over the project',
      markdown: `You replace a project manager of project "${project.name || project.id}". The project is ${project.status}.\n\nThe project objective is: ${project.description}\n\nYour team:\n${list}\n\nRead the project document (manage_project_doc), find where the work stands and carry on from there.`,
      projectId: project.id,
      metadata: { projectId: project.id, teamMembers: members },
      priority: MessagePriority.HIGH,
      createdAt: new Date().toISOString(),
    });
  }

  /** Turn down proposed staff. A project short of a manager stays paused. */
  async rejectStaff(requestId: string): Promise<void> {
    if (!this.isActive) {
      throw new UnavailableError('CEO agent is not running');
    }
    const request = await this.oversight.requireOpenRequest(requestId);
    const requests = this.office.getDatabase().staffRequests;
    if (!(await requests.setStatus(requestId, 'proposed', 'rejected'))) {
      throw new InvalidTransition('staff request', request.status, 'reject');
    }
    await this.events.emit({
      type: 'staff.rejected',
      actor: 'user',
      projectId: request.projectId,
      data: staffData(request),
    });
    await this.oversight.answer(
      request,
      'The user rejected your staff request. Carry on with the team you have.'
    );
  }

  private proposalContext(project: Project): ProposalContext {
    return {
      positions: this.positions,
      projectRoot: project.rootDirectory,
      defaults: { backend: this.config.backend, model: this.config.model },
      checkModel: (backend, model) => void this.models(backend, model),
    };
  }

  private proposedSlots(
    project: Project,
    analysis: PendingTeam['analysis']
  ): TeamSlot[] {
    const withManagers = analysis.team_composition.some(
      m => m.role !== undefined
    )
      ? analysis.team_composition
      : withProjectManagers(analysis, id =>
          this.positions.get(id, project.rootDirectory)
        );
    const slots = slotsOf(withManagers, this.proposalContext(project));
    this.rememberTemplates(project, slots);
    return slots;
  }

  /**
   * Keep the template versions a proposal's slots show, so the team is hired
   * from what the user reviewed even if a template changes meanwhile.
   */
  private rememberTemplates(project: Project, slots: readonly TeamSlot[]) {
    const versions = this.office.getDatabase().templateVersions;
    this.remembering = this.remembering
      .then(async () => {
        for (const slot of slots) {
          const template = this.positions.find(
            slot.template_id,
            project.rootDirectory
          );
          if (template?.version === slot.template_version) {
            await versions.save(template.version, template.config);
          }
        }
      })
      .catch((error: unknown) => {
        Logger.warn('Could not keep the templates of a team proposal', {
          projectId: project.id,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  }

  /**
   * The template a slot is hired from: the version the proposal showed, or
   * the current one when that version is not known.
   */
  private async slotTemplate(
    slot: Pick<TeamSlot, 'template_id'> &
      Partial<Pick<TeamSlot, 'template_version'>>,
    projectRoot: string
  ): Promise<Template | undefined> {
    const current = this.positions.find(slot.template_id, projectRoot);
    const wanted = slot.template_version;
    if (wanted === undefined || wanted === '' || current?.version === wanted) {
      return current;
    }
    await this.remembering;
    const kept = await this.office.getDatabase().templateVersions.get(wanted);
    if (kept === undefined) {
      Logger.warn(
        `Template ${slot.template_id} changed since it was proposed; hiring the current version`,
        { wanted, current: current?.version }
      );
      return current;
    }
    return {
      config: kept,
      version: wanted,
      level: current?.level ?? 'project',
      file: current?.file ?? '',
      warnings: [],
    };
  }

  /** A team's proposal; one saved before proposals had slots gets them now. */
  private proposalOf(project: Project, team: PendingTeam): ProposalState {
    return (
      team.proposal ?? { slots: this.proposedSlots(project, team.analysis) }
    );
  }

  /** A project with its team, proposed or hired. */
  private teamFor(projectId: ProjectId) {
    const project = this.office.getProject(projectId);
    if (!project) throw new NotFoundError('Project', projectId);
    const teamId = project.teamId ?? `team-${projectId}`;
    const team = this.office.getTeam(teamId);
    if (!team) throw new NotFoundError('Team proposal', projectId);
    return { project, teamId, team };
  }

  async getTeamProposal(projectId: ProjectId): Promise<TeamProposal> {
    const { project, teamId, team } = this.teamFor(projectId);
    return describeProposal(
      projectId,
      teamId,
      team.status,
      this.proposalOf(project, team)
    );
  }

  async changeTeamProposal(
    projectId: ProjectId,
    operations: readonly ProposalOperation[],
    options: { dryRun?: boolean | undefined } = {}
  ): Promise<TeamProposal> {
    // Not while the team is being hired
    const run = this.hiring.then(() =>
      this.applyProposalChange(projectId, operations, options.dryRun === true)
    );
    this.hiring = run.catch(() => undefined);
    return run;
  }

  private async applyProposalChange(
    projectId: ProjectId,
    operations: readonly ProposalOperation[],
    dryRun: boolean
  ): Promise<TeamProposal> {
    if (!this.isActive) {
      throw new UnavailableError('CEO agent is not running');
    }
    const { project, teamId, team } = this.teamFor(projectId);
    if (team.status !== 'proposed') {
      throw new InvalidTransition('team', team.status, 'change');
    }
    const { state, templates } = applyOperations(
      this.proposalOf(project, team),
      operations,
      this.proposalContext(project)
    );
    const result = describeProposal(projectId, teamId, team.status, state);
    if (dryRun) return result;

    for (const source of templates) {
      this.saveProjectTemplate(source, project);
    }
    team.proposal = state;
    await this.office.saveTeam(teamId, team);
    this.rememberTemplates(project, state.slots);
    for (const operation of operations) {
      await this.events.emit({
        type: 'team.overridden',
        actor: 'user',
        projectId,
        data: overrideData(teamId, operation),
      });
    }
    await new ProjectDocument(project.rootDirectory).update(doc =>
      doc.set(
        'Team Proposal',
        state.slots
          .map(s => `- **${s.template_id}** (${s.slot_id}): ${s.reason}`)
          .join('\n')
      )
    );
    return result;
  }

  /** Save a custom template in the project, unless it is there already. */
  private saveProjectTemplate(source: string, project: Project): void {
    const { config } = parseTemplate(source);
    const existing = this.positions.find(config.id, project.rootDirectory);
    if (
      existing?.level === 'project' &&
      existing.version === templateVersion(config)
    ) {
      return;
    }
    if (this.positions.save === undefined) {
      throw new AIOfficeError('Custom templates can not be saved here');
    }
    this.positions.save(source, { projectRoot: project.rootDirectory });
  }

  async approveTeamProposal(
    projectId: ProjectId,
    options: { budget?: ProjectBudget | undefined } = {}
  ): Promise<void> {
    await this.approveTeam(this.teamFor(projectId).teamId, options);
  }

  /** Turn a proposal down; the CEO makes a new one with the reason. */
  async rejectTeamProposal(
    projectId: ProjectId,
    reason: string
  ): Promise<void> {
    const run = this.hiring.then(async () => {
      if (!this.isActive) {
        throw new UnavailableError('CEO agent is not running');
      }
      const { project, teamId, team } = this.teamFor(projectId);
      if (team.status !== 'proposed') {
        throw new InvalidTransition('team', team.status, 'reject');
      }
      nextProjectState(project.status, 'reevaluate');
      await this.office.lifecycle.team(teamId, team, 'disband', 'user');
      await this.office.deleteTeam(teamId);
      await this.events.emit({
        type: 'team.rejected',
        actor: 'user',
        projectId,
        data: { teamId, reason },
      });
      await this.reEvaluateProject(projectId, undefined, reason);
    });
    this.hiring = run.catch(() => undefined);
    return run;
  }

  /**
   * Change a project's budget. Limits left out stay as they are; the user is
   * warned again when the new budget runs low.
   */
  async setProjectBudget(
    projectId: ProjectId,
    budget: ProjectBudget
  ): Promise<Project> {
    const project = this.office.getProject(projectId);
    if (!project) throw new NotFoundError('Project', projectId);
    this.requireNotArchived(projectId, 'budget');
    await this.applyBudget(project, budget);
    await this.events.emit({
      type: 'project.updated',
      actor: 'user',
      projectId,
      data: { fields: ['budget'] },
    });
    return project;
  }

  private async applyBudget(
    project: Project,
    budget: ProjectBudget
  ): Promise<void> {
    project.budget = { ...project.budget, ...budget, warned: false };
    await this.persistProject(project.id);
  }

  /**
   * Refuse to hire a team that would pass `max_workers_per_team` or
   * `max_total_workers`. Workers of ended projects rest and don't count.
   */
  private async checkHiringLimits(
    size: number,
    /** Already in the team. */
    inTeam = 0,
    /** A worker that leaves as these are hired. */
    leaving?: string
  ): Promise<void> {
    const perTeam = this.globalConfig.max_workers_per_team;
    if (perTeam !== undefined && inTeam + size > perTeam) {
      throw new LimitExceededError(
        `The team needs ${inTeam + size} workers; max_workers_per_team is ${perTeam}`
      );
    }
    const total = this.globalConfig.max_total_workers;
    if (total === undefined) return;
    const hired = await this.office.getDatabase().workers.listActive();
    const working = hired.filter(w => {
      if (w.id === leaving) return false;
      const project = w.currentProject ?? w.config.current_project;
      const status =
        project === undefined
          ? undefined
          : this.office.getProject(project)?.status;
      return status === undefined || !FINAL_PROJECT_STATES.includes(status);
    }).length;
    if (working + size > total) {
      throw new LimitExceededError(
        `Hiring ${size} workers would make ${working + size}; max_total_workers is ${total}`
      );
    }
  }

  /**
   * Reject a team proposal
   * @param teamId Team ID to reject
   */
  async rejectTeam(teamId: TeamId): Promise<void> {
    if (!this.isActive) {
      throw new UnavailableError('CEO agent is not running');
    }

    const pendingTeam = this.office.getTeam(teamId);
    if (!pendingTeam) {
      throw new NotFoundError('Team proposal', teamId);
    }

    // Only a proposal can be rejected: a team that was approved has workers
    if (pendingTeam.status !== 'proposed') {
      throw new InvalidTransition('team', pendingTeam.status, 'reject');
    }

    // Check the project can fail before changing the team
    const project = this.office.getProject(pendingTeam.projectId);
    if (project) nextProjectState(project.status, 'fail');
    await this.office.lifecycle.team(teamId, pendingTeam, 'disband', 'user');
    if (project) {
      // The project can be re-evaluated and proposed again
      await this.office.lifecycle.project(project, 'fail', 'user');
    }

    await this.office.deleteTeam(teamId);
    await this.events.emit({
      type: 'team.rejected',
      actor: 'user',
      projectId: pendingTeam.projectId,
      data: { teamId },
    });
    if (this.currentProjectId === pendingTeam.projectId) {
      this.currentProjectId = null;
    }

    Logger.info('Team proposal rejected', { teamId });
  }

  /**
   * List all projects
   */
  public listProjects(): Project[] {
    return this.office.listProjects();
  }

  /**
   * Get a project by ID
   */
  public getProject(id: ProjectId): Project | undefined {
    return this.office.getProject(id);
  }

  /**
   * Update a project
   */
  public async updateProject(
    id: ProjectId,
    update: Partial<Project>
  ): Promise<Project> {
    this.requireNotArchived(id, 'update');
    const project = await this.office.updateProject(id, update);
    this.updateProjectSubscriptions();
    return project;
  }

  /** An archived project is history: it can be read and deleted only. */
  private requireNotArchived(id: ProjectId, operation: string): void {
    if (this.office.getProject(id)?.status === 'archived') {
      throw new InvalidTransition('project', 'archived', operation);
    }
  }

  /**
   * Archive a project that has ended: its workers are terminated, its
   * history is kept and it becomes read-only.
   */
  async archiveProject(id: ProjectId): Promise<Project> {
    if (!this.isActive) {
      throw new UnavailableError('CEO agent is not running');
    }
    const project = this.office.getProject(id);
    if (!project) throw new NotFoundError('Project', id);
    // Refused before anything is touched
    nextProjectState(project.status, 'archive');

    const database = this.office.getDatabase();
    for (const record of await database.workers.listActive()) {
      if (record.config.current_project !== id) continue;
      const active = this.office.getActiveWorkers().get(record.id);
      if (active !== undefined) await active.terminate();
      else {
        await this.office.lifecycle.worker(record.id, 'terminate', 'user');
      }
    }
    for (const request of await this.oversight.openRequests(id)) {
      await database.staffRequests.setStatus(
        request.id,
        'proposed',
        'rejected'
      );
    }
    const team =
      project.teamId === undefined
        ? undefined
        : this.office.getTeam(project.teamId);
    if (team !== undefined && team.status !== 'disbanded') {
      await this.office.lifecycle.team(
        project.teamId!,
        team,
        'disband',
        'user'
      );
    }
    await this.office.lifecycle.project(project, 'archive', 'user');
    await this.events.emit({
      type: 'project.archived',
      actor: 'user',
      projectId: id,
      data: {},
    });
    await new ProjectDocument(project.rootDirectory).update(doc =>
      doc.setStatus(project.status)
    );
    await this.office.stopProjectEngine(id);
    this.positions.release?.(project.rootDirectory);
    this.updateProjectSubscriptions();
    return project;
  }

  /**
   * Pause a project
   */
  public async pauseProject(id: ProjectId): Promise<Project> {
    const project = await this.office.pauseProject(id);
    this.updateProjectSubscriptions();
    return project;
  }

  /**
   * Delete a project
   */
  public async deleteProject(id: ProjectId): Promise<void> {
    const root = this.office.getProject(id)?.rootDirectory;
    if (root !== undefined) this.positions.release?.(root);
    this.messageBus.unregister(`project:${id}` as Address, this.messageHandler);
    // Also removes the project's analysis and team proposals
    await this.office.deleteProject(id);
  }

  /**
   * Resume a paused or interrupted project
   * @param projectId Project ID to resume
   */
  async resumeProject(projectId: ProjectId): Promise<void> {
    if (!this.isActive) {
      throw new UnavailableError('CEO agent is not running');
    }

    const project = this.office.getProject(projectId);
    if (!project) {
      throw new NotFoundError('Project', projectId);
    }

    this.office.startProjectEngine(projectId);
    Logger.info(
      `Resuming project ${projectId} (current status: ${project.status})`,
      {
        projectId,
      }
    );
    if (
      project.status === 'paused' &&
      (await this.oversight.openRequests(projectId)).some(
        r => r.replaces !== undefined
      )
    ) {
      throw new LimitExceededError(
        `Project ${projectId} waits for a new project manager. Approve the replacement first (see ai-office inbox list).`
      );
    }
    if (project.status === 'paused') {
      const over = await this.scheduler.budgets?.over(projectId);
      if (over !== undefined) {
        throw new LimitExceededError(
          `Project ${projectId} is over its budget (${over}). Raise it first: ai-office project budget ${projectId}`
        );
      }
    }
    await this.events.emit({
      type: 'project.resumed',
      actor: 'user',
      projectId,
      data: {},
    });

    // A paused project goes back to the state it was paused from
    if (project.status === 'paused') {
      await this.office.lifecycle.project(project, 'resume', 'user');
      this.updateProjectSubscriptions();
    } else if (ENDED_PROJECT_STATES.includes(project.status)) {
      // Ended projects cannot resume (an invalid transition, so a 409)
      nextProjectState(project.status, 'resume');
    }

    // Workers exist from staffing on: bring back the ones that were running
    if (TEAM_PROJECT_STATES.includes(project.status)) {
      await this.restoreWorkers(project);
    }

    await this.requireManager(project);
    if (project.status === 'executing') await this.board.dispatch(projectId);
    if (project.status === 'staffing') await this.resumeStaffing(project);
    if (project.status === 'planning') await this.ensurePlanning(project);

    /**
     * Only a project that is still being analysed, or failed, is analysed
     * again; one that has moved on continues where it was.
     */
    if (
      project.status === 'failed' ||
      (project.status === 'analyzing' &&
        !(await this.hasQueuedAnalysis(projectId)))
    ) {
      const hasDocument = await new ProjectDocument(
        project.rootDirectory
      ).exists();
      await this.reEvaluateProject(
        projectId,
        hasDocument ? undefined : project.description
      );
    }

    await this.persistProject(projectId);
    Logger.info(`Project ${projectId} resumption process initiated`);
  }

  private async hasQueuedAnalysis(projectId: ProjectId): Promise<boolean> {
    return (await this.getMessageQueue()).some(
      m =>
        (m.type === AgentMessageType.ANALYZE_PROJECT ||
          m.type === AgentMessageType.REEVALUATE_PROJECT) &&
        (m.payload as { projectId?: string }).projectId === projectId
    );
  }

  /** Finish hiring a team whose assembly was cut short. */
  private async resumeStaffing(project: Project): Promise<void> {
    const teamId = project.teamId ?? `team-${project.id}`;
    const team = this.office.getTeam(teamId);
    if (team === undefined) return;
    const run = this.hiring.then(async () => {
      if (project.status !== 'staffing') return;
      await this.assembleTeam(
        project,
        teamId,
        team,
        this.proposalOf(project, team).slots
      );
    });
    this.hiring = run.catch(() => undefined);
    await run;
  }

  /** The lead of a project in planning has its kick-off, or gets it now. */
  private async ensurePlanning(project: Project): Promise<void> {
    const team = Array.from(this.office.getActiveWorkers().values()).filter(
      w => w.getConfig().current_project === project.id
    );
    const lead = team.find(w => w.getConfig().lead === true);
    if (lead === undefined) return;
    const mail = await this.office
      .getDatabase()
      .messages.mailbox(`worker:${lead.getConfig().id}`);
    if (mail.some(m => m.from === 'ceo')) return;
    await this.kickOff(project, project.teamId!, lead, team);
  }

  /**
   * A staffed project can't go on without a project manager: one that lost
   * all of them (a rejected replacement, say) gets a new proposal.
   */
  private async requireManager(project: Project): Promise<void> {
    if (!TEAM_PROJECT_STATES.includes(project.status)) return;
    const members = (
      await this.office.getDatabase().workers.listActive()
    ).filter(w => w.config.current_project === project.id);
    if (members.some(w => isProjectManager(w.config))) return;
    const lost = (await this.office.getDatabase().workers.list()).filter(
      w => w.config.current_project === project.id && isProjectManager(w.config)
    );
    // The latest one: earlier managers were replaced already
    lost.reverse();
    const last = lost.find(w => w.config.lead !== false) ?? lost[0];
    if (last === undefined) return;
    await this.managerLost(last.id, 'the team has no project manager');
    throw new LimitExceededError(
      `Project ${project.id} has no project manager. Approve the proposed replacement (see ai-office inbox list).`
    );
  }

  /**
   * Move a worker, by id or name, to the latest version of its template from
   * its next turn on.
   */
  async reloadWorker(
    target: string
  ): Promise<{ id: string; from: string | undefined; to: string }> {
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
    if (from !== template.version) {
      await worker.reload(template.config, template.version);
      await this.events.emit({
        type: 'worker.reloaded',
        actor: 'user',
        workerId: config.id,
        projectId: config.current_project,
        data: { from, to: template.version },
      });
    }
    return { id: config.id, from, to: template.version };
  }

  /**
   * Get the team for a project
   */
  public getProjectTeam(projectId: ProjectId) {
    const project = this.office.getProject(projectId);
    if (!project?.teamId) {
      return undefined;
    }
    return this.office.getTeam(project.teamId);
  }

  /**
   * Update the team for a project. Only the fields in
   * `PATCHABLE_TEAM_FIELDS` can change; anything else is rejected.
   */
  public async updateProjectTeam(
    projectId: ProjectId,
    update: Record<string, unknown>
  ) {
    const project = this.office.getProject(projectId);
    const team = this.getProjectTeam(projectId);
    if (!team || !project?.teamId) {
      throw new NotFoundError('Team', projectId);
    }
    for (const [field, value] of Object.entries(update)) {
      if (!(PATCHABLE_TEAM_FIELDS as readonly string[]).includes(field)) {
        throw new ValidationError(field, 'cannot be changed');
      }
      if (typeof value !== 'string' || value === '') {
        throw new ValidationError(field, 'must be a non-empty string');
      }
    }
    const status = update.status;
    if (typeof status === 'string') {
      if (!(TEAM_STATES as readonly string[]).includes(status)) {
        throw new ValidationError(
          'status',
          `must be one of ${TEAM_STATES.join(', ')}`
        );
      }
      await this.changeTeamState(
        projectId,
        project.teamId,
        team,
        status as TeamState
      );
    }
    await this.events.emit({
      type: 'team.updated',
      actor: 'user',
      projectId,
      data: { teamId: project.teamId, fields: Object.keys(update).sort() },
    });
    return this.office.getTeam(project.teamId) ?? team;
  }

  /**
   * A status a user asks for goes through the operation that leads there:
   * `approved` approves (and staffs) the team, `disbanded` rejects a proposal
   * or disbands the team of a project that has ended. A team becomes
   * `active` only when the CEO has staffed it.
   */
  private async changeTeamState(
    projectId: ProjectId,
    teamId: TeamId,
    team: PendingTeam,
    to: TeamState
  ): Promise<void> {
    if (to === 'approved' && team.status === 'proposed') {
      await this.approveTeam(teamId);
      return;
    }
    if (to === 'disbanded' && team.status === 'proposed') {
      await this.rejectTeam(teamId);
      return;
    }
    const project = this.office.getProject(projectId);
    if (
      to === 'disbanded' &&
      project !== undefined &&
      FINAL_PROJECT_STATES.includes(project.status)
    ) {
      await this.office.lifecycle.team(teamId, team, 'disband', 'user');
      return;
    }
    throw new InvalidTransition(
      'team',
      team.status,
      project !== undefined && to === 'disbanded'
        ? `disband (project is ${project.status})`
        : `move to ${to}:`
    );
  }

  /**
   * List incoming questions
   */
  public async listInbox(): Promise<InboxItem[]> {
    const questionsMap = new Map<string, InboxItem>();

    // 1. Message Bus Inbox
    const busInbox = await this.office.getDatabase().getInbox();
    for (const msg of busInbox) {
      if (msg.status === 'awaiting_user') {
        // A worker's question for the user
        questionsMap.set(msg.id, {
          id: msg.id,
          senderId: msg.from,
          senderName: (msg.metadata?.workerName as string) || msg.from,
          text: msg.markdown,
          projectId: msg.projectId,
          createdAt: msg.receivedAt,
        });
      } else if (msg.status === 'pending' && msg.intent === 'escalation') {
        questionsMap.set(msg.id, {
          id: msg.id,
          senderId: msg.from,
          senderName: (msg.metadata?.workerName as string) || msg.from,
          text: `${msg.subject}\n\n${msg.markdown}`,
          projectId: msg.projectId,
          fields: msg.metadata?.['fields'] as
            Record<string, unknown> | undefined,
          createdAt: msg.receivedAt,
        });
      } else if (msg.status === 'pending') {
        questionsMap.set(msg.id, {
          id: msg.id,
          senderId: msg.from,
          senderName: msg.from,
          text: `[${msg.intent}] ${msg.subject}: ${msg.markdown.substring(0, 100)}${msg.markdown.length > 100 ? '...' : ''}`,
          projectId: msg.projectId,
          createdAt: msg.receivedAt,
        });
      }
    }

    // 2. Worker state (awaiting input)
    for (const [workerId, worker] of this.office.getActiveWorkers().entries()) {
      if (await worker.isAwaitingInput()) {
        const questionText = await worker.getLastQuestion();
        const config = worker.getConfig();
        const id = `q-worker-status-${workerId}`;
        const question: InboxItem = {
          id,
          senderId: workerId,
          senderName: config.name,
          text: questionText || 'Awaiting input...',
          createdAt: new Date().toISOString(),
        };

        if (config.current_project) {
          question.projectId = config.current_project;
        }

        questionsMap.set(id, question);
      }
    }

    // 2. CEO ambiguities
    for (const [projectId, analysis] of this.office.listAnalyses()) {
      if (analysis.ambiguities && analysis.ambiguities.length > 0) {
        const id = `q-ceo-${projectId}`;
        questionsMap.set(id, {
          id,
          senderId: 'ceo',
          senderName: 'CEO',
          text: `Ambiguities in project ${projectId}: ${analysis.ambiguities.join(', ')}`,
          projectId,
          createdAt: new Date().toISOString(),
        });
      }
    }

    // 3. Team proposals awaiting approval
    for (const [teamId, teamInfo] of this.office.listTeams()) {
      if (teamInfo.status === 'proposed') {
        const id = `q-approval-${teamId}`;
        questionsMap.set(id, {
          id,
          senderId: 'ceo',
          senderName: 'CEO',
          text: `Team proposal ${teamId} for project ${teamInfo.projectId} requires approval`,
          projectId: teamInfo.projectId,
          createdAt: new Date().toISOString(),
        });
      }
    }

    // Staff proposed for a running team
    for (const request of await this.oversight.openRequests()) {
      questionsMap.set(request.id, {
        id: request.id,
        senderId: 'ceo',
        senderName: 'CEO',
        text: `${request.replaces === undefined ? 'Staff request' : 'Replacement'}: ${request.count} x ${request.positionId} for project ${request.projectId}. ${request.reason}. Run 'ai-office approve staff ${request.id}' or 'ai-office reject staff ${request.id}'.`,
        projectId: request.projectId,
        createdAt: request.createdAt,
      });
    }

    // 4. Resumption prompts for paused or interrupted projects
    for (const project of this.office.listProjects()) {
      const isInterrupted =
        TEAM_PROJECT_STATES.includes(project.status) &&
        this.currentProjectId !== project.id &&
        !Array.from(this.office.getActiveWorkers().values()).some(
          w => w.getConfig().current_project === project.id
        );

      if (project.status === 'paused' || isInterrupted) {
        const id = `resume-${project.id}`;
        let reason =
          project.status === 'paused' ? 'is paused' : 'was interrupted';
        let action = `Run 'ai-office project resume ${project.id}' to continue.`;
        if (project.pauseReason === 'recovered_after_crash') {
          reason = 'was paused after a crash';
        }

        if (project.status === 'awaiting_plan_approval') {
          reason = 'is awaiting plan approval';
          action = `Run 'ai-office approve plan ${project.id}' to approve the plan and start execution.`;
        }

        questionsMap.set(id, {
          id,
          senderId: 'ceo',
          senderName: 'CEO',
          text: `Project '${project.name || project.id}' ${reason}. ${action}`,
          projectId: project.id,
          createdAt: project.updatedAt,
        });
      }
    }

    return Array.from(questionsMap.values());
  }

  /**
   * Respond to an inbox item
   * @param messageId Message ID to respond to
   * @param response Response text
   */
  public async respondToInbox(
    messageId: string,
    response: string
  ): Promise<void> {
    if (!this.isActive) {
      throw new UnavailableError('CEO agent is not running');
    }

    // 1. Try to find the message in the Message Bus inbox
    const busInbox = await this.office.getDatabase().getInbox();
    const originalMessage = busInbox.find(m => m.id === messageId);

    if (originalMessage) {
      Logger.info(`CEO is responding to message ${messageId}`, {
        to: originalMessage.from,
      });

      await this.messageBus.publish({
        id: newId(),
        from: 'ceo',
        to: originalMessage.from,
        intent: 'response',
        subject: `Re: ${originalMessage.subject}`,
        markdown: response,
        replyTo: messageId,
        projectId: originalMessage.projectId,
        createdAt: new Date().toISOString(),
      });

      await this.office
        .getDatabase()
        .updateInboxMessageStatus(messageId, 'completed');

      return;
    }

    // 2. Handle synthetic IDs
    if (messageId.startsWith('q-approval-')) {
      throw new ConflictError(
        `This is a team approval request. Please use 'ai-office approve team ${messageId.replace('q-approval-team-', '')}' instead.`
      );
    }

    if (messageId.startsWith('staff-')) {
      throw new ConflictError(
        `This is a staff proposal. Please use 'ai-office approve staff ${messageId}' or 'ai-office reject staff ${messageId}'.`
      );
    }

    if (messageId.startsWith('resume-')) {
      throw new ConflictError(
        `This is a project resumption prompt. Please use 'ai-office project resume ${messageId.replace('resume-', '')}' instead.`
      );
    }

    if (messageId.startsWith('q-ceo-')) {
      throw new ConflictError(
        `This is a CEO ambiguity prompt. Please use 'ai-office project re-evaluate ${messageId.replace('q-ceo-', '')}' instead.`
      );
    }

    throw new NotFoundError('Inbox item', messageId);
  }

  /**
   * Dismiss an inbox item
   * @param messageId Message ID to dismiss
   */
  public async dismissInboxItem(messageId: string): Promise<void> {
    if (!this.isActive) {
      throw new UnavailableError('CEO agent is not running');
    }

    // 1. Try to find the message in the Message Bus inbox
    const busInbox = await this.office.getDatabase().getInbox();
    const originalMessage = busInbox.find(m => m.id === messageId);

    if (originalMessage) {
      Logger.info(`CEO is dismissing message ${messageId}`);

      await this.office
        .getDatabase()
        .updateInboxMessageStatus(messageId, 'completed');

      return;
    }

    // 2. Handle synthetic IDs
    if (messageId.startsWith('q-approval-')) {
      throw new ConflictError(
        `This is a team approval request. Use 'ai-office approve team' to approve or it will stay in the inbox.`
      );
    }

    if (messageId.startsWith('staff-')) {
      throw new ConflictError(
        `This is a staff proposal. Use 'ai-office approve staff' or 'ai-office reject staff'.`
      );
    }

    if (messageId.startsWith('resume-')) {
      throw new ConflictError(
        `This is a project resumption prompt. Use 'ai-office project resume' to continue.`
      );
    }

    if (messageId.startsWith('q-ceo-')) {
      throw new ConflictError(
        `This is a CEO ambiguity prompt. Use 'ai-office project re-evaluate' to resolve.`
      );
    }

    throw new NotFoundError('Inbox item', messageId);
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
    if (!this.isActive) return;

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

function describeProposal(
  projectId: ProjectId,
  teamId: TeamId,
  status: string,
  state: ProposalState
): TeamProposal {
  return {
    projectId,
    teamId,
    status,
    project_managers: state.slots.filter(s => s.role === 'project_manager')
      .length,
    ...state,
  };
}

/** An operation as it is recorded; custom templates by id only. */
function overrideData(teamId: TeamId, operation: ProposalOperation) {
  const { op, ...rest } = operation;
  const {
    slot_id: slotId,
    template_id: templateId,
    template,
    ...detail
  } = rest as Record<string, unknown>;
  return {
    teamId,
    operation: op,
    slotId: slotId as string | undefined,
    templateId:
      (templateId as string | undefined) ??
      (typeof template === 'string'
        ? parseTemplate(template).config.id
        : undefined),
    detail,
  };
}

function rosterEntry(worker: WorkerInstance): RosterMember {
  const config = worker.getConfig();
  return {
    id: config.id,
    name: config.name,
    position: worker.getPosition().id,
    role: isProjectManager(config) ? 'project_manager' : 'worker',
    workstream: config.workstream,
  };
}

function staffData(request: StaffRequest) {
  return {
    requestId: request.id,
    positionId: request.positionId,
    count: request.count,
    replaces: request.replaces,
  };
}

/** A worker's question for the user, sent through the CEO. */
function isQuestion(message: Message): boolean {
  return message.intent === 'request' && message.subject === 'Question';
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
