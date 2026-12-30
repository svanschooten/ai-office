import * as fs from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import { ExecutionConfigSchema } from '@svanschooten/ai-office-core/config/schemas';

export type ExecutionConfig = z.infer<typeof ExecutionConfigSchema>;

/** `egress` is the internet only; `own_network` the user's own too (ADR-038). */
export type ExecutionNetwork = ExecutionConfig['network'];

export type RunnerKind = 'docker' | 'podman' | 'bwrap';

/** Where the project folder is mounted inside the sandbox. */
export const SANDBOX_WORKSPACE = '/workspace';

/** PATH inside the sandbox. The daemon's PATH is never passed on. */
const SANDBOX_PATH =
  '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

export interface RunRequest {
  /** Program to run inside the sandbox. */
  cmd: string;
  args?: string[];
  /** Host path of the project folder. It is the only host path the sandbox sees. */
  workspace: string;
  /** Working directory relative to the workspace root. */
  cwd?: string;
  /** Extra environment variables. Nothing is inherited from the daemon. */
  env?: Record<string, string>;
  /** Written to the program's standard input. */
  stdin?: string;
  timeoutMs: number;
  /** Aborting it kills the program. */
  signal?: AbortSignal;
  /** Which part of output over the limit is kept; its start by default. */
  keep?: 'start' | 'end';
  network?: ExecutionNetwork;
  /** Container image (container runners only). */
  image?: string;
  /**
   * Extra fs-guard patterns (the position's `workspace.forbidden_paths`).
   * Matching paths, like the default ones, are hidden from the sandbox.
   */
  forbiddenPaths?: string[];
}

export interface RunResult {
  stdout: string;
  stderr: string;
  /** Exit code, or null when the process was killed. */
  exitCode: number | null;
  /** True when stdout or stderr was cut off at the output limit. */
  truncated: boolean;
  /** True when the process was killed at its timeout. */
  timedOut: boolean;
  /** How long it waited: for other runs in the project, and for its turn. */
  waitedMs?: number;
  /** Nothing ran: a file in the project can't be kept from the program. */
  unprotectable?: boolean;
}

/**
 * Runs a program in a disposable sandbox that can only see the project
 * folder. Implementations must never fall back to running on the host.
 */
export interface ExecutionRunner {
  readonly kind: RunnerKind;
  run(request: RunRequest): Promise<RunResult>;
  /** Why it can't give a program the internet only, if it can't. */
  internetOnlyProblem?(): Promise<string | undefined>;
}

/**
 * Resolve a workspace-relative working directory to its path inside the
 * sandbox. Rejects absolute paths and paths that leave the workspace.
 */
export function sandboxCwd(cwd: string | undefined): string {
  if (cwd === undefined || cwd === '' || cwd === '.') {
    return SANDBOX_WORKSPACE;
  }
  if (cwd.includes('\0') || path.posix.isAbsolute(cwd)) {
    throw new Error(`Working directory must be relative: ${cwd}`);
  }
  const normalized = path.posix.normalize(cwd);
  if (normalized === '..' || normalized.startsWith('../')) {
    throw new Error(`Working directory leaves the workspace: ${cwd}`);
  }
  return path.posix.join(SANDBOX_WORKSPACE, normalized);
}

/**
 * Resolve the project folder to a real absolute directory path, so that a
 * symlinked workspace can't point the mount somewhere unexpected.
 */
export function resolveWorkspace(workspace: string): string {
  if (!path.isAbsolute(workspace)) {
    throw new Error(`Workspace must be an absolute path: ${workspace}`);
  }
  const real = fs.realpathSync(workspace);
  if (!fs.statSync(real).isDirectory()) {
    throw new Error(`Workspace is not a directory: ${workspace}`);
  }
  assertMountablePath(real);
  return real;
}

/**
 * Docker parses `--mount` values as CSV, so commas, quotes and line breaks
 * in a path would change the mount. Such paths are refused.
 */
export function assertMountablePath(p: string): void {
  if (/[,"\r\n\0]/.test(p)) {
    throw new Error(`Path contains unsupported characters: ${p}`);
  }
}

/**
 * Something in the project that keeps it from being protected, such as a file
 * whose name can't be mounted over.
 */
export class UnprotectablePathError extends Error {}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Base environment for every sandboxed process, merged with `extra`. */
export function sandboxEnv(
  ...extra: Array<Record<string, string> | undefined>
): Record<string, string> {
  const env: Record<string, string> = {
    PATH: SANDBOX_PATH,
    HOME: '/tmp',
    LANG: 'C.UTF-8',
  };
  for (const vars of extra) {
    for (const [name, value] of Object.entries(vars ?? {})) {
      if (!ENV_NAME.test(name)) {
        throw new Error(`Invalid environment variable name: ${name}`);
      }
      env[name] = value;
    }
  }
  return env;
}
