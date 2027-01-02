/**
 * What the CEO's services share: the office and the services it runs on, the
 * CEO's running state, and the queue that team changes take one at a time.
 * The CEO creates one and hands it to each of its services.
 */
import type { Attachments } from '../../runtime/attachments';
import { statSync } from 'node:fs';
import { UnprocessableError } from '@svanschooten/ai-office-core/errors';
import {
  chooseModel,
  NO_MODEL,
  positionChoice,
} from '@svanschooten/ai-office-core/config/model-choice';
import { ProjectDocument } from '@svanschooten/ai-office-core/project-document';
import { ENDED_PROJECT_STATES } from '@svanschooten/ai-office-core/lifecycle';
import {
  ConflictError,
  UnavailableError,
} from '@svanschooten/ai-office-core/errors';
import { dataFolderClash } from '../../runtime/data-folder';
import type { MessageBus } from '@svanschooten/ai-office-core/message-bus';
import type { MessageRenderer } from '@svanschooten/ai-office-core/message-templates';
import type { NameAllocator } from '@svanschooten/ai-office-core/names';
import type {
  PositionCatalog,
  PositionConfig,
  Template,
} from '@svanschooten/ai-office-core/config/positions';
import type { PlaybookCatalog } from '../worker/playbook-pins';
import type {
  CEOPositionSchema,
  GlobalConfigSchema,
} from '@svanschooten/ai-office-core/config/schemas';
import type { EventSink } from '@svanschooten/ai-office-core/events';
import type {
  TeamSlot,
  ProposalState,
} from '@svanschooten/ai-office-core/team-proposal';
import type {
  AgentMessage,
  Project,
  ProjectBudget,
  ProjectId,
  ProjectStatus,
  TeamId,
} from '@svanschooten/ai-office-core/types';
import {
  TEXT_RULE_WORDS,
  type TextRule,
} from '@svanschooten/ai-office-core/text-rule';
import type { z } from 'zod';
import type { ModelResolver } from '../../runtime/backends/backend-service';
import type { ConnectionGiver } from '../../runtime/connections';
import type { Scheduler } from '../../runtime/scheduler';
import type { SavePoints } from '../../runtime/save-points/service';
import type { TaskBoardService } from '../../runtime/task-board';
import { TextRuleError, type TextRules } from '../../runtime/text-rules';
import type { Office, PendingTeam } from '../office';
import type { WorkerSpawner } from '../worker/spawner';
import type { Oversight } from './oversight';

export type CEOConfig = z.infer<typeof CEOPositionSchema>;
export type GlobalConfig = z.infer<typeof GlobalConfigSchema>;

/** Project states in which a crash can leave work half done. */
export const CRASH_PAUSED_STATES: readonly ProjectStatus[] = [
  'staffing',
  'planning',
  'executing',
];

export const FINAL_PROJECT_STATES: readonly ProjectStatus[] = [
  ...ENDED_PROJECT_STATES,
  'failed',
];

/*
 * The services call each other both ways: approving staff resumes a project,
 * rejecting a proposal re-evaluates one, a team's status changes by approving
 * or rejecting it. Each asks of the others only what these name.
 */

/** What the hiring services ask of the project lifecycle. */
export interface ProjectSteps {
  pauseProject(projectId: ProjectId): Promise<Project>;
  resumeProject(projectId: ProjectId): Promise<void>;
  reEvaluateProject(
    projectId: ProjectId,
    description?: string,
    rejection?: string
  ): Promise<void>;
  /** Set a budget without announcing it as a user's update. */
  applyBudget(project: Project, budget: ProjectBudget): Promise<void>;
}

/** What the project lifecycle and the proposals ask of team hiring. */
export interface HiringSteps {
  approveTeam(
    teamId: TeamId,
    options?: { budget?: ProjectBudget | undefined }
  ): Promise<void>;
  rejectTeam(teamId: TeamId): Promise<void>;
  /** Finish hiring a team whose assembly was cut short. */
  resumeStaffing(project: Project): Promise<void>;
  /** Refuse to have a team that rests go on when that is too many workers. */
  requireRoomFor(projectId: ProjectId): Promise<void>;
  /** The lead of a project in planning has its kick-off, or gets it now. */
  ensurePlanning(project: Project): Promise<void>;
  /** Refuse to hire this many when that is too many workers. */
  requireRoom(size: number): Promise<void>;
  /** Hire the one worker of a small job; returns its id. */
  hireForJob(
    project: Project,
    slot: Pick<TeamSlot, 'template_id' | 'reason' | 'backend' | 'model'>
  ): Promise<string>;
}

/** What the project lifecycle asks of the small jobs. */
export interface JobRecovery {
  /** Finish starting it, hire a worker that is missing, or complete it. */
  carryOn(project: Project): Promise<void>;
  /** The same, from within `serialize`. */
  carryOnNow(project: Project): Promise<void>;
  /** The same after the user resumed it, which settles why it stopped. */
  resumed(project: Project): Promise<void>;
}

/** What the project lifecycle asks of the checkpoints. */
export interface CheckpointSteps {
  /** Complete a project whose manager wanted to before the user was asked. */
  complete(projectId: ProjectId): Promise<void>;
}

/** What team hiring asks of the proposals. */
export interface ProposalSteps {
  proposalOf(project: Project, team: PendingTeam): ProposalState;
  slotTemplate(
    slot: Pick<TeamSlot, 'template_id'> &
      Partial<Pick<TeamSlot, 'template_version'>>,
    projectRoot: string
  ): Promise<Template | undefined>;
}

export interface CeoContextDeps {
  office: Office;
  config: CEOConfig;
  globalConfig: GlobalConfig;
  positions: PositionCatalog;
  playbooks?: PlaybookCatalog | undefined;
  messageBus: MessageBus;
  models: ModelResolver;
  events: EventSink;
  messageTemplates: MessageRenderer;
  scheduler: Scheduler;
  /** What projects can have from outside (ADR-033). */
  /** Photos and files the user sends; unset for an office without. */
  attachments?: Attachments | undefined;
  connections?: ConnectionGiver | undefined;
  /** The office's own folders, which no project may reach. */
  deniedRoots: readonly string[];
  board: TaskBoardService;
  savePoints: SavePoints | undefined;
  oversight: Oversight;
  spawner: WorkerSpawner;
  nameAllocator: NameAllocator;
  /** Queue an internal task for the CEO and wake it. */
  enqueue(message: AgentMessage): Promise<void>;
  /** Listen on the addresses of the projects that are at work, only. */
  updateSubscriptions(): void;
  /** Stop listening on a project's address. */
  unsubscribeProject(projectId: ProjectId): void;
  /** A project manager was lost: propose a replacement. */
  managerLost(workerId: string, reason: string): Promise<void>;
}

export class CeoContext {
  /** Projects being deleted or cancelled: losing their workers calls for nothing. */
  readonly leaving = new Set<ProjectId>();
  /** Projects whose files are going back: nobody may start work in them. */
  readonly restoring = new Set<ProjectId>();
  readonly office: Office;
  /** As it is now: the CEO can move to another model. */
  config: CEOConfig;
  readonly globalConfig: GlobalConfig;
  readonly positions: PositionCatalog;
  readonly playbooks: PlaybookCatalog | undefined;
  readonly messageBus: MessageBus;
  /** Checks that a backend serves a model; replaceable in tests. */
  models: ModelResolver;
  readonly events: EventSink;
  readonly messageTemplates: MessageRenderer;
  readonly scheduler: Scheduler;
  readonly connections: ConnectionGiver | undefined;
  readonly attachments: Attachments | undefined;
  private readonly deniedRoots: readonly string[];
  readonly board: TaskBoardService;
  readonly savePoints: SavePoints | undefined;
  readonly oversight: Oversight;
  readonly spawner: WorkerSpawner;
  readonly nameAllocator: NameAllocator;
  readonly enqueue: CeoContextDeps['enqueue'];
  readonly updateSubscriptions: CeoContextDeps['updateSubscriptions'];
  readonly unsubscribeProject: CeoContextDeps['unsubscribeProject'];
  readonly managerLost: CeoContextDeps['managerLost'];

  /** Whether the CEO runs: services refuse to change the office otherwise. */
  isActive = false;
  /** Workers terminated while the office stops are not lost. */
  isStopping = false;
  /** The project the CEO analysed last. */
  currentProjectId: ProjectId | null = null;
  readonly managedTeams = new Set<TeamId>();

  /** Set once by the CEO, when it has made its services. */
  projects!: ProjectSteps;
  hiring!: HiringSteps;
  proposals!: ProposalSteps;
  jobs!: JobRecovery;
  checkpoints!: CheckpointSteps;

  /** Team approvals and changes run one after the other, so limits hold. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(deps: CeoContextDeps) {
    this.office = deps.office;
    this.config = deps.config;
    this.globalConfig = deps.globalConfig;
    this.positions = deps.positions;
    this.playbooks = deps.playbooks;
    this.messageBus = deps.messageBus;
    this.models = deps.models;
    this.events = deps.events;
    this.messageTemplates = deps.messageTemplates;
    this.scheduler = deps.scheduler;
    this.attachments = deps.attachments;
    this.connections = deps.connections;
    this.deniedRoots = deps.deniedRoots;
    this.board = deps.board;
    this.savePoints = deps.savePoints;
    this.oversight = deps.oversight;
    this.spawner = deps.spawner;
    this.nameAllocator = deps.nameAllocator;
    this.enqueue = deps.enqueue;
    this.updateSubscriptions = deps.updateSubscriptions;
    this.unsubscribeProject = deps.unsubscribeProject;
    this.managerLost = deps.managerLost;
  }

  /**
   * Whether a project's folder reaches the office's, as no new one may: its
   * workers could read the stored keys.
   */
  reachesOffice({ rootDirectory }: Project): boolean {
    return (
      rootDirectory !== '' &&
      dataFolderClash(rootDirectory, this.deniedRoots) !== undefined
    );
  }

  /** Why such a project is held back, and what to do about it. */
  heldBack({ id, rootDirectory, status }: Project): string {
    const archive = FINAL_PROJECT_STATES.includes(status)
      ? ` You can also archive it: ai-office project archive ${id}.`
      : '';
    return `Its folder ${rootDirectory} lies in or around the office's own, so its workers could read the stored keys and change the office's settings. Move it to another folder (PATCH /api/v1/projects/${id}, see "A project that reaches the office's folder" in docs/operations.md), or delete it: ai-office project delete ${id}.${archive}`;
  }

  /** Refuse work in a project that is held back. */
  requireAwayFromOffice(project: Project): void {
    if (this.reachesOffice(project)) {
      throw new ConflictError(
        `Project ${project.id} is held back. ${this.heldBack(project)}`
      );
    }
  }

  private get textRules(): TextRules {
    return this.scheduler.textRules;
  }

  /** Whether the CEO's model may get the text of a project. */
  ceoMayRead(projectId: ProjectId): boolean {
    const { backend, model } = this.config;
    return this.textRules.mayUse(projectId, backend, model);
  }

  /** The CEO reads a project to analyse it: refuse one that it may not. */
  requireCeoMayRead(rule: TextRule): void {
    const { backend, model } = this.config;
    if (backend === '') throw new UnprocessableError(NO_MODEL);
    if (this.textRules.allows(rule, backend, model)) return;
    throw new TextRuleError(
      `The project's text may go to ${TEXT_RULE_WORDS[rule]}, and the CEO, who analyses it, is ${model} on ${backend}. Move the CEO first (ai-office ceo update), or choose another rule for the project.`
    );
  }

  /** Refuse a model for somebody who is hired. */
  requireMayRead(rule: TextRule, backend: string, model: string, who: string) {
    this.textRules.check(rule, backend, model, `the model of ${who}`);
  }

  /**
   * What somebody in this position works on when nothing else is chosen: the
   * position's own, or the CEO's where the project's rule allows only that.
   */
  modelFor(
    position:
      | (Pick<PositionConfig, 'default_backend' | 'default_model'> & {
          id?: string;
        })
      | undefined,
    rule: TextRule = 'anywhere'
  ): { backend: string; model: string } {
    try {
      return chooseModel(this.config, [positionChoice(position)], {
        mayUse: (backend, model) => this.textRules.allows(rule, backend, model),
        asBefore: this.globalConfig.kept_models?.positions !== undefined,
      });
    } catch (error) {
      if (!(error instanceof UnprocessableError)) throw error;
      throw new UnprocessableError(
        `Position ${position?.id}: ${error.message}`
      );
    }
  }

  /** Those who can't go on with a project, as their model may not read it. */
  async barred(project: Project): Promise<string[]> {
    const { textRule: rule = 'anywhere', status, pausedFrom } = project;
    if (rule === 'anywhere') return [];
    const at = status === 'paused' ? pausedFrom : status;
    const team = (await this.office.getDatabase().workers.listActive())
      .map(w => w.config)
      .filter(c => c.current_project === project.id);
    const ceo =
      at === 'analyzing' || at === 'failed'
        ? [{ ...this.config, name: 'the CEO' }]
        : [];
    return [...ceo, ...team]
      .filter(w => !this.textRules.allows(rule, w.backend, w.model))
      .map(w => `${w.name} (${w.model} on ${w.backend})`);
  }

  /** Show a project's status in its document, which a small job has none of. */
  async showStatus({ kind, rootDirectory, status }: Project): Promise<void> {
    // The folder of a job may hold the document of a project
    if (kind === 'job') return;
    await new ProjectDocument(rootDirectory).update(doc =>
      doc.setStatus(status)
    );
  }

  /** Refuse while the CEO is not running. */
  requireRunning(): void {
    if (!this.isActive) {
      throw new UnavailableError('CEO agent is not running');
    }
  }

  /** Run `task` after the team changes before it; it fails on its own. */
  serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Save a project the office changed: not a user update, so no event. */
  async persistProject(projectId: ProjectId): Promise<void> {
    const project = this.office.getProject(projectId);
    if (project) {
      project.updatedAt = new Date().toISOString();
      await this.office.saveProject(projectId);
    }
  }
}

export function isDirectory(folder: string): boolean {
  try {
    return statSync(folder).isDirectory();
  } catch {
    // Not there, or not to be looked at
    return false;
  }
}

/**
 * Refuse work in a project whose folder is missing: writing to it would make
 * a new, empty one.
 */
export function requireFolder({ id, rootDirectory }: Project): void {
  if (!isDirectory(rootDirectory)) {
    throw new ConflictError(
      `The folder of project ${id}, ${rootDirectory}, is not there or can't be opened. Put it back, or say where it is now: ai-office project move <folder> ${id}`
    );
  }
}
