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
 * Represents a task identifier
 */
export type TaskId = string;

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
  currentTask?: string | null | undefined;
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
 * Represents the status of a task phase
 */
export type PhaseStatus = 'pending' | 'executing' | 'completed' | 'blocked';

/**
 * Represents the status of a task
 */
export type TaskStatus =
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
 * Represents a task in the system
 */
export interface Task {
  id: TaskId;
  name?: string | undefined;
  description: string;
  rootDirectory: string;
  details?: string | undefined;
  questions?: string[] | undefined;
  answers?: Record<string, string> | undefined;
  status: TaskStatus;
  teamId?: TeamId | undefined;
  createdAt: string;
  updatedAt: string;
}

/**
 * Represents an incoming question
 */
export interface Question {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  taskId?: TaskId;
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
