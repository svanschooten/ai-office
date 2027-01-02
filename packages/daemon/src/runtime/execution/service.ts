import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BwrapRunner } from './bwrap-runner';
import { ContainerRunner } from './container-runner';
import { OwnNetwork } from './own-network';
import { hostToolEnv, spawnBounded } from './process';
import { SandboxRoom } from './sandbox-room';
import type { ExecutionConfig, ExecutionRunner, RunnerKind } from './types';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

const PROBE_TIMEOUT_MS = 10_000;

/** A failed detection is retried after this long, e.g. once Docker is up. */
export const DETECTION_RETRY_MS = 30_000;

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
 * Detects and holds the execution runner. A working runner is detected once
 * and kept; a failed detection is retried after DETECTION_RETRY_MS, so
 * starting Docker after the daemon enables execution for new workers. While
 * no runner works, execution tools stay disabled: there is no fallback to
 * running on the host.
 */
export class ExecutionService {
  /** The position templates the user lets reach their own network. */
  readonly ownNetwork = new OwnNetwork();
  /** The room on this PC for all that the office runs. */
  readonly room = new SandboxRoom();
  private detection: Promise<ExecutionDetection> | undefined;
  private failedAt: number | undefined;
  private officeId: string | undefined;

  constructor(
    readonly config: ExecutionConfig,
    private readonly binaries: RunnerBinaries = {},
    private readonly now: () => number = Date.now
  ) {}

  /**
   * Say which office runs the sandboxes, so that what it left running when it
   * last stopped is removed before anything runs. Only for the one daemon on a
   * home folder: another process of the same office would lose its runs.
   */
  claim(officeId: string): void {
    this.officeId = officeId;
    this.detection = undefined;
    void this.detect();
  }

  detect(): Promise<ExecutionDetection> {
    const retry =
      this.failedAt !== undefined &&
      this.now() - this.failedAt >= DETECTION_RETRY_MS;
    if (this.detection === undefined || retry) {
      this.failedAt = undefined;
      const detection = detectRunner(
        this.config,
        this.binaries,
        this.officeId,
        this.room
      ).then(async result => {
        // Before anything runs beside what was left behind
        if (
          this.officeId !== undefined &&
          (result.runner instanceof ContainerRunner ||
            result.runner instanceof BwrapRunner)
        ) {
          await result.runner.removeLeftovers();
        }
        return result;
      });
      this.detection = detection;
      void detection.then(result => {
        if (this.detection !== detection) {
          return;
        }
        if (result.runner === null) {
          this.failedAt = this.now();
        } else if (result.runner instanceof ContainerRunner) {
          // Pull the default image now, so the first run doesn't wait for it.
          result.runner
            .ensureImage(this.config.image)
            .catch(error =>
              Logger.warn(
                `Execution image ${this.config.image} is not available: ${errorMessage(error)}`
              )
            );
        }
      });
    }
    return this.detection;
  }

  async status(): Promise<ExecutionStatus> {
    const { status, runner } = await this.detect();
    if (!(runner instanceof BwrapRunner)) return status;
    // These can come and go while the office runs
    const { reason, ...rest } = status;
    const now = [await runner.limitsProblem(), reason].filter(Boolean);
    return now.length === 0 ? rest : { ...rest, reason: now.join('. ') };
  }

  async runner(): Promise<ExecutionRunner | null> {
    return (await this.detect()).runner;
  }
}

export async function detectRunner(
  config: ExecutionConfig,
  binaries: RunnerBinaries = {},
  officeId?: string,
  room?: SandboxRoom
): Promise<ExecutionDetection> {
  const configured = config.runner;
  if (configured === 'disabled') {
    return unavailable(configured, 'execution.runner is set to "disabled"');
  }

  // `auto` only picks container engines; bwrap may have no limits and must be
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
          ? new BwrapRunner(config, { binary, room, officeId })
          : new ContainerRunner(kind, config, {
              binary,
              rootless: probe.rootless === true,
              officeId,
              room,
            });
      const status: ExecutionStatus = {
        configured,
        runner: kind,
        available: true,
        version: probe.detail,
      };
      if (probe.rootless === true) {
        status.reason = 'rootless engine; containers run as the host user';
      }
      if (config.network === 'egress') {
        const problem = await runner.internetOnlyProblem();
        if (problem !== undefined) {
          status.reason = [status.reason, problem].filter(Boolean).join('. ');
        }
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

interface Probe {
  ok: boolean;
  detail: string;
  /** Rootless Docker: container root maps to the host user. */
  rootless?: boolean;
}

async function probeRunner(
  kind: RunnerKind,
  binary: string,
  config: ExecutionConfig
): Promise<Probe> {
  if (kind === 'bwrap') {
    return probeBwrap(binary, config);
  }
  // Rootless podman is handled with --userns keep-id; rootless Docker needs
  // to be detected because it has no such option.
  const format =
    kind === 'docker'
      ? '{{.ServerVersion}}|{{json .SecurityOptions}}'
      : '{{.Version.Version}}';
  const result = await spawnBounded(binary, ['info', '--format', format], {
    env: hostToolEnv(),
    timeoutMs: PROBE_TIMEOUT_MS,
    maxOutputBytes: 64 * 1024,
  });
  if (result.exitCode !== 0) {
    return { ok: false, detail: firstLine(result.stderr) || 'not available' };
  }
  const [version = '', securityOptions = ''] = result.stdout.trim().split('|');
  return {
    ok: true,
    detail: version,
    rootless: kind === 'docker' && securityOptions.includes('name=rootless'),
  };
}

async function probeBwrap(
  binary: string,
  config: ExecutionConfig
): Promise<Probe> {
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
      const detail = firstLine(result.stderr) || 'sandbox failed to start';
      return {
        ok: false,
        detail: detail.includes('disable-userns')
          ? `needs bubblewrap 0.8.0 or newer, not installed setuid (${version.stdout.trim()}: ${detail})`
          : detail,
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
