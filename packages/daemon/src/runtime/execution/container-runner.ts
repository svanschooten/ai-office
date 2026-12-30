import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import {
  InternetOnlyError,
  QUAD9,
  hostTool,
  internetOnlyRules,
  ownContainer,
  ownNameServer,
  problemOf,
} from './internet-only';
import { failure, hostToolEnv, spawnBounded } from './process';
import { Logger } from '@svanschooten/ai-office-core/logger';
import {
  envFor,
  findProtectedPaths,
  type ProtectedPath,
} from './protected-paths';
import type { SandboxRoom } from './sandbox-room';
import { withProtectedPaths } from './sandbox-turns';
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

/** Pulling an image can take a while; it doesn't count against run timeouts. */
const PULL_TIMEOUT_MS = 15 * 60_000;

/**
 * After a timeout the container is removed this many times, a second apart,
 * so a create or start that was still in flight can't leave it running.
 */
const CLEANUP_ATTEMPTS = 3;
const CLEANUP_INTERVAL_MS = 1000;

/**
 * An image with nothing in it, for the container that sets a network's rules
 * with this computer's own programs. Made here, not downloaded.
 */
const EMPTY_IMAGE = 'ai-office-empty:1';
const EMPTY_TAR = '\0'.repeat(1024);

/** How much longer than the run its network is there at most. */
const NETWORK_MARGIN_MS = 60_000;

export interface ContainerRunnerOptions {
  /** Path or name of the docker / podman binary. */
  binary?: string;
  /** Host uid, used to run as the project owner. Defaults to the daemon's. */
  uid?: number;
  gid?: number;
  /**
   * The engine runs rootless (rootless Docker). Container root is then the
   * host user, so the container runs as root to own the workspace.
   */
  rootless?: boolean;
  /** Where this computer's name server is named, for tests. */
  resolvConf?: string | undefined;
  /** Marks this office's containers, so that it finds what it left behind. */
  officeId?: string | undefined;
  /** The room on this PC, shared by all that the office runs. */
  room?: SandboxRoom | undefined;
}

/**
 * Runs each request in a fresh Docker or Podman container:
 * - only the project folder is mounted, read-write at /workspace, with the
 *   git and office folders read-only and secrets and worker databases hidden
 * - non-root user, all capabilities dropped, no privilege escalation
 * - read-only root filesystem with a small tmpfs at /tmp
 * - no network, unless the internet or the user's own network is configured
 * - memory (without swap), CPU and pids limits
 */
/** Wait for `work`, but no longer once `signal` aborts; the work goes on. */
async function unlessAborted(
  work: Promise<void>,
  signal: AbortSignal | undefined
): Promise<void> {
  if (signal === undefined) return work;
  let stop = () => {};
  const aborted = new Promise<void>(resolve => (stop = resolve));
  signal.addEventListener('abort', stop, { once: true });
  try {
    await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

export class ContainerRunner implements ExecutionRunner {
  private readonly binary: string;
  private readonly uid: number | undefined;
  private readonly gid: number | undefined;
  private readonly rootless: boolean;
  private readonly room: SandboxRoom | undefined;
  private readonly resolvConf: string | undefined;
  /** The label on every container. */
  private readonly label: string;
  /** Images that are present locally, or being pulled. */
  private readonly images = new Map<string, Promise<void>>();

  constructor(
    readonly kind: 'docker' | 'podman',
    private readonly config: ExecutionConfig,
    options: ContainerRunnerOptions = {}
  ) {
    this.binary = options.binary ?? kind;
    this.uid = options.uid ?? process.getuid?.();
    this.gid = options.gid ?? process.getgid?.();
    this.rootless = options.rootless ?? false;
    this.room = options.room;
    this.resolvConf = options.resolvConf;
    this.label = `ai-office.execution=${options.officeId ?? '1'}`;
  }

  /** Arguments for `<binary> run`, exposed for tests. */
  async buildArgs(
    request: RunRequest,
    name: string,
    found?: ProtectedPath[],
    /** With `egress`: the container whose network it joins. */
    holder?: string
  ): Promise<string[]> {
    const workspace = resolveWorkspace(request.workspace);
    const network = request.network ?? this.config.network;
    const protectedPaths =
      found ??
      (await findProtectedPaths(
        workspace,
        request.forbiddenPaths,
        request.signal
      ));
    const env = sandboxEnv(
      envFor(protectedPaths),
      this.config.env,
      request.env
    );

    if (network === 'egress' && holder === undefined) {
      throw new Error('The internet needs a network of its own');
    }

    const args = [
      'run',
      '--rm',
      '--interactive',
      '--name',
      name,
      '--label',
      this.label,
      // The image is pulled beforehand by ensureImage, outside the timeout.
      '--pull',
      'never',
      '--network',
      network === 'own_network'
        ? 'bridge'
        : network === 'egress'
          ? `container:${holder}`
          : 'none',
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
      this.user(),
    ];
    if (this.kind === 'podman' && !this.runsAsRootOnHost()) {
      // Rootless podman: map the host user into the container, so files
      // written to /workspace stay owned by the project owner.
      args.push('--userns', 'keep-id');
    }
    args.push(
      '--mount',
      `type=bind,source=${workspace},target=${SANDBOX_WORKSPACE}`
    );
    for (const entry of protectedPaths) {
      const target = `${SANDBOX_WORKSPACE}/${entry.rel}`;
      if (entry.mode === 'locked') {
        args.push(
          '--mount',
          `type=bind,source=${workspace}/${entry.rel},target=${target}`
        );
      } else if (entry.mode === 'readonly') {
        args.push(
          '--mount',
          `type=bind,source=${workspace}/${entry.rel},target=${target},readonly`
        );
      } else if (entry.isDirectory) {
        args.push(
          '--mount',
          `type=tmpfs,target=${target},tmpfs-size=4k,tmpfs-mode=0500`
        );
      } else {
        args.push(
          '--mount',
          `type=bind,source=/dev/null,target=${target},readonly`
        );
      }
    }
    args.push('--workdir', sandboxCwd(request.cwd));
    for (const [key, value] of Object.entries(env)) {
      args.push('--env', `${key}=${value}`);
    }
    args.push(
      '--entrypoint',
      request.cmd,
      this.image(request),
      ...(request.args ?? [])
    );
    return args;
  }

  async run(request: RunRequest): Promise<RunResult> {
    const name = `ai-office-exec-${randomUUID()}`;
    let result: RunResult;
    try {
      result = await withProtectedPaths(
        resolveWorkspace(request.workspace),
        request.forbiddenPaths,
        request.signal,
        async paths => {
          const safe = (request.network ?? this.config.network) === 'egress';
          const holder = safe ? `${name}-net` : undefined;
          const args = await this.buildArgs(request, name, paths, holder);
          // Cancelled while the files were looked through: don't pull for it
          request.signal?.throwIfAborted();
          await unlessAborted(
            this.ensureImage(this.image(request)),
            request.signal
          );
          request.signal?.throwIfAborted();
          try {
            if (holder !== undefined) {
              await this.openInternetOnly(holder, request.timeoutMs);
              request.signal?.throwIfAborted();
            }
            return await spawnBounded(this.binary, args, {
              env: hostToolEnv(),
              stdin: request.stdin,
              timeoutMs: request.timeoutMs,
              signal: request.signal,
              keep: request.keep,
              maxOutputBytes: this.config.max_output_bytes,
              onTimeout: () => this.remove(name),
            });
          } finally {
            if (holder !== undefined) await this.closeNetwork(holder);
          }
        },
        this.room
      );
    } catch (error) {
      return failure(error);
    }

    if (!result.timedOut && result.exitCode === EXIT_KILLED) {
      result.stderr += `\nKilled (exit ${EXIT_KILLED}); the memory limit of ${this.config.memory_mb} MB may have been exceeded`;
    }
    return result;
  }

  /** Looks at what it needs; starting a container for it can take long. */
  internetOnlyProblem(): Promise<string | undefined> {
    return problemOf(async () => {
      this.rulePrograms();
      this.nameServer();
    });
  }

  /** This computer's name server, or undefined for Quad9. */
  private nameServer(): string | undefined {
    return this.config.quad9
      ? undefined
      : ownNameServer(false, this.resolvConf);
  }

  /** The programs of this computer that set the rules, and keep them. */
  private rulePrograms(): { nft: string; sleep: string } {
    if (this.kind === 'podman' || this.rootless) {
      const engine = this.kind === 'podman' ? 'Podman' : 'rootless Docker';
      throw new InternetOnlyError(`it isn't tried with ${engine} yet`);
    }
    // Only /usr is mounted: programs elsewhere aren't in there
    const dirs = ['/usr/sbin', '/usr/bin'];
    return { nft: hostTool('nft', dirs), sleep: hostTool('sleep', dirs) };
  }

  /**
   * The image, and mounts, that give a container the programs for the rules.
   * Those of this computer, in an empty image; an office in a container can't
   * mount its own, so there it is the office's image, which has them.
   */
  private async ruleImage(
    must: (args: string[], stdin?: string) => Promise<string>
  ): Promise<{ image: string; mounts: string[] }> {
    const self = ownContainer();
    if (self !== undefined) {
      const image = await must(['inspect', '--format', '{{.Image}}', self]);
      return { image: image.trim(), mounts: [] };
    }
    const empty = await this.engine(['image', 'inspect', EMPTY_IMAGE]);
    if (empty.exitCode !== 0)
      await must(['import', '-', EMPTY_IMAGE], EMPTY_TAR);
    const libraries = ['/lib', '/lib64'].filter(dir => fs.existsSync(dir));
    return {
      image: EMPTY_IMAGE,
      mounts: ['/usr', ...libraries].flatMap(dir => [
        '--mount',
        `type=bind,source=${fs.realpathSync(dir)},target=${dir},readonly`,
      ]),
    };
  }

  /**
   * Start the container whose network a sandbox joins, and set the rules in
   * it. It has programs of this computer or the office, read-only, and nothing
   * of a project.
   * A sandbox has no rights over the network, nor sees this container.
   */
  private async openInternetOnly(
    holder: string,
    timeoutMs: number
  ): Promise<void> {
    const { nft, sleep } = this.rulePrograms();
    const nameServer = this.nameServer();
    const must = async (args: string[], stdin?: string) => {
      const done = await this.engine(args, stdin);
      if (done.exitCode === 0) return done.stdout;
      const why = done.stderr.trim().split('\n').pop() ?? '';
      throw new InternetOnlyError(`${this.kind} said: ${why}`);
    };
    const { image, mounts } = await this.ruleImage(must);
    const seconds = Math.ceil((timeoutMs + NETWORK_MARGIN_MS) / 1000);
    await must([
      ...['run', '--detach', '--rm', '--name', holder, '--label', this.label],
      ...['--pull', 'never', '--network', 'bridge', '--read-only'],
      ...['--cap-drop', 'ALL', '--cap-add', 'NET_ADMIN'],
      ...['--security-opt', 'no-new-privileges'],
      ...['--memory', '64m', '--pids-limit', '16'],
      ...['--dns', nameServer ?? QUAD9, '--dns-search', '.'],
      ...['--user', '0:0', '--no-healthcheck', ...mounts],
      ...['--entrypoint', sleep, image, String(seconds)],
    ]);
    await must(['exec', holder, nft, internetOnlyRules(nameServer)]);
  }

  private async closeNetwork(holder: string): Promise<void> {
    const gone = await this.engine(['rm', '--force', '--volumes', holder]);
    if (gone.exitCode !== 0 && !/no such container/i.test(gone.stderr)) {
      Logger.warn('Could not remove the container of a network', {
        container: holder,
        error: gone.stderr.trim(),
      });
    }
  }

  /**
   * Remove the containers this office left behind: one that was running when
   * the daemon crashed goes on, with the project writable and no time limit.
   */
  async removeLeftovers(): Promise<void> {
    const found = await this.engine([
      'ps',
      '--all',
      '--quiet',
      '--filter',
      `label=${this.label}`,
    ]);
    const ids = found.stdout.split('\n').filter(id => id !== '');
    const removed =
      ids.length === 0 ? found : await this.engine(['rm', '--force', ...ids]);
    if (removed.exitCode !== 0) {
      Logger.warn('Could not remove containers left by an earlier run', {
        error: removed.stderr.trim(),
      });
    } else if (ids.length > 0) {
      Logger.warn('Removed containers left by an earlier run', {
        containers: ids.length,
      });
    }
  }

  private engine(args: string[], stdin?: string): Promise<RunResult> {
    return spawnBounded(this.binary, args, {
      env: hostToolEnv(),
      stdin,
      timeoutMs: 30_000,
      maxOutputBytes: 64 * 1024,
    });
  }

  /**
   * Make sure an image is present locally, pulling it if needed. Pulls are
   * shared between concurrent runs; a failed pull is retried on next use.
   */
  ensureImage(image: string): Promise<void> {
    let ready = this.images.get(image);
    if (ready === undefined) {
      ready = this.pull(image);
      this.images.set(image, ready);
      ready.catch(() => this.images.delete(image));
    }
    return ready;
  }

  private async pull(image: string): Promise<void> {
    const inspect = await spawnBounded(
      this.binary,
      ['image', 'inspect', '--format', '{{.Id}}', image],
      { env: hostToolEnv(), timeoutMs: 30_000, maxOutputBytes: 4096 }
    );
    if (inspect.exitCode === 0) {
      return;
    }
    const pull = await spawnBounded(this.binary, ['pull', image], {
      env: hostToolEnv(),
      timeoutMs: PULL_TIMEOUT_MS,
      maxOutputBytes: 64 * 1024,
    });
    if (pull.exitCode !== 0) {
      const detail = pull.stderr.trim().split('\n').pop() ?? '';
      throw new Error(`Could not pull image ${image}: ${detail}`);
    }
  }

  private image(request: RunRequest): string {
    const image = request.image ?? this.config.image;
    // The engine would take it for an option, such as a folder to mount
    if (image.startsWith('-')) throw new Error(`Not an image: ${image}`);
    return image;
  }

  private runsAsRootOnHost(): boolean {
    return this.uid === undefined || this.uid === 0;
  }

  private user(): string {
    if (this.rootless) {
      // Container root is the unprivileged host user here; all capabilities
      // are still dropped.
      return '0:0';
    }
    if (this.runsAsRootOnHost()) {
      return NOBODY;
    }
    return `${this.uid}:${this.gid ?? this.uid}`;
  }

  /**
   * Force-remove the container, whether it is running or only created.
   * Repeated, because a create or start request sent just before the
   * client was killed can still complete after the first attempt, so the
   * last one tells whether it is gone.
   */
  private async remove(name: string): Promise<string | undefined> {
    let removed = false;
    for (let attempt = 0; attempt < CLEANUP_ATTEMPTS; attempt++) {
      if (attempt > 0) {
        await new Promise(resolve => setTimeout(resolve, CLEANUP_INTERVAL_MS));
      }
      const result = await spawnBounded(this.binary, ['rm', '--force', name], {
        env: hostToolEnv(),
        timeoutMs: 10_000,
        maxOutputBytes: 4096,
      });
      removed =
        result.exitCode === 0 || /no such container/i.test(result.stderr);
    }
    return removed
      ? undefined
      : `Could not remove container ${name}, which may still be running: remove it by hand`;
  }
}
