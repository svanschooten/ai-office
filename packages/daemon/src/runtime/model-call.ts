/**
 * The one policy for every model call: what is retried, how long it waits and
 * when it gives up.
 */
import { Logger } from '@svanschooten/ai-office-core/logger';
import {
  BackendAwayError,
  BackendUnavailableError,
  classifyModelError,
  isBackendFault,
  ModelCallError,
  ModelFailure,
} from './model-errors';

export interface RetryPolicy {
  /** Retries of a call that failed transiently or was rate limited. */
  maxRetries: number;
  /** How often an invalid answer is asked for again. */
  maxReprompts: number;
  /** First retry delay; it doubles, up to `backoffMaxMs`. */
  backoffBaseMs: number;
  backoffMaxMs: number;
  /** A backend asking for a longer wait than this is not waited for. */
  maxRetryAfterMs: number;
  /** How long one call may take; then it fails as a timeout and is retried. */
  callTimeoutMs: number;
}

export const DEFAULT_CALL_TIMEOUT_MS = 600_000;

const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxRetries: 3,
  maxReprompts: 2,
  backoffBaseMs: 1_000,
  backoffMaxMs: 30_000,
  maxRetryAfterMs: 60_000,
  callTimeoutMs: DEFAULT_CALL_TIMEOUT_MS,
};

export interface ModelCall<T> {
  backend: string;
  model: string;
  /**
   * Make the call. `feedback` says what was wrong with the previous answer,
   * when it is asked for again.
   */
  attempt: (feedback: string | undefined) => Promise<T>;
  /** What is wrong with an answer, if anything. */
  validate?: ((result: T) => string | undefined) | undefined;
  /**
   * Whether the call may be made again: not once it has had effects, such
   * as a tool that ran.
   */
  mayRetry?: (() => boolean) | undefined;
  /** Told about a backend that can't be used. */
  onBackendFault?: ((failure: ModelFailure) => void) | undefined;
  /** Whether a call failed because its server can't be reached. */
  isAway?: ((failure: ModelFailure) => Promise<boolean>) | undefined;
  policy?: Partial<RetryPolicy> | undefined;
  signal?: AbortSignal | undefined;
  random?: (() => number) | undefined;
}

/** An answer that stayed invalid after asking again. */
export class InvalidOutputError extends ModelCallError {
  constructor(backend: string, model: string, problem: string) {
    super(
      { kind: 'invalid_output', reason: 'output', message: problem },
      backend,
      model
    );
  }
}

/**
 * Run a model call under the retry policy. Errors that aren't the model's
 * are thrown as they are; the rest as a `ModelCallError`.
 */
export async function runModelCall<T>(call: ModelCall<T>): Promise<T> {
  const policy = { ...DEFAULT_RETRY_POLICY, ...call.policy };
  let retries = 0;
  let reprompts = 0;
  let feedback: string | undefined;
  for (;;) {
    call.signal?.throwIfAborted();
    let problem: string | undefined;
    let cause: unknown;
    try {
      const result = await call.attempt(feedback);
      problem = call.validate?.(result);
      if (problem === undefined) return result;
    } catch (error) {
      // An aborted call is not a failure to classify
      call.signal?.throwIfAborted();
      const failure = classifyModelError(error);
      if (failure === undefined) throw error;
      if (failure.kind === 'invalid_output') {
        problem = failure.message;
        cause = error;
      } else {
        if (isBackendFault(failure)) {
          call.onBackendFault?.(failure);
          throw new BackendUnavailableError(failure, call.backend, call.model, {
            cause: error,
          });
        }
        const asked = failure.retryAfterMs ?? 0;
        if (
          failure.kind === 'fatal' ||
          retries >= policy.maxRetries ||
          asked > policy.maxRetryAfterMs ||
          call.mayRetry?.() === false
        ) {
          const away =
            failure.kind === 'transient' &&
            (await call.isAway?.(failure)) === true;
          call.signal?.throwIfAborted();
          const Failed = away ? BackendAwayError : ModelCallError;
          throw new Failed(failure, call.backend, call.model, {
            cause: error,
          });
        }
        retries++;
        // A wait the backend asked for is the limiter's to keep
        const delay =
          failure.retryAfterMs === undefined
            ? backoffDelay(retries, policy, call.random)
            : 0;
        Logger.warn(`Model call failed, trying again`, {
          backend: call.backend,
          model: call.model,
          reason: failure.reason,
          retry: retries,
          delayMs: failure.retryAfterMs ?? delay,
          error: failure.message,
        });
        await sleep(delay, call.signal);
        continue;
      }
    }
    if (reprompts >= policy.maxReprompts || call.mayRetry?.() === false) {
      const error = new InvalidOutputError(call.backend, call.model, problem);
      error.cause = cause;
      throw error;
    }
    reprompts++;
    feedback = problem;
    Logger.warn(`Invalid model answer, asking again`, {
      backend: call.backend,
      model: call.model,
      attempt: reprompts,
      problem,
    });
  }
}

/** The delay before retry `n`, with jitter (50–100%). */
function backoffDelay(
  n: number,
  policy: RetryPolicy,
  random: () => number = Math.random
): number {
  const exp = policy.backoffBaseMs * 2 ** (n - 1);
  return Math.round(
    Math.min(policy.backoffMaxMs, exp) * (0.5 + random() * 0.5)
  );
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}
