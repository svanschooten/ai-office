/**
 * Following the office's events, through reconnects: what was seen is
 * remembered, so nothing is missed or shown twice.
 */
import { ApiClient, ApiEvent, ApiRequestError } from './api/client';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

export interface FollowQuery {
  project?: string | undefined;
  types?: string | undefined;
  /** Events after this one first; without it, only new ones. */
  since?: number | undefined;
}

export interface FollowOptions {
  signal: AbortSignal;
  /** The stream is open, or open again. */
  onOpen?: (() => void) | undefined;
  /** Something to tell the user about the connection. */
  onNotice?: ((text: string) => void) | undefined;
  /** The first wait before reconnecting; it doubles up to ten times that. */
  retryMs?: number | undefined;
}

/** Refusals that trying again can't change. */
function isFinal(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    error.status < 500 &&
    error.status !== 429
  );
}

function parseEvent(data: string): ApiEvent | undefined {
  try {
    return JSON.parse(data) as ApiEvent;
  } catch {
    return undefined;
  }
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });

/**
 * Call `onEvent` for every event until `signal` is aborted. Failing to
 * connect the first time, or being refused, ends it with that error.
 */
export async function followEvents(
  client: ApiClient,
  query: FollowQuery,
  onEvent: (event: ApiEvent) => void | Promise<void>,
  { signal, onOpen, onNotice, retryMs = 500 }: FollowOptions
): Promise<void> {
  let since = query.since;
  let connected = false;
  let wait = retryMs;
  let lost = false;
  while (!signal.aborted) {
    try {
      let open = false;
      for await (const frame of client.stream({ ...query, since }, signal)) {
        if (!open) {
          open = true;
          if (lost) onNotice?.('Reconnected.');
          connected = true;
          lost = false;
          wait = retryMs;
          onOpen?.();
        }
        if (frame.data !== undefined) {
          const event = parseEvent(frame.data);
          // Getting it again would not mend it: skip it, said
          if (event === undefined) {
            onNotice?.(`Skipped event ${frame.id ?? '?'}: it is not JSON`);
          } else await onEvent(event);
        }
        // Only once handled: a failure before that gets it again
        if (frame.id !== undefined) since = frame.id;
        if (signal.aborted) return;
      }
      if (signal.aborted) return;
      if (!lost) onNotice?.('The stream ended; reconnecting…');
      lost = true;
    } catch (error) {
      if (signal.aborted) return;
      // Another log than the one followed so far, e.g. after a restore
      if (
        connected &&
        error instanceof ApiRequestError &&
        error.status === 409
      ) {
        onNotice?.('The event log started over; following the new one.');
        since = undefined;
        continue;
      }
      if (!connected || isFinal(error)) throw error;
      if (!lost) {
        const reason = errorMessage(error);
        onNotice?.(`${reason}; reconnecting…`);
      }
      lost = true;
    }
    await sleep(wait, signal);
    wait = Math.min(wait * 2, retryMs * 10);
  }
}

/**
 * Run `refresh` after changes, one run at a time: changes during a run lead
 * to one more.
 */
export function coalesced(refresh: () => Promise<void>) {
  let running: Promise<void> | undefined;
  let again = false;
  let failure: unknown;
  const run = async () => {
    do {
      again = false;
      await refresh();
    } while (again);
  };
  return {
    changed() {
      if (running !== undefined) {
        again = true;
        return;
      }
      running = run()
        .catch(error => {
          failure = error;
        })
        .finally(() => {
          running = undefined;
        });
    },
    /** Wait for what is under way, and report how it went. */
    async settled(): Promise<void> {
      await running;
      const error = failure;
      failure = undefined;
      if (error !== undefined) throw error;
    },
  };
}
