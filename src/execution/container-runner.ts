import { randomUUID } from 'node:crypto';
import { failure, hostToolEnv, spawnBounded } from './process';
import {
  ExecutionConfig,
  ExecutionRunner,
  RunRequest,
  RunResult,
  SANDBOX_WORKSPACE,
  resolveWorkspace,
  sandboxCwd,
  sandboxEnv,
} from './types';

/** Exit code of a container killed by SIGKILL, e.g. by the OOM killer. */
const EXIT_KILLED = 137;

/** Unprivileged user for when the daemon itself runs as root. */
const NOBODY = '65534:65534';

export interface ContainerRunnerOptions {
  /** Path or name of the docker / podman binary. */
  binary?: string;
  /** Host uid, used to run as the project owner. Defaults to the daemon's. */
  uid?: number;
  gid?: number;
}

/**
 * Runs each request in a fresh Docker or Podman container:
 * - only the project folder is mounted, read-write at /workspace
 * - non-root user, all capabilities dropped, no privilege escalation
 * - read-only root filesystem with a small tmpfs at /tmp
 * - no network unless egress is configured
 * - memory (without swap), CPU and pids limits
 */
export class ContainerRunner implements ExecutionRunner {
  private readonly binary: string;
  private readonly uid: number | undefined;
  private readonly gid: number | undefined;

  constructor(
    readonly kind: 'docker' | 'podman',
    private readonly config: ExecutionConfig,
    options: ContainerRunnerOptions = {}
  ) {
    this.binary = options.binary ?? kind;
    this.uid = options.uid ?? process.getuid?.();
    this.gid = options.gid ?? process.getgid?.();
  }

  /** Arguments for `<binary> run`, exposed for tests. */
  buildArgs(request: RunRequest, name: string): string[] {
    const workspace = resolveWorkspace(request.workspace);
    const network = request.network ?? this.config.network;
    const env = sandboxEnv(this.config.env, request.env);
    const runAsRoot = this.uid === undefined || this.uid === 0;

    const args = [
      'run',
      '--rm',
      '--interactive',
      '--name',
      name,
      '--label',
      'ai-office.execution=1',
      '--pull',
      'missing',
      '--network',
      network === 'egress' ? 'bridge' : 'none',
      '--read-only',
      '--tmpfs',
      '/tmp:rw,nosuid,nodev,size=64m',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      '--memory',
      `${this.config.memory_mb}m`,
      '--memory-swap',
      `${this.config.memory_mb}m`,
      '--cpus',
      String(this.config.cpus),
      '--pids-limit',
      String(this.config.pids),
      '--user',
      runAsRoot ? NOBODY : `${this.uid}:${this.gid ?? this.uid}`,
    ];
    if (this.kind === 'podman' && !runAsRoot) {
      // Rootless podman: map the host user into the container, so files
      // written to /workspace stay owned by the project owner.
      args.push('--userns', 'keep-id');
    }
    args.push(
      '--mount',
      `type=bind,source=${workspace},target=${SANDBOX_WORKSPACE}`,
      '--workdir',
      sandboxCwd(request.cwd)
    );
    for (const [key, value] of Object.entries(env)) {
      args.push('--env', `${key}=${value}`);
    }
    args.push(
      '--entrypoint',
      request.cmd,
      request.image ?? this.config.image,
      ...(request.args ?? [])
    );
    return args;
  }

  async run(request: RunRequest): Promise<RunResult> {
    const name = `ai-office-exec-${randomUUID()}`;
    let args: string[];
    try {
      args = this.buildArgs(request, name);
    } catch (error) {
      return failure(error);
    }

    const result = await spawnBounded(this.binary, args, {
      env: hostToolEnv(),
      stdin: request.stdin,
      timeoutMs: request.timeoutMs,
      maxOutputBytes: this.config.max_output_bytes,
      onTimeout: () => this.kill(name),
    });

    if (!result.timedOut && result.exitCode === EXIT_KILLED) {
      result.stderr += `\nKilled (exit ${EXIT_KILLED}); the memory limit of ${this.config.memory_mb} MB may have been exceeded`;
    }
    return result;
  }

  private async kill(name: string): Promise<void> {
    await spawnBounded(this.binary, ['kill', name], {
      env: hostToolEnv(),
      timeoutMs: 10_000,
      maxOutputBytes: 4096,
    });
  }
}
