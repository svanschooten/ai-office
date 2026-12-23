import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { withProtectedPaths } from '../../../src/runtime/execution/sandbox-turns';
import { tempDir } from './helpers';

describe('withProtectedPaths', () => {
  const root = tempDir('turns');
  /** A project with nothing to lock, one with a `.env` in a folder. */
  const plain = path.join(root, 'plain');
  const locked = path.join(root, 'locked');

  beforeAll(() => {
    fs.mkdirSync(plain);
    fs.mkdirSync(path.join(locked, 'api/inner'), { recursive: true });
    fs.writeFileSync(path.join(locked, 'api/.env'), 'x');
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  /** A run that goes on until it is ended. */
  function start(workspace: string, signal?: AbortSignal) {
    let end!: () => void;
    let hold!: (gone: Promise<unknown>) => void;
    const state = { started: false, paths: [] as string[] };
    const done = withProtectedPaths(
      workspace,
      [],
      signal,
      (paths, until) =>
        new Promise<void>(resolve => {
          state.started = true;
          state.paths = paths.map(p => p.rel);
          end = resolve;
          hold = until;
        })
    );
    return {
      state,
      done,
      end: () => end(),
      hold: (gone: Promise<unknown>) => hold(gone),
    };
  }

  const settle = () => new Promise(resolve => setTimeout(resolve, 100));

  it('runs side by side where nothing is locked', async () => {
    const runs = [start(plain), start(plain)];
    await settle();

    expect(runs.map(r => r.state.started)).toEqual([true, true]);
    for (const run of runs) run.end();
    await Promise.all(runs.map(r => r.done));
  });

  it('runs alone where folders are locked, in the order they came', async () => {
    const first = start(locked);
    const second = start(locked);
    // Another project is not held up
    const other = start(plain);
    await settle();
    expect([first, second, other].map(r => r.state.started)).toEqual([
      true,
      false,
      true,
    ]);

    first.end();
    await first.done;
    await settle();
    expect(second.state.started).toBe(true);

    second.end();
    other.end();
    await Promise.all([second.done, other.done]);
  });

  it('looks again after waiting, for a folder inside the other too', async () => {
    const inner = path.join(locked, 'api/inner');
    const beside = start(inner);
    await settle();
    const later = start(locked);
    await settle();
    expect(later.state.started).toBe(false);

    fs.writeFileSync(path.join(locked, 'api/.env.new'), 'x');
    try {
      beside.end();
      await beside.done;
      await settle();

      expect(later.state.paths).toContain('api/.env.new');
      later.end();
      await later.done;
    } finally {
      fs.rmSync(path.join(locked, 'api/.env.new'));
    }
  });

  it('holds the turn until what a run left behind is gone', async () => {
    const first = start(locked);
    await settle();
    let gone!: () => void;
    first.hold(new Promise<void>(resolve => (gone = resolve)));
    first.end();
    await first.done;

    const second = start(locked);
    await settle();
    expect(second.state.started).toBe(false);
    gone();
    await settle();
    expect(second.state.started).toBe(true);
    second.end();
    await second.done;
  });

  it('gives up its place when cancelled, and ends its turn when it fails', async () => {
    const first = start(locked);
    await settle();
    const abort = new AbortController();
    const cancelled = start(locked, abort.signal);
    const third = start(locked);
    await settle();

    abort.abort();
    await expect(cancelled.done).rejects.toThrow(/aborted/);
    first.end();
    await first.done;
    await settle();
    expect(cancelled.state.started).toBe(false);
    expect(third.state.started).toBe(true);
    third.end();
    await third.done;

    await expect(
      withProtectedPaths(locked, [], undefined, () =>
        Promise.reject(new Error('failed'))
      )
    ).rejects.toThrow('failed');
    const after = start(locked);
    await settle();
    expect(after.state.started).toBe(true);
    after.end();
    await after.done;
  });
});
