import type { Message } from './message';
import type { TextRule } from './text-rule';
import type { ProjectState } from './lifecycle/project';
import type { WorkerState as WorkerLifecycleState } from './lifecycle/worker';

/**
 * Shared type definitions for AI.Office
 *
 * Contains core interfaces and types used throughout the application.
 */

/**
 * Represents a unique identifier
 */
export type Id = string;

/**
 * Represents a team identifier
 */
export type TeamId = string;

/**
 * Represents a project identifier
 */
export type ProjectId = string;

/**
 * Represents a backend identifier
 */
export type BackendId = string;

/**
 * Represents a model available in a backend
 */
export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
  description?: string;
  contextWindow?: number;
  capabilities?: string[];
  /** What the provider says, where it does: whether it keeps no text. */
  private?: boolean;
}

/**
 * Represents the status of a worker
 */
export type WorkerStatus = WorkerLifecycleState;

/**
 * Represents the state of a worker stored in database
 */
export interface WorkerState {
  id: Id;
  status: WorkerStatus;
  currentProject?: string | null | undefined;
  awaitingInput: boolean;
  lastQuestion?: string | null | undefined;
  /** Why a `waiting` worker waits: `reply`, `capacity` or `sandbox`. */
  waitReason?: string | null | undefined;
  updatedAt: string;
}

/**
 * Represents the status of a project
 */
export type ProjectStatus = ProjectState;

/**
 * Priority levels for messages
 */
export enum MessagePriority {
  LOW = 10,
  NORMAL = 50,
  HIGH = 80,
}

/**
 * Types of messages that can be handled by agents
 */
export enum AgentMessageType {
  ANALYZE_PROJECT = 'ANALYZE_PROJECT',
  REEVALUATE_PROJECT = 'REEVALUATE_PROJECT',
  EXECUTE_TASK = 'EXECUTE_TASK',
  PEER_MESSAGE = 'PEER_MESSAGE',
  DRAFT_LESSONS = 'DRAFT_LESSONS',
  DRAFT_FACTS = 'DRAFT_FACTS',
}

/**
 * Represents a message in an agent's internal queue
 */
export interface AgentMessage<T = unknown> extends Partial<Message> {
  id: string;
  type: AgentMessageType | string;
  sender: string;
  payload: T;
  priority: number;
  createdAt: string;
}

/**
 * `project_manager`: it lost one, and waits for a replacement.
 * `recovered_after_crash`: the office stopped uncleanly while it was at work.
 * `office_folder`: its folder reached the office's own.
 * `restored`: it was at work when the backup was made that was restored.
 * `text_rule`: a worker's model may not get its text.
 */
export type PauseReason =
  | 'budget'
  | 'project_manager'
  | 'recovered_after_crash'
  | 'office_folder'
  | 'restored'
  | 'text_rule';

/**
 * Represents a project in the system
 */
export interface Project {
  id: ProjectId;
  /** `job` is a small job: one worker does it, without a team or plan. */
  kind?: 'job' | undefined;
  name?: string | undefined;
  /** The user gave it its name: a new analysis leaves that. */
  namedByUser?: boolean | undefined;
  description: string;
  rootDirectory: string;
  details?: string | undefined;
  questions?: string[] | undefined;
  /** Parts of the description the analysis found unclear. */
  ambiguities?: string[] | undefined;
  /** The ambiguities the user doesn't care to settle. */
  dismissed?: string[] | undefined;
  /** By the text of the question or ambiguity. */
  answers?: Record<string, string> | undefined;
  status: ProjectStatus;
  teamId?: TeamId | undefined;
  /** The state a paused project returns to on resume. */
  pausedFrom?: ProjectStatus | undefined;
  /** Why the office paused it itself. */
  pauseReason?: PauseReason | undefined;
  /** Its own spending limits; the configured default otherwise. */
  budget?: ProjectBudget | undefined;
  /**
   * Whether lessons are drafted from its reviews when it is completed
   * (ADR-025); `lessons.enabled` in config.yaml when unset.
   */
  draftLessons?: boolean | undefined;
  /** Its agents don't get what the office remembers of the user (ADR-034). */
  withoutMemory?: boolean | undefined;
  /** Which models may get its text (ADR-036); any when unset. */
  textRule?: TextRule | undefined;
  /** Commits of its work say nothing of the office (ADR-035). */
  withoutSignOff?: boolean | undefined;
  /**
   * The most checkpoints its plan may propose, in place of the office's
   * `checkpoints.max_proposed`.
   */
  maxCheckpoints?: number | undefined;
  /** When the user accepted the result; unset again by asking for a change. */
  acceptedAt?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

/** What a project may spend. */
export interface ProjectBudget {
  /** Input and output tokens, over the whole project. */
  tokens?: number | undefined;
  /** Estimated cost in US dollars; needs `pricing` on the backends. */
  cost?: number | undefined;
  /** Tokens per worker, instead of its position's limit. */
  workerTokens?: number | undefined;
  /** Set once the user was warned that it runs low. */
  warned?: boolean | undefined;
}

/**
 * Represents an incoming question
 */
export interface InboxItem {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  projectId?: ProjectId | undefined;
  /** The fields of a templated message, such as an escalation. */
  fields?: Record<string, unknown> | undefined;
  /** What a notice asks the user to do, where a client can offer it. */
  action?: InboxAction | undefined;
  createdAt: string;
}

/**
 * `connect_provider`: no backend answers. `connect_search`: `web_search`
 * doesn't work. `restart`: settings wait for one.
 * `continue_job`: its small job stopped, and waits for the user.
 * `go_on_project`: its project is paused.
 */
export type InboxAction =
  | 'connect_provider'
  | 'connect_search'
  | 'restart'
  | 'continue_job'
  | 'go_on_project';
