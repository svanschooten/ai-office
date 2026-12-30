import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BackendWaits,
  type BackendWait,
} from '../../src/runtime/backend-waits';
import type { ModelFailure } from '../../src/runtime/model-errors';

const REFUSED: ModelFailure = {
  kind: 'transient',
  reason: 'network',
  message: 'connect ECONNREFUSED',
  unreached: true,
};
const TIMEOUT: ModelFailure = {
  kind: 'transient',
  reason: 'network',
  message: 'timed out',
};
const MINUTE = 60_000;

describe('BackendWaits', () => {
  let up: Set<string>;
  let looks: { backend: string; at: number }[];
  let kept: string | undefined;
  let told: BackendWait[];
  let changes: string[];
  let start: number;
  const all: BackendWaits[] = [];

  /** As after a start: only what was kept is known. */
  const office = async () => {
    const waits = new BackendWaits({
      answers: async backend => {
        looks.push({ backend, at: Math.round((Date.now() - start) / 1000) });
        return up.has(backend);
      },
      load: async () => kept,
      save: async text => void (kept = text),
      onWait: ({ backend }) => changes.push(`waits for ${backend}`),
      onBack: backend => changes.push(`${backend} is back`),
      tell: async wait => void told.push(wait),
    });
    all.push(waits);
    await waits.restore();
    return waits;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    start = Date.now();
    up = new Set();
    looks = [];
    told = [];
    changes = [];
    kept = undefined;
  });
  afterEach(async () => {
    for (const waits of all.splice(0)) await waits.close();
    vi.useRealTimers();
  });

  it('looks less and less often, at most a minute apart, and is back at the first answer', async () => {
    const waits = await office();
    expect(await waits.isAway('lmstudio', REFUSED)).toBe(true);
    await vi.advanceTimersByTimeAsync(4 * MINUTE);
    expect(looks.map(l => l.at)).toEqual([5, 15, 35, 75, 135, 195]);
    expect(told).toHaveLength(1);

    up.add('lmstudio');
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(waits.list()).toEqual([]);
    expect(changes).toEqual(['waits for lmstudio', 'lmstudio is back']);
    const count = looks.length;
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(looks).toHaveLength(count);
  });

  it('waits for nothing that answers, as when only one call is slow', async () => {
    up.add('cloud');
    const waits = await office();
    expect(await waits.isAway('cloud', TIMEOUT)).toBe(false);
    up.clear();
    expect(await waits.isAway('cloud', TIMEOUT)).toBe(true);
  });

  it('does not take a stopped turn for a server that is away', async () => {
    const waits = await office();
    const signal = AbortSignal.abort();
    expect(await waits.isAway('cloud', TIMEOUT, signal)).toBe(false);
    expect(waits.list()).toEqual([]);
  });

  it('keeps two backends apart', async () => {
    const waits = await office();
    await waits.isAway('lmstudio', REFUSED);
    expect(waits.has('lmstudio')).toBe(true);
    expect(waits.has('cloud')).toBe(false);
    await waits.isAway('cloud', REFUSED);
    up.add('cloud');
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    expect(waits.list().map(w => w.backend)).toEqual(['lmstudio']);
    expect(told.map(w => w.backend)).toEqual(['lmstudio']);
  });

  it('goes on after a restart: since then, and told once', async () => {
    const before = await office();
    await before.isAway('lmstudio', REFUSED);
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    const [wait] = before.list();
    await before.close();

    const after = await office();
    expect(after.list()).toEqual([wait]);
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(told).toHaveLength(1);
    up.add('lmstudio');
    await vi.advanceTimersByTimeAsync(MINUTE);
    await after.close();
    expect((await office()).list()).toEqual([]);
  });

  it('neither hurries nor repeats itself for a server that comes and goes', async () => {
    const waits = await office();
    // It answers each look, and then no call
    up.add('lmstudio');
    for (let i = 0; i < 8; i++) {
      await waits.isAway('lmstudio', REFUSED);
      const from = looks.length;
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(looks).toHaveLength(from + 1);
    }
    const gaps = looks.map(({ at }, i) => at - i * 60);
    expect(gaps).toEqual([5, 10, 20, 40, 60, 60, 60, 60]);

    // A call that works starts afresh, but an hour has one notice at most
    waits.worked('lmstudio');
    for (let i = 0; i < 4; i++) {
      up.clear();
      await waits.isAway('lmstudio', REFUSED);
      await vi.advanceTimersByTimeAsync(5 * MINUTE);
      up.add('lmstudio');
      await vi.advanceTimersByTimeAsync(MINUTE);
      waits.worked('lmstudio');
    }
    expect(told).toHaveLength(1);
  });

  it('tells it at a later look when it could not be told', async () => {
    const waits = await office();
    const { deps } = waits as unknown as { deps: { tell: unknown } };
    const { tell } = deps;
    deps.tell = () => Promise.reject(new Error('the disk is full'));
    await waits.isAway('lmstudio', REFUSED);
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    deps.tell = tell;
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(told).toHaveLength(1);
  });

  it('looks at once when something changed, such as the address', async () => {
    const waits = await office();
    await waits.isAway('lmstudio', REFUSED);
    up.add('lmstudio');
    waits.lookNow('lmstudio');
    await vi.advanceTimersByTimeAsync(1);
    expect(waits.list()).toEqual([]);
  });

  it('starts nothing any more once it is closed', async () => {
    const waits = await office();
    await waits.close();
    expect(await waits.isAway('lmstudio', REFUSED)).toBe(true);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(looks).toEqual([]);
    expect(changes).toEqual([]);
  });
});
