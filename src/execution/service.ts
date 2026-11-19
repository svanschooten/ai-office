import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BwrapRunner } from './bwrap-runner';
import { ContainerRunner } from './container-runner';
import { hostToolEnv, spawnBounded } from './process';
import type { ExecutionConfig, ExecutionRunner, RunnerKind } from './types';

const PROBE_TIMEOUT_MS = 10_000;

export interface ExecutionStatus {
  /** The configured runner setting. */
  configured: ExecutionConfig['runner'];
  /** The runner in use, if any. */
  runner?: RunnerKind;
  available: boolean;
  version?: string;
  /** Why execution is unavailable, or a caveat about the runner in use. */
  reason?: string;
}

export interface ExecutionDetection {
  status: ExecutionStatus;
  runner: ExecutionRunner | null;
}

/** Binary overrides, mainly for tests. */
export type RunnerBinaries = Partial<Record<RunnerKind, string>>;

/**
 * Detects and holds the execution runner. Detection runs once, on first use.
 * If no runner works, execution tools stay disabled: there is no fallback to
 * running on the host.
 */
export class ExecutionService {
  private detection: Promise<ExecutionDetection> | undefined;

  constructor(
    readonly config: ExecutionConfig,
    private readonly binaries: RunnerBinaries = {}
  ) {}

  detect(): Promise<ExecutionDetection> {
    this.detection ??= detectRunner(this.config, this.binaries);
    return this.detection;
  }

  async status(): Promise<ExecutionStatus> {
    return (await this.detect()).status;
  }

  async runner(): Promise<ExecutionRunner | null> {
    return (await this.detect()).runner;
  }
}

export async function detectRunner(
  config: ExecutionConfig,
  binaries: RunnerBinaries = {}
): Promise<ExecutionDetection> {
  const configured = config.runner;
  if (configured === 'disabled') {
    return unavailable(configured, 'execution.runner is set to "disabled"');
  }

  // `auto` only picks container engines; bwrap has weaker limits and must be
  // chosen explicitly.
  const candidates: RunnerKind[] =
    configured === 'auto' ? ['docker', 'podman'] : [configured];
  const failures: string[] = [];

  for (const kind of candidates) {
    const binary = binaries[kind] ?? kind;
    const probe = await probeRunner(kind, binary, config);
    if (probe.ok) {
      const runner =
        kind === 'bwrap'
          ? new BwrapRunner(config, { binary })
          : new ContainerRunner(kind, config, { binary });
      const status: ExecutionStatus = {
        configured,
        runner: kind,
        available: true,
        version: probe.detail,
      };
      if (kind === 'bwrap') {
        status.reason =
          'bwrap has no memory, CPU or pids limits; prefer docker or podman';
      }
      return { runner, status };
    }
    failures.push(`${kind}: ${probe.detail}`);
  }

  return unavailable(
    configured,
    `No execution runner available (${failures.join('; ')}). Execution tools are disabled. Install Docker or Podman, or set execution.runner.`
  );
}

function unavailable(
  configured: ExecutionConfig['runner'],
  reason: string
): ExecutionDetection {
  return { runner: null, status: { configured, available: false, reason } };
}

async function probeRunner(
  kind: RunnerKind,
  binary: string,
  config: ExecutionConfig
): Promise<{ ok: boolean; detail: string }> {
  if (kind === 'bwrap') {
    return probeBwrap(binary, config);
  }
  const format =
    kind === 'docker' ? '{{.ServerVersion}}' : '{{.Version.Version}}';
  const result = await spawnBounded(binary, ['info', '--format', format], {
    env: hostToolEnv(),
    timeoutMs: PROBE_TIMEOUT_MS,
    maxOutputBytes: 64 * 1024,
  });
  if (result.exitCode !== 0) {
    return { ok: false, detail: firstLine(result.stderr) || 'not available' };
  }
  return { ok: true, detail: result.stdout.trim() };
}

async function probeBwrap(
  binary: string,
  config: ExecutionConfig
): Promise<{ ok: boolean; detail: string }> {
  if (process.platform !== 'linux') {
    return { ok: false, detail: 'only supported on Linux' };
  }
  const version = await spawnBounded(binary, ['--version'], {
    env: hostToolEnv(),
    timeoutMs: PROBE_TIMEOUT_MS,
    maxOutputBytes: 4096,
  });
  if (version.exitCode !== 0) {
    return { ok: false, detail: firstLine(version.stderr) || 'not available' };
  }

  // Check that namespaces actually work here (they can be disabled).
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-probe-'));
  try {
    const result = await new BwrapRunner(config, { binary }).run({
      cmd: 'true',
      workspace,
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    if (result.exitCode !== 0) {
      return {
        ok: false,
        detail: firstLine(result.stderr) || 'sandbox failed to start',
      };
    }
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
  return { ok: true, detail: version.stdout.trim() };
}

function firstLine(text: string): string {
  return text.trim().split('\n')[0] ?? '';
}
