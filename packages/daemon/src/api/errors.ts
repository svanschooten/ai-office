/** How errors become API responses: `{ error: { code, message, details? } }`. */
import { z } from 'zod';
import {
  ConfirmationRequiredError,
  ConflictError,
  LimitExceededError,
  NotFoundError,
  PreconditionFailedError,
  UnavailableError,
  UnprocessableError,
  UpstreamError,
  ValidationError,
  AIOfficeError,
  UnknownAddressError,
} from '@svanschooten/ai-office-core/errors';
import { InvalidTransition } from '@svanschooten/ai-office-core/lifecycle';

/** Every error code the API answers with, and its status. */
const ERROR_CODES = {
  validation_error: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  confirmation_required: 409,
  invalid_transition: 409,
  limit_exceeded: 409,
  precondition_failed: 412,
  payload_too_large: 413,
  unsupported_media_type: 415,
  misdirected_request: 421,
  unprocessable: 422,
  upgrade_required: 426,
  rate_limited: 429,
  internal_error: 500,
  bad_gateway: 502,
  unavailable: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export const ErrorSchema = z
  .object({
    error: z.object({
      code: z.enum(Object.keys(ERROR_CODES) as [ErrorCode, ...ErrorCode[]]),
      message: z.string(),
      details: z
        .array(z.object({ path: z.string(), message: z.string() }))
        .optional(),
    }),
  })
  .meta({ id: 'Error' });

export type ErrorDetail = { path: string; message: string };

/** An error the API itself raises. */
export class ApiError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: ErrorDetail[]
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = ERROR_CODES[code];
  }
}

export function errorBody(error: ApiError): z.infer<typeof ErrorSchema> {
  return {
    error: {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    },
  };
}

const DOMAIN_ERRORS = [
  [NotFoundError, 'not_found'],
  [InvalidTransition, 'invalid_transition'],
  [ConflictError, 'conflict'],
  [LimitExceededError, 'limit_exceeded'],
  [PreconditionFailedError, 'precondition_failed'],
  [ValidationError, 'validation_error'],
  [UnprocessableError, 'unprocessable'],
  [UnknownAddressError, 'unprocessable'],
  [UpstreamError, 'bad_gateway'],
  [UnavailableError, 'unavailable'],
] as const;

/** The API's answer to anything thrown while handling a request. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof ConfirmationRequiredError) {
    return new ApiError('confirmation_required', error.message, error.details);
  }
  for (const [type, code] of DOMAIN_ERRORS) {
    if (error instanceof type) {
      return new ApiError(
        code,
        error.message,
        error instanceof ValidationError ? error.details : undefined
      );
    }
  }
  const status = (error as { status?: unknown } | null)?.status;
  // body-parser: too large or malformed
  if (typeof status === 'number' && status >= 400 && status < 500) {
    const message = error instanceof Error ? error.message : 'Bad request';
    return new ApiError(
      status === 413 ? 'payload_too_large' : 'validation_error',
      message
    );
  }
  // What the office refuses for another reason, in words for the user
  if (error instanceof AIOfficeError && error.code === undefined) {
    return new ApiError('unprocessable', error.message);
  }
  // Anything else is a fault of ours; it is logged, not shown
  return new ApiError('internal_error', 'Internal Server Error');
}
