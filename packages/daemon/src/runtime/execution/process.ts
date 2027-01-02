import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { UnprotectablePathError, type RunResult } from './types';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

/** Grace period for a killed process to report its exit before we give up. */
const KILL_GRACE_MS = 5000;

/**
 * Collects output up to a byte limit and drops the rest: what comes after it,
 * or, keeping the end, what came before.
 */
class BoundedOutput {
  private chunks: Buffer[] = [];
  private size = 0;
  truncated = false;

  constructor(
    private readonly limit: number,
    private readonly keep: 'start' | 'end' = 'start'
  ) {}

  push(chunk: Buffer): void {
    if (this.keep === 'end') {
      this.chunks.push(chunk);
      this.size += chunk.length;
      // Whole chunks that fall outside the limit go; the rest is cut at the
      // end, so nothing is copied for each chunk
      while (this.size - this.chunks[0]!.length >= this.limit) {
        this.size -= this.chunks.shift()!.length;
        this.truncated = true;
      }
      return;
    }
    const room = this.limit - this.size;
    if (chunk.length > room) {
      this.truncated = true;
    }
    if (room <= 0) {
      return;
    }
    const kept = chunk.length > room ? chunk.subarray(0, room) : chunk;
    this.chunks.push(kept);
    this.size += kept.length;
  }

  toString(): string {
    let bytes = Buffer.concat(this.chunks);
    if (this.keep === 'end') {
      if (bytes.length > this.limit) {
        this.truncated = true;
        bytes = bytes.subarray(bytes.length - this.limit);
      }
      if (!this.truncated) return bytes.toString('utf8');
      // Skip the rest of a character cut off at the start
      let start = 0;
      while (start < 3 && (bytes[start]! & 0xc0) === 0x80) start++;
      return bytes.subarray(start).toString('utf8');
    }
    if (!this.truncated) {
      return bytes.toString('utf8');
    }
    // Without end(), the decoder drops a character cut off at the limit
    // instead of turning it into U+FFFD.
    return new StringDecoder('utf8').write(bytes);
  }
}

/**
 * For a runner whose process is not all that it runs: stops the run in place
 * of killing the process, and tells when all of it has ended.
 */
export interface ProcessGuard {
  stop(): void;
  /** Waits for all of the run to end; the pid of what did not, if any. */
  ended(): Promise<number | undefined>;
}

export interface SpawnBoundedOptions {
  /** Complete environment for the child. Nothing else is inherited. */
  env: Record<string, string>;
  stdin?: string | undefined;
  timeoutMs: number;
  /** Limit for stdout and stderr combined. */
  maxOutputBytes: number;
  /** Which part of output over the limit is kept; its start by default. */
  keep?: 'start' | 'end' | undefined;
  /** Aborting it kills the process. */
  signal?: AbortSignal | undefined;
  /**
   * Extra cleanup when the process is killed, e.g. removing a container. The
   * result waits for it: until then the program may still run. Resolves to a
   * line for the result when it could not do its work.
   */
  onTimeout?: () => Promise<string | undefined>;
  /** Gets the process, with three more pipes, on fd 3 to 5. */
  guard?: (child: ChildProcessWithoutNullStreams) => ProcessGuard;
  /** With a guard: an open file the process gets too, on fd 6. */
  file?: number | undefined;
}

/**
 * Spawn a process without a shell, with an explicit environment, a hard
 * timeout and an output cap. Never rejects.
 */
export function spawnBounded(
  file: string,
  args: string[],
  options: SpawnBoundedOptions
): Promise<RunResult> {
  return new Promise(resolve => {
    const half = Math.max(1, Math.floor(options.maxOutputBytes / 2));
    const stdout = new BoundedOutput(half, options.keep);
    const stderr = new BoundedOutput(half, options.keep);
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let spawnError: string | undefined;
    let killTimer: NodeJS.Timeout | undefined;
    let cleanup: Promise<string | undefined> | undefined;

    const child = spawn(file, args, {
      shell: false,
      env: options.env,
      stdio: options.guard
        ? [
            ...(['pipe', 'pipe', 'pipe', 'pipe', 'pipe', 'pipe'] as const),
            ...(options.file === undefined ? [] : [options.file]),
          ]
        : ['pipe', 'pipe', 'pipe'],
    }) as ChildProcessWithoutNullStreams;
    const guard = options.guard?.(child);

    const finish = async (exitCode: number | null, gaveUp = false) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      options.signal?.removeEventListener('abort', abort);
      const note = await cleanup;
      // Having given up on the process, we don't know that all of it ended
      const left = (await guard?.ended()) ?? (gaveUp ? child.pid : undefined);
      let err = stderr.toString();
      if (timedOut) {
        err += `\nKilled after timeout of ${options.timeoutMs}ms`;
      }
      if (aborted) {
        err += '\nKilled: interrupted';
      }
      if (spawnError !== undefined) {
        err += spawnError;
      }
      if (note !== undefined) {
        err += `\n${note}`;
      }
      if (left !== undefined) {
        err += `\nNot ended: process ${left} may still be running`;
        Logger.error('A run did not end and may still be running', {
          command: file,
          pid: left,
        });
      }
      const out = stdout.toString();
      resolve({
        stdout: out,
        stderr: err,
        exitCode: timedOut || aborted || left !== undefined ? null : exitCode,
        truncated: stdout.truncated || stderr.truncated,
        timedOut,
      });
    };

    const kill = () => {
      if (guard) guard.stop();
      else child.kill('SIGKILL');
      cleanup ??= options.onTimeout?.().catch(() => undefined);
      killTimer ??= setTimeout(() => {
        // Where a guard could not stop it, the process is killed after all
        child.kill('SIGKILL');
        void finish(null, true);
      }, KILL_GRACE_MS);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, options.timeoutMs);
    const abort = () => {
      aborted = true;
      kill();
    };

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', error => {
      spawnError = `Failed to start ${file}: ${error.message}`;
      void finish(127);
    });
    child.on('close', code => void finish(code));
    if (options.signal?.aborted === true) abort();
    else options.signal?.addEventListener('abort', abort, { once: true });

    // The child may exit before reading its input.
    child.stdin.on('error', () => undefined);
    child.stdin.end(options.stdin ?? '');
  });
}

/**
 * Environment for the runner binary itself (docker, podman, bwrap), taken
 * from the daemon. The sandboxed program never sees it.
 */
export function hostToolEnv(): Record<string, string> {
  const keys = [
    'PATH',
    'HOME',
    'XDG_RUNTIME_DIR',
    'DOCKER_HOST',
    'DOCKER_CONTEXT',
    'DOCKER_CONFIG',
    'CONTAINER_HOST',
    'CONTAINERS_CONF',
  ];
  const env: Record<string, string> = {};
  for (const key of keys) {
    const value = process.env[key];
    if (value !== undefined) {
      env[key] = value;
    }
  }
  return env;
}

/** Result for a request that was rejected before anything ran. */
export function failure(error: unknown): RunResult {
  return {
    stdout: '',
    stderr: errorMessage(error),
    exitCode: null,
    truncated: false,
    timedOut: false,
    ...(error instanceof UnprotectablePathError ? { unprotectable: true } : {}),
  };
}
