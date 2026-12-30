import { ApiRequestError, type ApiEvent } from '@svanschooten/ai-office-contract';
import { QueryClient } from '@tanstack/vue-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '@/api/keys';

/** A stream the test feeds; `null` ends it, an error breaks it. */
type Said = { id?: number; data?: string } | null | Error;
class Stream {
  private said: Said[] = [];
  private wake = () => {};
  say(...said: Said[]) {
    this.said.push(...said);
    this.wake();
  }
  async *read(signal: AbortSignal) {
    signal.addEventListener('abort', () => this.wake());
    for (;;) {
      const next = this.said.shift();
      if (next === null || signal.aborted) return;
      if (next instanceof Error) throw next;
      if (next !== undefined) yield next;
      else await new Promise<void>(resolve => (this.wake = resolve));
    }
  }
}

let streams: Stream[];
/** From where each stream was asked to go on. */
let since: (number | undefined)[];
const signedOut = vi.fn();
const api = {
  getOfficeSnapshot: vi.fn(),
  getEvents: vi.fn(),
  stream: (query: { since?: number }, signal: AbortSignal) => {
    since.push(query.since);
    const stream = new Stream();
    streams.push(stream);
    return stream.read(signal);
  },
};
vi.mock('@/api/client', () => ({
  api,
  signedOut,
  isUnauthorized: (e: unknown) => e instanceof ApiRequestError && e.status === 401,
}));
const { live, onEvent, recentEvents, restartAsked, startLive, stopLive } =
  await import('@/api/live');

const event = (seq: number, type = 'task.updated', data?: object) =>
  ({ seq, type, project_id: 'p', data }) as unknown as ApiEvent;
const frame = (e: ApiEvent) => ({ id: e.seq, data: JSON.stringify(e) });
/** Let what waits on promises go on, without the clock moving. */
const settle = () => vi.advanceTimersByTimeAsync(0);

let client: QueryClient;
let refreshed: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  vi.useFakeTimers();
  streams = [];
  since = [];
  signedOut.mockReset();
  api.getOfficeSnapshot.mockReset().mockResolvedValue({ seq: 5 });
  api.getEvents.mockReset().mockResolvedValue({ items: [event(4), event(5)] });
  client = new QueryClient();
  refreshed = vi.spyOn(client, 'invalidateQueries');
  startLive(client);
  await settle();
});
afterEach(() => {
  stopLive();
  vi.useRealTimers();
});

const seqs = () => recentEvents.value.map(e => e.seq);

describe('the live office', () => {
  it('starts from a snapshot and goes on from there', async () => {
    expect(live).toMatchObject({ status: 'connecting', seq: 5, known: true });
    expect(client.getQueryData(keys.snapshot)).toEqual({ seq: 5 });
    expect(seqs()).toEqual([5, 4]);
    expect(since).toEqual([5]);

    streams[0]!.say({}, frame(event(6)));
    await settle();
    expect(live).toMatchObject({ status: 'live', seq: 6 });
    // Sent twice, kept once
    streams[0]!.say(frame(event(6)));
    await settle();
    expect(seqs()).toEqual([6, 5, 4]);
  });

  it('refreshes what a burst of events made stale, once', async () => {
    refreshed.mockClear();
    streams[0]!.say(frame(event(6)), frame(event(7)), frame(event(8)));
    await settle();
    expect(refreshed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(250);
    expect(refreshed.mock.calls).toEqual([
      [{ queryKey: keys.tasks('p'), exact: true }],
      [{ queryKey: keys.checkpoints('p'), exact: true }],
    ]);
  });

  it('tells listeners what happens now, not what they missed', async () => {
    const heard: number[] = [];
    const stop = onEvent(e => heard.push(e.seq));
    // Sent at once: it happened before
    streams[0]!.say(frame(event(6)));
    await settle();
    await vi.advanceTimersByTimeAsync(1000);
    streams[0]!.say(frame(event(7)));
    await settle();
    expect(heard).toEqual([7]);
    stop();
    streams[0]!.say(frame(event(8)));
    await settle();
    expect(heard).toEqual([7]);
  });

  it('takes up a lost stream where it ended, waiting longer each time', async () => {
    streams[0]!.say(frame(event(6)), new Error('network'));
    await settle();
    expect(live.status).toBe('offline');
    const lost = live.lostAt;
    expect(lost).toBeInstanceOf(Date);

    await vi.advanceTimersByTimeAsync(1000);
    expect(since).toEqual([5, 6]);
    streams[1]!.say(new Error('network'));
    await settle();
    // It is still the same loss
    expect(live.lostAt).toEqual(lost);
    await vi.advanceTimersByTimeAsync(1999);
    expect(since).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(since).toEqual([5, 6, 6]);

    streams[2]!.say({});
    await settle();
    expect(live).toMatchObject({ status: 'live', lostAt: undefined });
    expect(api.getOfficeSnapshot).toHaveBeenCalledTimes(1);
    // The next loss starts with a short wait again
    streams[2]!.say(null);
    await settle();
    await vi.advanceTimersByTimeAsync(1000);
    expect(since).toHaveLength(4);
  });

  it('starts over when the log no longer goes back that far', async () => {
    api.getOfficeSnapshot.mockResolvedValue({ seq: 90 });
    api.getEvents.mockResolvedValue({ items: [event(90)] });
    streams[0]!.say(new ApiRequestError('gone', 409));
    await settle();
    await vi.advanceTimersByTimeAsync(1000);
    expect(since).toEqual([5, 90]);
    expect(seqs()).toEqual([90]);
  });

  it('ends when the session does', async () => {
    streams[0]!.say(new ApiRequestError('no', 401));
    await settle();
    expect(signedOut).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(since).toHaveLength(1);
  });

  it('stops while it waits to try again', async () => {
    streams[0]!.say(new Error('network'));
    await settle();
    stopLive();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(since).toHaveLength(1);
    expect(live.status).toBe('idle');
  });

  it('follows a restart from asking to its end', async () => {
    restartAsked('quiet');
    expect(live.restarting).toBe('quiet');
    streams[0]!.say(frame(event(6, 'office.restarting', { when: 'now' })));
    await settle();
    expect(live.restarting).toBe('now');
    streams[0]!.say(frame(event(7, 'office.restart_cancelled', { reason: 'asked' })));
    await settle();
    expect(live).toMatchObject({ restarting: undefined, refused: undefined });
  });
});
