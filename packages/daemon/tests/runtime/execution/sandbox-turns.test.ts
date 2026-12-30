import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  findProtectedPaths,
  type ProtectedPath,
} from '../../../src/runtime/execution/protected-paths';
import { withProtectedPaths } from '../../../src/runtime/execution/sandbox-turns';
import { SandboxRoom } from '../../../src/runtime/execution/sandbox-room';
import type { RunResult } from '../../../src/runtime/execution/types';
import { nextWait, tempDir } from './helpers';

// The real search, which a test can also script
vi.mock('../../../src/runtime/execution/protected-paths', async original => {
  const real =
    await original<
      typeof import('../../../src/runtime/execution/protected-paths')
    >();
  return { findProtectedPaths: vi.fn(real.findProtectedPaths) };
});

const RESULT: RunResult = {
  stdout: '',
  stderr: '',
  exitCode: 0,
  truncated: false,
  timedOut: false,
};

describe('withProtectedPaths', () => {
  let root: string;
  /** A project with a `.env` in a folder. */
  let project: string;
  const open: Array<() => void> = [];

  const write = (rel: string) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'x');
  };

  beforeEach(() => {
    root = tempDir('turns');
    project = path.join(root, 'project');
    write('project/api/.env');
    write('project/api/inner/code');
    write('project/config/secrets/key');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const end of open.splice(0)) end();
    await new Promise(resolve => setImmediate(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** A position that hides more, so it mounts something else. */
  const MORE = ['config/secrets/'];

  /** A run that goes on until it is ended. */
  function start(
    workspace = project,
    patterns: string[] = [],
    signal?: AbortSignal,
    room?: SandboxRoom
  ) {
    let end!: () => void;
    let began!: () => void;
    const state = { started: false, paths: [] as string[] };
    const started = new Promise<'started'>(
      resolve => (began = () => resolve('started'))
    );
    const done = withProtectedPaths(
      workspace,
      patterns,
      signal,
      paths =>
        new Promise<RunResult>(resolve => {
          state.started = true;
          state.paths = paths.map(p => p.rel);
          end = () => resolve({ ...RESULT });
          open.push(end);
          began();
        }),
      room
    );
    return {
      state,
      started,
      done,
      end: () => end(),
    };
  }

  /** Whether a run starts or has to wait; one undecided run at a time. */
  async function outcome(run: () => ReturnType<typeof start>) {
    const waits = nextWait();
    const started = run();
    return {
      ...started,
      first: await Promise.race([waits, started.started]),
    };
  }

  async function finish(...runs: Array<ReturnType<typeof start>>) {
    for (const run of runs) {
      await run.started;
      run.end();
      await run.done;
    }
  }

  it('runs side by side where the mounts are the same', async () => {
    const one = await outcome(() => start());
    const two = await outcome(() => start());
    // What differs in the office folder is read-only for both anyway
    write('project/.ai-office/worker-1.db');
    const three = await outcome(() => start());

    expect([one, two, three].map(r => r.first)).toEqual([
      'started',
      'started',
      'started',
    ]);
    await finish(one, two, three);
  });

  it.each([
    ['hides more', () => undefined, MORE],
    ['finds a new protected file', () => write('project/b/.env'), []],
    ['finds a new git folder', () => write('project/.git/HEAD'), []],
    [
      'finds a protected folder removed and made again',
      () => {
        fs.rmSync(path.join(project, 'api'), { recursive: true });
        write('project/api/.env');
      },
      [],
    ],
    [
      'finds a hidden file replaced',
      () => {
        write('project/new');
        fs.renameSync(
          path.join(project, 'new'),
          path.join(project, 'api/.env')
        );
      },
      [],
    ],
    ['finds one gone', () => fs.rmSync(path.join(project, 'api/.env')), []],
    [
      'finds a locked folder replaced by another',
      () => {
        fs.renameSync(path.join(project, 'api'), path.join(project, 'old'));
        write('project/api/.env');
        fs.rmSync(path.join(project, 'old'), { recursive: true });
      },
      [],
    ],
  ] as const)('waits for a run when it %s', async (_, change, patterns) => {
    const one = await outcome(() => start());
    // Longer than the steps of the clock that a file's time of making has
    await new Promise(resolve => setTimeout(resolve, 20));
    change();
    const two = await outcome(() => start(project, [...patterns]));

    expect(two.first).toBe('waiting');
    expect(two.state.started).toBe(false);
    await finish(one, two);
  });

  it('keeps a project inside another one apart from it', async () => {
    const outer = await outcome(() => start());
    const inner = await outcome(() => start(path.join(project, 'api')));
    const beside = await outcome(() => start(path.join(root, 'project-2')));

    expect(inner.first).toBe('waiting');
    // Its name only starts the same
    expect(beside.first).toBe('started');
    await finish(outer, inner, beside);
  });

  it('keeps nested projects apart even where what they mount reads alike', async () => {
    const hidden: ProtectedPath[] = [
      { rel: '.env', isDirectory: false, mode: 'hidden' },
    ];
    const search = vi.mocked(findProtectedPaths);
    search.mockResolvedValueOnce(hidden).mockResolvedValueOnce(hidden);

    const outer = await outcome(() => start());
    const inner = await outcome(() => start(path.join(project, 'api')));

    expect(inner.first).toBe('waiting');
    await finish(outer, inner);
  });

  it('lets none pass one that came first and waits', async () => {
    const one = await outcome(() => start());
    const two = await outcome(() => start(project, MORE));
    const three = await outcome(() => start());

    expect(three.first).toBe('waiting');
    await finish(one, two);
    await finish(three);
  });

  /** Do `during` while the next search reads the project folder. */
  function duringSearch(during: () => Promise<void>): void {
    const readdir = fs.promises.readdir.bind(fs.promises);
    let done = false;
    vi.spyOn(fs.promises, 'readdir').mockImplementation((async (
      ...args: Parameters<typeof readdir>
    ) => {
      const entries = await readdir(...args);
      if (args[0] !== project || done) return entries;
      done = true;
      await during();
      // What another run moved away is missed by this search
      return (entries as unknown as fs.Dirent[]).filter(e => e.name !== 'api');
    }) as typeof fs.promises.readdir);
  }

  it('searches again when a run with other mounts ended during the search', async () => {
    const other = await outcome(() => start(project, MORE));
    duringSearch(async () => {
      other.end();
      await other.done;
    });

    const run = start();
    await run.started;

    expect(run.state.paths).toContain('api/.env');
    await finish(run);
  });

  it('searches again when a run with other mounts started during the search', async () => {
    duringSearch(async () => {
      const other = start(project, MORE);
      await other.started;
      other.end();
      await other.done;
    });

    const run = start();
    await run.started;

    expect(run.state.paths).toContain('api/.env');
    await finish(run);
  });

  it('goes alone when other runs keep spoiling its search', async () => {
    const search = vi.mocked(findProtectedPaths);
    const real = search.getMockImplementation()!;
    const found = (name: string): ProtectedPath[] => [
      { rel: name, isDirectory: false, mode: 'hidden' },
    ];
    let searches = 0;
    // Each search finds something new, after a run that mounts what the one
    // before it found has come and gone
    const spoiled = async (): Promise<ProtectedPath[]> => {
      const n = ++searches;
      search.mockResolvedValueOnce(found(`.env.${n - 1}`));
      const other = start();
      await other.started;
      other.end();
      await other.done;
      if (n < 3) search.mockImplementationOnce(spoiled);
      return found(`.env.${n}`);
    };
    search.mockClear();
    search.mockImplementationOnce(spoiled);

    const run = start();
    await run.started;

    // Three spoiled searches and their three runs, then one with none
    expect(search).toHaveBeenCalledTimes(7);
    search.mockImplementation(real);
    // Alone for the whole run, also next to one that mounts the same
    const next = await outcome(() => start());
    expect(next.first).toBe('waiting');
    await finish(run, next);
  });

  it('gives up its place when cancelled, and ends its turn when it fails', async () => {
    const one = await outcome(() => start());
    const abort = new AbortController();
    const cancelled = await outcome(() => start(project, MORE, abort.signal));
    const three = await outcome(() => start());
    expect(three.first).toBe('waiting');

    abort.abort();
    await expect(cancelled.done).rejects.toThrow(/aborted/);
    // It waited for the cancelled one only
    await three.started;
    expect(cancelled.state.started).toBe(false);
    await finish(one, three);

    await expect(
      withProtectedPaths(project, MORE, undefined, () =>
        Promise.reject(new Error('failed'))
      )
    ).rejects.toThrow('failed');
    const after = await outcome(() => start());
    expect(after.first).toBe('started');
    await finish(after);
  });

  describe('with room for one', () => {
    let room: SandboxRoom;
    const other = () => path.join(root, 'other');

    beforeEach(() => {
      write('other/file');
      room = new SandboxRoom(() => undefined);
      room.configure({
        maxSandboxes: 1,
        minFreeMemoryMb: 0,
        sandboxMemoryMb: 500,
      });
    });

    const begin = (workspace = project, patterns: string[] = []) =>
      outcome(() => start(workspace, patterns, undefined, room));

    /** Whichever starts first, the other one waits for it. */
    async function finishBoth(
      a: ReturnType<typeof start>,
      b: ReturnType<typeof start>
    ) {
      await Promise.race([a.started, b.started]);
      const [next, last] = a.state.started ? [a, b] : [b, a];
      expect(last.state.started).toBe(false);
      await finish(next, last);
    }

    it('waits for another project, and finds what was made meanwhile', async () => {
      const one = await begin(other());
      const two = await begin();
      expect(two.first).toBe('waiting');
      expect(room.status()).toMatchObject({ running: 1, waiting: 1 });
      write('project/later/.env');

      await finish(one);
      await two.started;

      expect(two.state.paths).toContain('later/.env');
      await finish(two);
      expect(room.status()).toMatchObject({ running: 0, waiting: 0 });
    });

    it('goes on when its project and the room are both short', async () => {
      const one = await begin();
      const two = await begin(project, MORE);
      // It waits for the project, and holds nobody up in the room
      expect(room.status()).toMatchObject({ running: 1, waiting: 0 });
      const three = await begin(other());
      expect([two.first, three.first]).toEqual(['waiting', 'waiting']);

      await finish(one);
      await finishBoth(two, three);
    });

    it('starts over when one beside it changed what it mounts', async () => {
      const one = await begin(other());
      const two = await begin();
      const three = await begin();
      write('project/later/.env');

      await finish(one);
      await finishBoth(two, three);

      for (const { state } of [two, three]) {
        expect(state.paths).toContain('later/.env');
      }
      expect(room.status()).toMatchObject({ running: 0, waiting: 0 });
    });
  });

  it('says how long it waited, and how much it had to mount when slow', async () => {
    for (let i = 0; i < 100; i++) write(`project/many/.env.${i}`);
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const slow = () =>
      Promise.resolve({ ...RESULT, stderr: 'Killed', timedOut: true });
    const one = await outcome(() => start());
    const waits = nextWait();
    const two = withProtectedPaths(project, MORE, undefined, slow);
    await waits;
    now.mockReturnValue(3_000);
    await finish(one);

    const result = await two;

    expect(result.waitedMs).toBe(2_000);
    expect(result.stderr).toMatch(
      /^Killed\nThe sandbox had 10\d protected paths to mount first/
    );
  });
});
