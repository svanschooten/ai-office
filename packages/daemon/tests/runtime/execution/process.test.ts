import { describe, it, expect, vi } from 'vitest';
import { Logger } from '@svanschooten/ai-office-core/logger';
import {
  spawnBounded,
  hostToolEnv,
} from '../../../src/runtime/execution/process';
import {
  sandboxCwd,
  sandboxEnv,
  resolveWorkspace,
} from '../../../src/runtime/execution/types';
import { tempDir } from './helpers';

const env = { PATH: '/usr/bin:/bin' };

describe('spawnBounded', () => {
  it('returns output and exit code', async () => {
    const result = await spawnBounded(
      'sh',
      ['-c', 'echo out; echo err >&2; exit 3'],
      {
        env,
        timeoutMs: 5000,
        maxOutputBytes: 1000,
      }
    );
    expect(result).toMatchObject({
      stdout: 'out\n',
      stderr: 'err\n',
      exitCode: 3,
      truncated: false,
      timedOut: false,
    });
  });

  it('passes stdin', async () => {
    const result = await spawnBounded('cat', [], {
      env,
      stdin: 'hello',
      timeoutMs: 5000,
      maxOutputBytes: 1000,
    });
    expect(result.stdout).toBe('hello');
  });

  it('does not inherit the daemon environment', async () => {
    process.env.AI_OFFICE_TEST_SECRET = 'leak';
    try {
      const result = await spawnBounded(
        'sh',
        ['-c', 'echo "[$AI_OFFICE_TEST_SECRET]"'],
        {
          env,
          timeoutMs: 5000,
          maxOutputBytes: 1000,
        }
      );
      expect(result.stdout.trim()).toBe('[]');
    } finally {
      delete process.env.AI_OFFICE_TEST_SECRET;
    }
  });

  it('kills the process at its timeout', async () => {
    const started = Date.now();
    const result = await spawnBounded('sh', ['-c', 'while :; do :; done'], {
      env,
      timeoutMs: 300,
      maxOutputBytes: 1000,
    });
    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
    expect(result.stderr).toContain('Killed after timeout');
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('caps output size', async () => {
    const result = await spawnBounded('sh', ['-c', 'yes | head -c 100000'], {
      env,
      timeoutMs: 5000,
      maxOutputBytes: 1000,
    });
    expect(result.truncated).toBe(true);
    expect(result.stdout.length).toBe(500);
  });

  it('does not split a character at the output limit', async () => {
    // 'é' is two bytes; a 9-byte cap per stream cuts the fifth one in half
    const result = await spawnBounded('sh', ['-c', "printf 'éééééé'"], {
      env,
      timeoutMs: 5000,
      maxOutputBytes: 18,
    });
    expect(result.truncated).toBe(true);
    expect(result.stdout).toBe('éééé');
  });

  it('reports a missing binary without throwing', async () => {
    const result = await spawnBounded('ai-office-no-such-binary', [], {
      env,
      timeoutMs: 5000,
      maxOutputBytes: 1000,
    });
    expect(result.exitCode).toBe(127);
    expect(result.stderr).toContain('Failed to start');
  });
});

describe('hostToolEnv', () => {
  it('only passes variables the runner binary needs', () => {
    process.env.AI_OFFICE_TEST_SECRET = 'leak';
    try {
      expect(hostToolEnv()).not.toHaveProperty('AI_OFFICE_TEST_SECRET');
    } finally {
      delete process.env.AI_OFFICE_TEST_SECRET;
    }
  });
});

describe('sandbox helpers', () => {
  it('resolves working directories inside the workspace', () => {
    expect(sandboxCwd(undefined)).toBe('/workspace');
    expect(sandboxCwd('.')).toBe('/workspace');
    expect(sandboxCwd('src/lib/')).toBe('/workspace/src/lib/');
    expect(sandboxCwd('a/../b')).toBe('/workspace/b');
  });

  it('rejects working directories outside the workspace', () => {
    expect(() => sandboxCwd('/etc')).toThrow(/relative/);
    expect(() => sandboxCwd('..')).toThrow(/leaves/);
    expect(() => sandboxCwd('a/../../etc')).toThrow(/leaves/);
  });

  it('builds a fixed base environment', () => {
    const result = sandboxEnv({ FOO: 'bar' }, { HOME: '/x' });
    expect(result).toMatchObject({ FOO: 'bar', HOME: '/x', LANG: 'C.UTF-8' });
    expect(result.PATH).not.toBe(process.env.PATH);
    expect(() => sandboxEnv({ 'A=B': 'x' })).toThrow(/Invalid/);
  });

  it('requires an existing absolute workspace directory', () => {
    const dir = tempDir('ws');
    expect(resolveWorkspace(dir)).toBe(dir);
    expect(() => resolveWorkspace('relative/dir')).toThrow(/absolute/);
    expect(() => resolveWorkspace(`${dir}/missing`)).toThrow();
  });
});

describe('spawnBounded with a signal', () => {
  it('kills the program when aborted', async () => {
    const abort = new AbortController();
    const cleanup = vi.fn().mockResolvedValue(undefined);
    const running = spawnBounded(
      process.execPath,
      ['-e', 'setTimeout(() => {}, 60000)'],
      {
        env: {},
        timeoutMs: 60_000,
        maxOutputBytes: 1000,
        signal: abort.signal,
        onTimeout: cleanup,
      }
    );
    abort.abort();
    const result = await running;
    expect(result).toMatchObject({ exitCode: null, timedOut: false });
    expect(result.stderr).toContain('Killed: interrupted');
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it('reports the end only when the cleanup is done', async () => {
    let done: () => void = () => undefined;
    let ended = false;
    const running = spawnBounded(process.execPath, ['-e', ''], {
      env: {},
      timeoutMs: 60_000,
      maxOutputBytes: 1000,
      signal: AbortSignal.abort(),
      onTimeout: () =>
        new Promise<undefined>(resolve => (done = () => resolve(undefined))),
    }).then(result => {
      ended = true;
      return result;
    });
    // Long enough for the killed process to be gone several times over
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(ended).toBe(false);

    done();
    expect((await running).stderr).toContain('Killed: interrupted');
  });

  it('kills at once when already aborted', async () => {
    const result = await spawnBounded(
      process.execPath,
      ['-e', 'setTimeout(() => {}, 60000)'],
      {
        env: {},
        timeoutMs: 60_000,
        maxOutputBytes: 1000,
        signal: AbortSignal.abort(),
      }
    );
    expect(result.stderr).toContain('Killed: interrupted');
  });
});

describe('spawnBounded with a guard', () => {
  const run = (
    script: string,
    ended: number | undefined,
    signal?: AbortSignal
  ) =>
    spawnBounded(process.execPath, ['-e', script], {
      env: {},
      timeoutMs: 60_000,
      maxOutputBytes: 1000,
      signal,
      guard: () => ({
        stop: () => undefined,
        ended: () => Promise.resolve(ended),
      }),
    });

  it('does not count a run as ended while something of it may run', async () => {
    const log = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
    try {
      const result = await run('', 4321);
      expect(result.exitCode).toBeNull();
      expect(result.stderr).toContain('Not ended: process 4321');
      expect(log).toHaveBeenCalledOnce();
    } finally {
      log.mockRestore();
    }
  });

  it('kills the process after all when the guard cannot stop it', async () => {
    const result = await run(
      'setTimeout(() => {}, 60000)',
      undefined,
      AbortSignal.abort()
    );
    expect(result.exitCode).toBeNull();
    // The guard saw nothing left, but the process had to be given up on
    expect(result.stderr).toContain('Not ended');
  }, 30_000);
});
