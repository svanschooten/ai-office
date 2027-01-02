/**
 * The services the API and other layers use. The CEO sets them up; callers
 * depend on these interfaces, never on its classes.
 */
import type { OutsideChoice } from './connections';
import type { NewCheckpoint } from './checkpoints';
import type { Restored } from './save-points';
import type {
  InboxItem,
  Project,
  ProjectBudget,
  ProjectId,
  TeamId,
} from './types';

export interface SubmitProjectParams extends OutsideChoice {
  description: string;
  name?: string | undefined;
  rootDirectory: string;
  /** The user has seen which office files the folder already holds. */
  acceptOfficeFiles?: boolean | undefined;
  /**
   * Puts the files sent along into the project's folder, and returns what to
   * tell of them after the description.
   */
  attach?: ((id: ProjectId, root: string) => Promise<string>) | undefined;
  /** Where the user wants to look; the office's default when unset. */
  checkpoints?: readonly NewCheckpoint[] | undefined;
  /** The most its plan may propose; the office's setting when unset. */
  maxCheckpoints?: number | undefined;
  /** Its agents don't get what the office remembers of the user. */
  withoutMemory?: boolean | undefined;
}

export interface StartJobParams extends SubmitProjectParams {
  /** The position of its worker; the assistant's when unset. */
  position?: string | undefined;
  /** Both, or the position's own. */
  backend?: string | undefined;
  model?: string | undefined;
  /** What it may use, instead of `budgets.job`. */
  budget?: Pick<ProjectBudget, 'tokens' | 'cost'> | undefined;
}

/** Small jobs: projects of one worker, without a team or plan. */
export interface JobService {
  start(params: StartJobParams): Promise<Project>;
  /**
   * Have a job that stopped go on: with an answer to what stopped it, more
   * budget, or both.
   */
  goOn(
    id: ProjectId,
    how: {
      note?: string | undefined;
      more?: Pick<ProjectBudget, 'tokens' | 'cost'> | undefined;
    }
  ): Promise<Project>;
  /** Make a job that is too large a project: the CEO proposes a team. */
  toProject(id: ProjectId): Promise<Project>;
  /** Do a project whose team is proposed as a small job, without that team. */
  fromProject(id: ProjectId): Promise<Project>;
}

/** The team fields `updateProjectTeam` may change. */
export const PATCHABLE_TEAM_FIELDS = ['status'] as const;

export interface ProjectService {
  submitProject(
    params: SubmitProjectParams
  ): Promise<{ projectId: ProjectId; projectUrl: string }>;
  listProjects(): Project[];
  getProject(id: ProjectId): Project | undefined;
  updateProject(
    id: ProjectId,
    update: Partial<Project>,
    options?: { acceptOfficeFiles?: boolean | undefined }
  ): Promise<Project>;
  pauseProject(id: ProjectId): Promise<Project>;
  cancelProject(id: ProjectId): Promise<Project>;
  archiveProject(id: ProjectId): Promise<Project>;
  /** The user is content with the result of a completed project. */
  acceptProject(id: ProjectId): Promise<Project>;
  /**
   * Have a completed project go on with a change the user asks for. `more` is
   * what it may use for that, on top of what it used so far.
   */
  askForChange(
    id: ProjectId,
    change: string,
    more?: Pick<ProjectBudget, 'tokens' | 'cost'>
  ): Promise<{ project: Project; taskId: string }>;
  setProjectBudget(id: ProjectId, budget: ProjectBudget): Promise<Project>;
  deleteProject(id: ProjectId): Promise<void>;
  resumeProject(id: ProjectId): Promise<void>;
  /** `version` is of the preview the user was shown: another is refused. */
  restoreProject(
    id: ProjectId,
    savePoint: string,
    version: string
  ): Promise<Restored>;
  reEvaluateProject(id: ProjectId, description?: string): Promise<void>;
  /** `plan` is the version the user was shown: another one is refused. */
  approveProjectPlan(
    id: ProjectId,
    budget?: ProjectBudget,
    plan?: string
  ): Promise<void>;
  rejectProjectPlan(
    id: ProjectId,
    reason: string,
    plan?: string
  ): Promise<void>;
  /** Keep the user's answer to a question or ambiguity of the analysis. */
  answerQuestion(
    id: ProjectId,
    question: string,
    answer: string
  ): Promise<Project>;
  /** Leave what the analysis found unclear to the team. */
  dismissAmbiguity(id: ProjectId, ambiguity: string): Promise<Project>;
  getProjectTeam(id: ProjectId): unknown;
  updateProjectTeam(
    id: ProjectId,
    update: Record<string, unknown>
  ): Promise<unknown>;
}

export interface InboxService {
  listInbox(): Promise<InboxItem[]>;
  respondToInbox(messageId: string, response: string): Promise<void>;
  dismissInboxItem(messageId: string): Promise<void>;
}

/** A project manager, as the office knows it. */
export interface ManagerRef {
  workerId: string;
  name: string;
  projectId: ProjectId;
}

export interface StaffRequestInput {
  positionId: string;
  count: number;
  reason: string;
}

/** What a project manager can ask the office to do. */
export interface ProjectOversight {
  /** Propose more staff to the user; returns the proposal's id. */
  requestStaff(
    manager: ManagerRef,
    request: StaffRequestInput
  ): Promise<string>;
  /**
   * The lead declares the project done. The required checks run first, which
   * can take minutes. Throws when it can't be completed. Answers with what
   * the user has to look at first, when it isn't completed for that.
   */
  completeProject(
    manager: ManagerRef,
    summary: string,
    signal?: AbortSignal
  ): Promise<string | undefined>;
  /**
   * Whether all that is left is for this manager to complete the project:
   * its tasks are done, and nothing waits for the user.
   */
  awaitsCompletion(manager: ManagerRef): Promise<boolean>;
  /**
   * Whether the project waits for this manager to submit its plan, and
   * nothing waits for the user.
   */
  awaitsPlan(manager: ManagerRef): Promise<boolean>;
}

export interface HiringService {
  approveStaff(requestId: string): Promise<void>;
  rejectStaff(requestId: string): Promise<void>;
  approveTeam(
    teamId: TeamId,
    options?: { budget?: ProjectBudget | undefined }
  ): Promise<void>;
  rejectTeam(teamId: TeamId): Promise<void>;
}
