/**
 * Custom error classes for AI.Office
 *
 * Defines specific error types used throughout the application.
 */

/** What went wrong, as text: anything can be thrown, not only an `Error`. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Base error class for AI.Office
 */
export class AIOfficeError extends Error {
  constructor(
    message: string,
    public readonly code?: string
  ) {
    super(message);
    this.name = this.constructor.name;

    // Ensure proper stack trace
    if ((Error as any).captureStackTrace) {
      (Error as any).captureStackTrace(this, this.constructor);
    }
  }
}

/** What is wrong with one field, named by its dotted path. */
export interface FieldProblem {
  path: string;
  message: string;
}

/**
 * Error thrown when configuration is invalid
 */
export class ConfigurationError extends AIOfficeError {
  constructor(
    message: string,
    /** The fields that are wrong, where that is known. */
    readonly details?: FieldProblem[]
  ) {
    super(message, 'CONFIGURATION_ERROR');
  }
}

/**
 * Error thrown when a resource is not found
 */
export class NotFoundError extends AIOfficeError {
  constructor(resource: string, identifier: string) {
    super(`${resource} not found: ${identifier}`, 'NOT_FOUND');
  }
}

/**
 * Error thrown when an operation is not permitted
 */
export class PermissionError extends AIOfficeError {
  constructor(operation: string) {
    super(`Operation '${operation}' is not permitted`, 'PERMISSION_DENIED');
  }
}

/**
 * Error thrown when a validation fails
 */
export class ValidationError extends AIOfficeError {
  constructor(
    field: string,
    message: string,
    /** What is wrong within the field, where that is known. */
    readonly details?: FieldProblem[]
  ) {
    super(
      `Validation failed for field '${field}': ${message}`,
      'VALIDATION_ERROR'
    );
  }
}

/**
 * Error thrown when a backend operation fails
 */
export class BackendError extends AIOfficeError {
  constructor(
    public readonly backend: string,
    message: string
  ) {
    super(message, 'BACKEND_ERROR');
  }
}

/**
 * Error thrown when a database operation fails
 */
export class DatabaseError extends AIOfficeError {
  constructor(message: string) {
    super(message, 'DATABASE_ERROR');
  }
}

/** A well-formed request that can't be done as asked. The API answers 422. */
export class UnprocessableError extends AIOfficeError {
  constructor(message: string) {
    super(message, 'UNPROCESSABLE');
  }
}

/** The office can't take the request right now. The API answers 503. */
export class UnavailableError extends AIOfficeError {
  constructor(message: string) {
    super(message, 'UNAVAILABLE');
  }
}

/** A service the office depends on failed. The API answers 502. */
export class UpstreamError extends AIOfficeError {
  constructor(message: string) {
    super(message, 'UPSTREAM_ERROR');
  }
}

/** The resource changed since the caller read it. The API answers 412. */
export class PreconditionFailedError extends AIOfficeError {
  constructor(message: string) {
    super(message, 'PRECONDITION_FAILED');
  }
}

/** Thrown when something already exists. The API answers 409. */
export class ConflictError extends AIOfficeError {
  constructor(message: string) {
    super(message, 'CONFLICT');
  }
}

/**
 * Something the user has to agree to first, having seen the `details`. The
 * API answers 409.
 */
export class ConfirmationRequiredError extends AIOfficeError {
  constructor(
    message: string,
    readonly details: { path: string; message: string }[]
  ) {
    super(message, 'CONFIRMATION_REQUIRED');
  }
}

/** Thrown when an office limit would be passed. The API answers 409. */
export class LimitExceededError extends AIOfficeError {
  constructor(message: string) {
    super(message, 'LIMIT_EXCEEDED');
  }
}

/**
 * Error thrown when a message is addressed to someone who doesn't exist
 */
export class UnknownAddressError extends AIOfficeError {
  constructor(address: string, reason: string) {
    super(`Cannot send to ${address}: ${reason}`, 'UNKNOWN_ADDRESS');
  }
}
