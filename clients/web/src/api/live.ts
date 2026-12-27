/**
 * The office, live: the snapshot, then the event stream from where it left
 * off. Each event refreshes the queries it made stale and is kept for the
 * activity view. A lost stream is taken up again where it ended.
 */
import { ApiRequestError, type ApiEvent } from '@svanschooten/ai-office-contract';
import type { QueryClient } from '@tanstack/vue-query';
import { reactive, readonly, shallowRef } from 'vue';
import { api, isUnauthorized, signedOut } from './client';
import { keys, staleAfter, type Stale } from './keys';
import { remember, remembered } from '@/lib/storage';

/** The events the activity view can show without asking. */
const KEEP = 300;

/** Waits between attempts, in seconds: quick at first, then calmer. */
const BACKOFF = [1, 2, 5, 10, 30];

/** Collects stale keys briefly, so that a burst refreshes each once. */
const FLUSH_MS = 250;

interface LiveState {
  status: 'idle' | 'connecting' | 'live' | 'offline';
  /** The last event seen. */
  seq: number | undefined;
  /** When it was lost, if it is. */
  lostAt: Date | undefined;
  /** The events of before this page was opened are in `recentEvents`. */
  known: boolean;
  /** A restart was asked for and has not finished. */
  restarting: 'quiet' | 'now' | undefined;
  /** The last restart could not use these saved settings. */
  refused: { seq: number; settings: string[]; error: string } | undefined;
}

const state = reactive<LiveState>({
  status: 'idle',
  seq: undefined,
  lostAt: undefined,
  known: false,
  restarting: undefined,
  refused: undefined,
});

/** The restart whose refused settings the user has read about. */
const READ_REFUSED = 'ai-office.read-refused';

const isStart = ({ type }: ApiEvent) => type === 'office.started' || type === 'office.restarted';

/** Note what a restart event says about the office. */
function restartState(event: ApiEvent) {
  if (event.type === 'office.restarting') {
    const when = (event.data as { when?: string } | undefined)?.when;
    state.restarting = when === 'now' ? 'now' : 'quiet';
    state.refused = undefined;
  } else if (
    isStart(event) ||
    event.type === 'office.restart_cancelled'
  ) {
    state.restarting = undefined;
    const data = event.data as { refused?: string[]; error?: string } | undefined;
    if (isStart(event)) {
      const read = remembered(READ_REFUSED) === String(event.seq);
      state.refused =
        data?.error === undefined || read
          ? undefined
          : { seq: event.seq, settings: data.refused ?? [], error: data.error };
    }
  }
}

/** The user has read what `refused` says. */
export function dismissRefused(): void {
  remember(READ_REFUSED, state.refused === undefined ? null : String(state.refused.seq));
  state.refused = undefined;
}

/** A restart was just asked for, or called off, before its event arrives. */
export function restartAsked(when: 'quiet' | 'now' | undefined): void {
  state.restarting = when;
}

export const live = readonly(state);

/** The newest events, newest first. */
export const recentEvents = shallowRef<ApiEvent[]>([]);

let stop: AbortController | undefined;

/** How long the stream is silent once it has sent what was missed, in milliseconds. */
const QUIET = 1000;
/** In a busy office it never is: what comes after this counts as new. */
const BUSY = 5000;

/**
 * Whether an event happens now, or is sent again after a reconnect. It goes
 * by the pace they come in, as the daemon's clock may differ from this one.
 */
export class CatchUp {
  private last: number;
  private done = false;

  constructor(private readonly began: number) {
    this.last = began;
  }

  isNew(now: number): boolean {
    this.done ||= now - this.last >= QUIET || now - this.began >= BUSY;
    this.last = now;
    return this.done;
  }
}

const listeners = new Set<(event: ApiEvent) => void>();

/** Hear of events as they happen, not of those missed; call the result to stop. */
export function onEvent(listener: (event: ApiEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Keep events, oldest first, that are newer than any kept. */
function keep(events: ApiEvent[]) {
  const newest = recentEvents.value[0]?.seq ?? 0;
  const fresh = events.filter(e => e.seq > newest).reverse();
  if (fresh.length === 0) return;
  recentEvents.value = [...fresh, ...recentEvents.value].slice(0, KEEP);
}

function refresher(client: QueryClient) {
  const pending = new Map<string, Stale>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (event: ApiEvent) => {
    for (const stale of staleAfter(event)) {
      const id = `${stale.exact ? '=' : '*'}${stale.queryKey.join('\0')}`;
      pending.set(id, stale);
    }
    timer ??= setTimeout(() => {
      timer = undefined;
      const stale = [...pending.values()];
      pending.clear();
      for (const { queryKey, exact } of stale) {
        void client.invalidateQueries({
          queryKey: [...queryKey],
          exact: exact === true,
        });
      }
    }, FLUSH_MS);
  };
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });

async function follow(client: QueryClient, signal: AbortSignal) {
  const refresh = refresher(client);
  let since: number | undefined;
  let attempt = 0;
  while (!signal.aborted) {
    state.status = state.status === 'offline' ? 'offline' : 'connecting';
    try {
      if (since === undefined) {
        const snapshot = await api.getOfficeSnapshot();
        client.setQueryData(keys.snapshot, snapshot);
        const { items } = await api.getEvents({ last: 100 });
        recentEvents.value = [];
        keep(items);
        // A restart signs the user out: it is over when they are back
        const started = items.filter(isStart).at(-1);
        if (started !== undefined) restartState(started);
        state.known = true;
        since = snapshot.seq;
        state.seq = since;
        // Whatever was cached may be older than the snapshot
        void client.invalidateQueries();
      }
      let caught: CatchUp | undefined;
      for await (const frame of api.stream({ since }, signal)) {
        caught ??= new CatchUp(Date.now());
        if (state.status !== 'live') {
          state.status = 'live';
          state.lostAt = undefined;
          attempt = 0;
        }
        if (frame.id !== undefined) {
          since = frame.id;
          state.seq = since;
        }
        if (frame.data === undefined) continue;
        const event = JSON.parse(frame.data) as ApiEvent;
        keep([event]);
        restartState(event);
        refresh(event);
        if (caught.isNew(Date.now())) listeners.forEach(listener => listener(event));
      }
    } catch (error) {
      if (signal.aborted) return;
      if (isUnauthorized(error)) {
        signedOut();
        return;
      }
      // The log no longer goes back that far: start over from a snapshot
      if (error instanceof ApiRequestError && error.status === 409) {
        since = undefined;
      }
    }
    if (signal.aborted) return;
    if (state.status !== 'offline') {
      state.status = 'offline';
      state.lostAt = new Date();
    }
    const wait = BACKOFF[Math.min(attempt, BACKOFF.length - 1)] ?? 30;
    attempt += 1;
    await sleep(wait * 1000, signal);
  }
}

/** Follow the office until `stopLive`. */
export function startLive(client: QueryClient): void {
  stopLive();
  const controller = new AbortController();
  stop = controller;
  void follow(client, controller.signal);
}

export function stopLive(): void {
  stop?.abort();
  stop = undefined;
  state.status = 'idle';
  state.known = false;
}
