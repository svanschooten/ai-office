import { Message, MessageIntent } from './message-bus';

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
 * Represents a worker name
 */
export type WorkerName = string;

/**
 * Represents a team identifier
 */
export type TeamId = string;

/**
 * Represents a position identifier
 */
export type PositionId = string;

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
}

/**
 * Base interface for entities with identifiers
 */
export interface Identifiable {
  id: Id;
}

/**
 * Base interface for timestamped entities
 */
export interface Timestamped {
  createdAt: Date;
  updatedAt?: Date;
}

/**
 * Represents the status of a worker
 */
export type WorkerStatus = 'active' | 'paused' | 'idle' | 'terminated';

/**
 * Represents the state of a worker stored in database
 */
export interface WorkerState {
  id: Id;
  status: WorkerStatus;
  currentProject?: string | null | undefined;
  awaitingInput: boolean;
  lastQuestion?: string | null | undefined;
  updatedAt: string;
}

/**
 * Represents the status of a team
 */
export type TeamStatus =
  | 'forming'
  | 'planning'
  | 'awaiting_approval'
  | 'executing'
  | 'completed'
  | 'terminated';

/**
 * Represents the status of a project phase
 */
export type PhaseStatus = 'pending' | 'executing' | 'completed' | 'blocked';

/**
 * Represents the status of a project
 */
export type ProjectStatus =
  | 'analyzing'
  | 'proposed'
  | 'approved'
  | 'planning'
  | 'awaiting_plan_approval'
  | 'executing'
  | 'completed'
  | 'paused'
  | 'failed'
  | 'deleted';

/**
 * Priority levels for messages
 */
export enum MessagePriority {
  LOW = 10,
  NORMAL = 50,
  HIGH = 80,
  CRITICAL = 100,
}

/**
 * Types of messages that can be handled by agents
 */
export enum AgentMessageType {
  ANALYZE_PROJECT = 'ANALYZE_PROJECT',
  REEVALUATE_PROJECT = 'REEVALUATE_PROJECT',
  EXECUTE_TASK = 'EXECUTE_TASK',
  PEER_MESSAGE = 'PEER_MESSAGE',
}

/**
 * Represents a message in an agent's internal queue
 */
export interface AgentMessage<T = any> extends Partial<Message> {
  id: string;
  type: AgentMessageType | string;
  sender: string;
  payload: T;
  priority: number;
  createdAt: string;
}

/**
 * Maps AgentMessageType to MessageBus intent
 */
export function mapAgentMessageTypeToIntent(
  type: AgentMessageType | string
): MessageIntent {
  switch (type) {
    case AgentMessageType.EXECUTE_TASK:
      return 'delegate';
    case AgentMessageType.ANALYZE_PROJECT:
    case AgentMessageType.REEVALUATE_PROJECT:
      return 'request';
    case AgentMessageType.PEER_MESSAGE:
      return 'inform';
    default:
      return 'inform';
  }
}

/**
 * Represents a project in the system
 */
export interface Project {
  id: ProjectId;
  name?: string | undefined;
  description: string;
  rootDirectory: string;
  details?: string | undefined;
  questions?: string[] | undefined;
  answers?: Record<string, string> | undefined;
  status: ProjectStatus;
  teamId?: TeamId | undefined;
  createdAt: string;
  updatedAt: string;
}

/**
 * Represents an incoming question
 */
export interface InboxItem {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  projectId?: ProjectId;
  createdAt: string;
}

/**
 * Generic result type for operations that can succeed or fail
 */
export type Result<T, E = Error> =
  | { success: true; data: T }
  | { success: false; error: E };

/**
 * Utility function to create a successful result
 */
export function success<T>(data: T): Result<T, never> {
  return { success: true, data };
}

/**
 * Utility function to create a failed result
 */
export function failure<E>(error: E): Result<never, E> {
  return { success: false, error };
}
