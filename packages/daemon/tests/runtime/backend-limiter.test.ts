import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  BackendLimiter,
  BackendLimiters,
  durationMs,
  errorReport,
  retryAfterMs,
} from '../../src/runtime/backend-limiter';

afterEach(() => vi.useRealTimers());

/** A limiter with a clock the test moves. */
function clocked(limits: ConstructorParameters<typeof BackendLimiter>[1]) {
  const clock = { now: 0 };
  return {
    clock,
    limiter: new BackendLimiter('b', limits, () => clock.now),
  };
}

describe('BackendLimiter', () => {
  it('never has more than max_concurrent calls in flight', async () => {
    const limiter = new BackendLimiter('b', { max_concurrent: 2 });
    let inFlight = 0;
    let most = 0;
    const call = async () => {
      const permit = await limiter.acquire();
      await permit.run(async () => {
        most = Math.max(most, ++inFlight);
        await new Promise(resolve => setTimeout(resolve, 2));
        inFlight--;
      });
      permit.release();
    };
    await Promise.all(Array.from({ length: 10 }, call));
    expect(most).toBe(2);
    expect(limiter.inFlight).toBe(0);
  });

  it('gives no permit while the slots are taken', async () => {
    const limiter = new BackendLimiter('b', { max_concurrent: 1 });
    const first = limiter.tryAcquire()!;
    expect(limiter.tryAcquire()).toBeUndefined();
    const second = limiter.acquire();
    first.release();
    first.release();
    const permit = await second;
    expect(limiter.inFlight).toBe(1);
    permit.release();
    expect(limiter.inFlight).toBe(0);
  });

  it('lends its slot to others, and holds one at most', async () => {
    const limiter = new BackendLimiter('b', { max_concurrent: 1 });
    const first = limiter.tryAcquire()!;
    first.suspend();
    first.suspend();
    const second = limiter.tryAcquire()!;
    expect(first.tryResume()).toBe(false);
    const resumed = Promise.all([first.resume(), first.resume()]);
    second.release();
    await resumed;
    expect(limiter.inFlight).toBe(1);

    first.suspend();
    first.release();
    // Too late: nothing would give the slot back
    await first.resume();
    expect(limiter.inFlight).toBe(0);
  });

  it('stops waiting for a slot when aborted', async () => {
    const limiter = new BackendLimiter('b', { max_concurrent: 1 });
    const first = limiter.tryAcquire()!;
    const abort = new AbortController();
    const waiting = limiter.acquire(abort.signal);
    abort.abort(new Error('stop'));
    await expect(waiting).rejects.toThrow('stop');
    first.release();
    expect(limiter.inFlight).toBe(0);
  });

  it('refills requests over a minute', async () => {
    const { clock, limiter } = clocked({ rpm: 2 });
    const permit = limiter.tryAcquire()!;
    await permit.run(async () => 1);
    await permit.run(async () => 1);
    permit.release();
    expect(limiter.tryAcquire()).toBeUndefined();
    expect(limiter.readyAt()).toBe(30_000);
    clock.now = 30_000;
    expect(limiter.tryAcquire()).toBeDefined();
  });

  it('keeps what was spent when the rate changes', async () => {
    const { clock, limiter } = clocked({ rpm: 2 });
    const permit = limiter.tryAcquire()!;
    await permit.run(async () => 1);
    await permit.run(async () => 1);
    permit.release();
    expect(limiter.tryAcquire()).toBeUndefined();

    // A higher rate is not a fresh minute
    limiter.reconfigure({ rpm: 4 });
    expect(limiter.tryAcquire()).toBeUndefined();
    clock.now = 15_000;
    expect(limiter.tryAcquire()).toBeDefined();
  });

  it('waits for the tokens a call used', () => {
    const { clock, limiter } = clocked({ tpm: 600 });
    limiter.observe({ tokens: 900 });
    expect(limiter.readyAt()).toBeGreaterThan(30_000);
    clock.now = limiter.readyAt();
    expect(limiter.tryAcquire()).toBeDefined();
  });

  it('counts every request of an agent loop', () => {
    const { limiter } = clocked({ rpm: 3 });
    limiter.observe({ requests: 3 });
    expect(limiter.readyAt()).toBe(0);
    limiter.observe({ requests: 2 });
    expect(limiter.readyAt()).toBeGreaterThan(0);
  });

  it('holds each step of an agent loop to the rate limits', async () => {
    vi.useFakeTimers({ now: 0 });
    const limiter = new BackendLimiter('b', { rpm: 2 });
    const permit = limiter.tryAcquire()!;
    const started: number[] = [];
    const call = permit.run(
      async () => {
        for (let step = 0; step < 3; step++) {
          if (step > 0) await permit.nextRequest();
          started.push(Date.now());
        }
        return { steps: [1, 2, 3] };
      },
      r => ({ requests: r.steps.length })
    );
    await vi.advanceTimersByTimeAsync(0);
    // Two requests a minute: the third step waits half a minute
    expect(started).toEqual([0, 0]);
    await vi.advanceTimersByTimeAsync(30_000);
    await call;
    expect(started).toEqual([0, 0, 30_000]);
    // The steps were counted as they started, not again afterwards
    expect(limiter.readyAt()).toBe(60_000);
  });

  it('stops waiting for a next request when the call is stopped', async () => {
    const limiter = new BackendLimiters(() => ({ rpm: 1 })).for('a');
    const stop = new AbortController();
    const permit = await limiter.acquire();
    const call = permit.run(() => permit.nextRequest(), undefined, stop.signal);
    stop.abort(new Error('stopped'));
    await expect(call).rejects.toThrow('stopped');
  });

  it('holds calls back as Retry-After says', async () => {
    vi.useFakeTimers();
    const limiter = new BackendLimiter('b');
    const permit = limiter.tryAcquire()!;
    await expect(
      permit.run(async () => {
        throw Object.assign(new Error('slow down'), {
          statusCode: 429,
          responseHeaders: { 'Retry-After': '2' },
        });
      })
    ).rejects.toThrow('slow down');

    let done = false;
    const next = permit.run(async () => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await next;
    expect(done).toBe(true);
  });

  it('follows x-ratelimit and anthropic headers', () => {
    const { limiter } = clocked({});
    limiter.observe({
      headers: {
        'x-ratelimit-remaining-requests': '0',
        'x-ratelimit-reset-requests': '1m30s',
      },
    });
    expect(limiter.readyAt()).toBe(90_000);
    limiter.observe({
      headers: {
        'anthropic-ratelimit-tokens-remaining': '0',
        'anthropic-ratelimit-tokens-reset': new Date(120_000).toISOString(),
      },
    });
    expect(limiter.readyAt()).toBe(120_000);
  });

  it('tells listeners when a slot comes free', () => {
    const limiters = new BackendLimiters(() => ({ max_concurrent: 1 }));
    const freed = vi.fn();
    limiters.onRelease(freed);
    limiters.for('a').tryAcquire()!.release();
    expect(freed).toHaveBeenCalledOnce();
    expect(limiters.usage()).toEqual({ a: 0 });
  });
});

describe('rate limit headers', () => {
  it('reads Retry-After as seconds, a date or milliseconds', () => {
    expect(retryAfterMs({ 'retry-after': '3' }, 0)).toBe(3000);
    expect(retryAfterMs({ 'retry-after-ms': '250' }, 0)).toBe(250);
    expect(
      retryAfterMs({ 'retry-after': new Date(5000).toUTCString() }, 1000)
    ).toBe(4000);
    expect(retryAfterMs({ 'retry-after': 'soon' }, 0)).toBeUndefined();
  });

  it('reads reset durations', () => {
    expect(durationMs('20ms')).toBe(20);
    expect(durationMs('1.5s')).toBe(1500);
    expect(durationMs('6m0s')).toBe(360_000);
    expect(durationMs('tomorrow')).toBeUndefined();
  });

  it('finds status and headers in a wrapped error', () => {
    const cause = { statusCode: 429, responseHeaders: { 'retry-after': '1' } };
    expect(errorReport(new Error('x', { cause }))).toEqual({
      status: 429,
      headers: { 'retry-after': '1' },
    });
    expect(errorReport(new Error('plain'))).toEqual({});
  });
});
