/**
 * What went wrong with a model call, and so what to do about it.
 */
import { AIOfficeError } from '@svanschooten/ai-office-core/errors';
import { errorReport, retryAfterMs } from './backend-limiter';
import { REDIRECT_CODE } from './backends/no-redirects';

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
  | 'redirect'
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
  /** The call never got to the server. */
  unreached?: boolean | undefined;
}

/** Fatal reasons that stop every call to a backend, not just this one. */
const BACKEND_REASONS: ReadonlySet<ModelErrorReason> = new Set([
  'auth',
  'quota',
  'model_not_found',
  'redirect',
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

/** The backend can't be reached. What was being done waits until it can. */
export class BackendAwayError extends BackendUnavailableError {}

const EXPLAIN: Record<ModelErrorReason, string> = {
  rate_limit: 'rate limited',
  server: 'server error',
  network: 'could not be reached, or did not answer in time',
  output: 'invalid output',
  auth: 'authentication failed (check the API key)',
  quota: 'quota or credit used up',
  model_not_found:
    'model not found (check that it is loaded, its id and the URL)',
  redirect: 'the backend redirects',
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

/** Those that say no connection was made. */
const UNREACHED_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

const NETWORK_TEXT =
  /fetch failed|cannot connect|socket hang up|network error|timed? ?out|terminated/i;
const CONTEXT_TEXT =
  /context[ _](length|window)|maximum context|prompt is too long|too many (input )?tokens|input is too long|exceeds the available context size|exceed_context_size/i;
const QUOTA_TEXT = /insufficient[ _]quota|credit balance|billing/i;
const MODEL_TEXT = /model[ _]not[ _]found|unknown model|no such model/i;
/** LM Studio, about a model that went away under a call. */
const MODEL_GONE_TEXT = /model (was |has been )?unloaded|model has crashed/i;
const NO_MODEL_TEXT = /no models? loaded/i;
const TOOLS_TEXT =
  /does not support tools|tools? (?:is |are )?not supported|tool choice requires|tools param requires/i;
const AUTH_TEXT = /api[ _-]?key|unauthorized|authentication/i;
const RATE_TEXT = /rate[ _-]?limit/i;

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

/** What a rule looks at. */
interface Evidence extends Facts {
  status: number | undefined;
}

interface Rule {
  kind: ModelErrorKind;
  reason: ModelErrorReason;
  when: (evidence: Evidence) => boolean;
}

const hasStatus =
  (...wanted: number[]) =>
  ({ status }: Evidence) =>
    status !== undefined && wanted.includes(status);

/** What an error is: the first rule that fits decides. */
const RULES: readonly Rule[] = [
  {
    kind: 'invalid_output',
    reason: 'output',
    when: ({ codes }) => codes.some(c => c.startsWith('STRUCTURED_OUTPUT')),
  },
  {
    kind: 'fatal',
    reason: 'redirect',
    when: ({ codes }) => codes.includes(REDIRECT_CODE),
  },
  // Backends send these with all sorts of statuses, so the text goes first
  {
    kind: 'fatal',
    reason: 'quota',
    when: ({ codes, text }) =>
      codes.includes('insufficient_quota') || QUOTA_TEXT.test(text),
  },
  {
    kind: 'fatal',
    reason: 'context_too_long',
    when: ({ codes, text }) =>
      codes.includes('context_length_exceeded') || CONTEXT_TEXT.test(text),
  },
  // The next call loads it again, or says that it can't
  {
    kind: 'transient',
    reason: 'server',
    when: ({ text }) => MODEL_GONE_TEXT.test(text),
  },
  {
    kind: 'fatal',
    reason: 'model_not_found',
    when: ({ text }) => NO_MODEL_TEXT.test(text),
  },
  // The backend answered
  { kind: 'fatal', reason: 'auth', when: hasStatus(401, 403) },
  { kind: 'fatal', reason: 'quota', when: hasStatus(402) },
  {
    kind: 'fatal',
    reason: 'model_not_found',
    when: ({ status, text }) =>
      status === 404 || (status !== undefined && MODEL_TEXT.test(text)),
  },
  { kind: 'fatal', reason: 'context_too_long', when: hasStatus(413) },
  { kind: 'rate_limited', reason: 'rate_limit', when: hasStatus(429) },
  { kind: 'transient', reason: 'server', when: hasStatus(408, 409) },
  {
    kind: 'transient',
    reason: 'server',
    when: ({ status }) => status !== undefined && status >= 500,
  },
  {
    kind: 'fatal',
    reason: 'bad_request',
    when: ({ status }) => status !== undefined && status >= 400,
  },
  // It did not, or not with an error status
  {
    kind: 'transient',
    reason: 'network',
    when: ({ codes, names, text }) =>
      codes.some(c => NETWORK_CODES.has(c)) ||
      names.includes('TimeoutError') ||
      NETWORK_TEXT.test(text),
  },
  {
    kind: 'fatal',
    reason: 'model_not_found',
    when: ({ text }) => MODEL_TEXT.test(text),
  },
  // The client refuses before any request when there is no key
  {
    kind: 'fatal',
    reason: 'auth',
    when: ({ names, text }) =>
      names.some(n => n.includes('LoadAPIKey')) || AUTH_TEXT.test(text),
  },
  {
    kind: 'rate_limited',
    reason: 'rate_limit',
    when: ({ text }) => RATE_TEXT.test(text),
  },
  { kind: 'transient', reason: 'server', when: ({ retryable }) => retryable },
];

/**
 * Classify an error from a model call. Returns undefined for an error that
 * isn't the model's or the backend's (a bug, say).
 */
export function classifyModelError(
  error: unknown,
  now = Date.now()
): ModelFailure | undefined {
  if (error instanceof ModelCallError) return error.failure;
  const { status, headers } = errorReport(error);
  const evidence = { ...gather(error), status };
  const rule = RULES.find(({ when }) => when(evidence));
  if (rule === undefined) return undefined;
  return {
    kind: rule.kind,
    reason: rule.reason,
    message:
      error instanceof Error ? error.message : String(error ?? 'unknown error'),
    status,
    retryAfterMs: retryAfterMs(headers ?? {}, now),
    ...(rule.reason === 'network' &&
    evidence.codes.some(c => UNREACHED_CODES.has(c))
      ? { unreached: true }
      : {}),
  };
}
