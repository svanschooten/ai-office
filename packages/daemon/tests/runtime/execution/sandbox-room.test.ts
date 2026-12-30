import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MEMORY_CHECK_MS,
  SETTLE_MS,
  SandboxRoom,
} from '../../../src/runtime/execution/sandbox-room';

describe('SandboxRoom', () => {
  /** What a reading of the memory gives. */
  let free: number | undefined;
  let room: SandboxRoom;
  let started: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    free = undefined;
    started = [];
    room = new SandboxRoom(() => free);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Lets what is due happen. */
  const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

  async function run(name: string, place = room.place()) {
    const abort = new AbortController();
    const done = room
      .take(place, abort.signal, () => undefined)
      .then(
        () => void started.push(name),
        () => void room.leave(place)
      );
    await settle();
    return { place, done, abort, end: () => room.leave(place) };
  }

  it('starts those that wait in the order they came', async () => {
    room.configure({
      maxSandboxes: 1,
      minFreeMemoryMb: 0,
      sandboxMemoryMb: 500,
    });
    const early = room.place();
    const a = await run('a');
    const c = await run('c');
    // It came before c, but was held up by its project
    const b = await run('b', early);
    expect(started).toEqual(['a']);
    expect(room.status()).toMatchObject({
      running: 1,
      waiting: 2,
      maxSandboxes: 1,
      lacks: 'number',
    });

    a.end();
    await settle();
    expect(started).toEqual(['a', 'b']);
    b.end();
    c.end();
    expect(room.status()).toMatchObject({ running: 0, waiting: 0 });
  });

  it('lets one that is stopped out of the line', async () => {
    room.configure({
      maxSandboxes: 1,
      minFreeMemoryMb: 0,
      sandboxMemoryMb: 500,
    });
    const a = await run('a');
    const b = await run('b');
    await run('c');
    b.abort.abort();
    await b.done;
    expect(room.status().waiting).toBe(1);

    a.end();
    await settle();
    expect(started).toEqual(['a', 'c']);
  });

  it('takes no place for one that was stopped before', async () => {
    const place = room.place();
    await expect(
      room.take(place, AbortSignal.abort(), () => undefined)
    ).rejects.toThrow();
    expect(room.status()).toMatchObject({ running: 0, waiting: 0 });
  });

  it('waits for memory, and starts by itself once there is enough', async () => {
    room.configure({
      maxSandboxes: 8,
      minFreeMemoryMb: 1000,
      sandboxMemoryMb: 500,
    });
    free = 5000;
    await run('a');
    await settle(SETTLE_MS);
    free = 1499;
    await run('b');
    expect(started).toEqual(['a']);
    expect(room.status()).toMatchObject({
      lacks: 'memory',
      freeMemoryMb: 1499,
      neededMemoryMb: 1500,
    });

    free = 1500;
    await settle(MEMORY_CHECK_MS);
    expect(started).toEqual(['a', 'b']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('counts one that just started with all it may take', async () => {
    room.configure({
      maxSandboxes: 8,
      minFreeMemoryMb: 1000,
      sandboxMemoryMb: 500,
    });
    free = 2000;
    await run('a');
    await run('b');
    await run('c');
    expect(started).toEqual(['a', 'b']);

    await settle(SETTLE_MS + MEMORY_CHECK_MS);
    expect(started).toEqual(['a', 'b', 'c']);
  });

  it('always lets one run, however little is free', async () => {
    room.configure({
      maxSandboxes: 8,
      minFreeMemoryMb: 1000,
      sandboxMemoryMb: 500,
    });
    free = 10;
    const a = await run('a');
    await run('b');
    expect(started).toEqual(['a']);

    a.end();
    await settle();
    expect(started).toEqual(['a', 'b']);
  });

  it('goes by the number alone where memory is unknown or off', async () => {
    room.configure({
      maxSandboxes: 2,
      minFreeMemoryMb: 1000,
      sandboxMemoryMb: 500,
    });
    const a = await run('a');
    await run('b');
    await run('c');
    expect(started).toEqual(['a', 'b']);
    expect(room.status().freeMemoryMb).toBeNull();

    free = 10;
    room.configure({
      maxSandboxes: 2,
      minFreeMemoryMb: 0,
      sandboxMemoryMb: 500,
    });
    a.end();
    await settle();
    expect(started).toEqual(['a', 'b', 'c']);
  });

  it('takes on changed limits at once', async () => {
    room.configure({
      maxSandboxes: 1,
      minFreeMemoryMb: 0,
      sandboxMemoryMb: 500,
    });
    await run('a');
    await run('b');
    room.configure({
      maxSandboxes: 2,
      minFreeMemoryMb: 0,
      sandboxMemoryMb: 500,
    });
    await settle();
    expect(started).toEqual(['a', 'b']);
  });
});
