/**
 * What went wrong with a model call, and so what to do about it.
 */
import { AIOfficeError } from '@ai-office/core/errors';
import { errorReport, retryAfterMs } from './backend-limiter';

/**
 * - `rate_limited`: try again when the backend says so
 * - `transient`: try again with backoff
 * - `invalid_output`: ask again, saying what was wrong
 * - `fatal`: trying again won't help
 */
export type ModelErrorKind =
  'rate_limited' | 'transient' | 'invalid_output' | 'fatal';

export type ModelErrorReason =
  | 'rate_limit'
  | 'server'
  | 'network'
  | 'output'
  | 'auth'
  | 'quota'
  | 'model_not_found'
  | 'context_too_long'
  | 'bad_request';

export interface ModelFailure {
  kind: ModelErrorKind;
  reason: ModelErrorReason;
  /** What the backend or the client said. */
  message: string;
  status?: number | undefined;
  /** How long the backend asked to wait. */
  retryAfterMs?: number | undefined;
}

/** Fatal reasons that stop every call to a backend, not just this one. */
const BACKEND_REASONS: ReadonlySet<ModelErrorReason> = new Set([
  'auth',
  'quota',
  'model_not_found',
]);

/** Whether the backend (or the model on it) can't be used at all. */
export function isBackendFault(failure: ModelFailure): boolean {
  return failure.kind === 'fatal' && BACKEND_REASONS.has(failure.reason);
}

/** A model call that failed for good, with why. */
export class ModelCallError extends AIOfficeError {
  constructor(
    readonly failure: ModelFailure,
    readonly backend: string,
    readonly model: string,
    options: { cause?: unknown } = {}
  ) {
    super(describe(failure, backend, model), 'MODEL_CALL_FAILED');
    this.cause = options.cause;
  }
}

/**
 * The backend can't be used until someone fixes it. Whatever was being done
 * is put aside, not failed.
 */
export class BackendUnavailableError extends ModelCallError {}

const EXPLAIN: Record<ModelErrorReason, string> = {
  rate_limit: 'rate limited',
  server: 'server error',
  network: 'could not be reached, or did not answer in time',
  output: 'invalid output',
  auth: 'authentication failed (check the API key)',
  quota: 'quota or credit used up',
  model_not_found: 'model not found (check the model id and the URL)',
  context_too_long: 'the prompt is too long for the model',
  bad_request: 'request refused',
};

function describe(
  failure: ModelFailure,
  backend: string,
  model: string
): string {
  return `Model ${model} on ${backend}: ${EXPLAIN[failure.reason]}: ${failure.message}`;
}

const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);

const NETWORK_TEXT =
  /fetch failed|cannot connect|socket hang up|network error|timed? ?out|terminated/i;
const CONTEXT_TEXT =
  /context[ _](length|window)|maximum context|prompt is too long|too many (input )?tokens|input is too long|exceeds the available context size|exceed_context_size/i;
const QUOTA_TEXT = /insufficient[ _]quota|credit balance|billing/i;
const MODEL_TEXT = /model[ _]not[ _]found|unknown model|no such model/i;
const TOOLS_TEXT =
  /does not support tools|tools? (?:is |are )?not supported|tool choice requires|tools param requires/i;
const AUTH_TEXT = /api[ _-]?key|unauthorized|authentication/i;

/** What is known about an error and the errors that caused it. */
interface Facts {
  codes: string[];
  names: string[];
  text: string;
  retryable: boolean;
}

function gather(error: unknown): Facts {
  const facts: Facts = { codes: [], names: [], text: '', retryable: false };
  let current: unknown = error;
  for (let depth = 0; depth < 5; depth++) {
    if (typeof current !== 'object' || current === null) break;
    const e = current as {
      name?: unknown;
      message?: unknown;
      code?: unknown;
      id?: unknown;
      type?: unknown;
      responseBody?: unknown;
      data?: { error?: { code?: unknown; type?: unknown } } | undefined;
      isRetryable?: unknown;
      cause?: unknown;
      lastError?: unknown;
    };
    for (const code of [
      e.code,
      e.id,
      e.data?.error?.code,
      e.data?.error?.type,
    ]) {
      if (typeof code === 'string') facts.codes.push(code);
    }
    if (typeof e.name === 'string') facts.names.push(e.name);
    for (const text of [e.message, e.responseBody]) {
      if (typeof text === 'string') facts.text += `${text}\n`;
    }
    if (e.isRetryable === true) facts.retryable = true;
    current = e.lastError ?? e.cause;
  }
  return facts;
}

/** Whether a request was refused because the model can't be given tools. */
export function refusesTools(error: unknown): boolean {
  return TOOLS_TEXT.test(gather(error).text);
}

/**
 * Classify an error from a model call. Returns undefined for an error that
 * isn't the model's or the backend's (a bug, say).
 */
export function classifyModelError(
  error: unknown,
  now = Date.now()
): ModelFailure | undefined {
  if (error instanceof ModelCallError) return error.failure;
  const { codes, names, text, retryable } = gather(error);
  const { status, headers } = errorReport(error);
  const message =
    error instanceof Error ? error.message : String(error ?? 'unknown error');
  const failure = (
    kind: ModelErrorKind,
    reason: ModelErrorReason
  ): ModelFailure => ({
    kind,
    reason,
    message,
    status,
    retryAfterMs: retryAfterMs(headers ?? {}, now),
  });

  if (codes.some(c => c.startsWith('STRUCTURED_OUTPUT'))) {
    return failure('invalid_output', 'output');
  }
  if (codes.includes('insufficient_quota') || QUOTA_TEXT.test(text)) {
    return failure('fatal', 'quota');
  }
  if (codes.includes('context_length_exceeded') || CONTEXT_TEXT.test(text)) {
    return failure('fatal', 'context_too_long');
  }
  if (status !== undefined) {
    if (status === 401 || status === 403) return failure('fatal', 'auth');
    if (status === 402) return failure('fatal', 'quota');
    if (status === 404 || MODEL_TEXT.test(text)) {
      return failure('fatal', 'model_not_found');
    }
    if (status === 413) return failure('fatal', 'context_too_long');
    if (status === 429) return failure('rate_limited', 'rate_limit');
    if (status === 408 || status === 409 || status >= 500) {
      return failure('transient', 'server');
    }
    if (status >= 400) return failure('fatal', 'bad_request');
  }
  if (
    codes.some(c => NETWORK_CODES.has(c)) ||
    names.includes('TimeoutError') ||
    NETWORK_TEXT.test(text)
  ) {
    return failure('transient', 'network');
  }
  if (MODEL_TEXT.test(text)) return failure('fatal', 'model_not_found');
  // The client refuses before any request when there is no key
  if (names.some(n => n.includes('LoadAPIKey')) || AUTH_TEXT.test(text)) {
    return failure('fatal', 'auth');
  }
  if (/rate[ _-]?limit/i.test(text)) {
    return failure('rate_limited', 'rate_limit');
  }
  if (retryable) return failure('transient', 'server');
  return undefined;
}
