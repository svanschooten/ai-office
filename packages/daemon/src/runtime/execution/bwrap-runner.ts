import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Logger } from '@svanschooten/ai-office-core/logger';
import {
  GUARD_ARGS,
  WHEN_TOLD,
  endLeftovers,
  guardSandbox,
  markOf,
} from './bwrap-sandbox';
import {
  InternetOnlyError,
  openInternetOnly,
  ownNameServer,
  problemOf,
  socketFilter,
  type OpenedNetwork,
} from './internet-only';
import { failure, spawnBounded } from './process';
import {
  envFor,
  findProtectedPaths,
  type ProtectedPath,
} from './protected-paths';
import type { SandboxRoom } from './sandbox-room';
import { withProtectedPaths } from './sandbox-turns';
import { SystemdLimits, managerEnv } from './systemd-limits';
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

/** What a program killed by the kernel ends with. */
const EXIT_KILLED = 137;

/** System folders made visible read-only, so programs can run. */
const SYSTEM_DIRS = ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64'];

/**
 * The few /etc entries programs need. /etc as a whole stays hidden, so files
 * such as /etc/passwd and /etc/shadow are not readable.
 */
const ETC_ENTRIES = [
  '/etc/ld.so.cache',
  '/etc/alternatives',
  '/etc/localtime',
  '/etc/ssl',
  '/etc/ca-certificates',
];

/** Extra /etc entries for name resolution, for one that shares the network. */
const ETC_NETWORK_ENTRIES = [
  '/etc/resolv.conf',
  '/etc/hosts',
  '/etc/nsswitch.conf',
];

/**
 * Linux-only runner for hosts without a container engine. Uses bubblewrap
 * namespaces: only system folders (read-only) and the project folder are
 * visible (its git and office folders read-only, secrets and worker databases
 * hidden), the environment is cleared and the network is unshared, or one
 * that reaches the internet only.
 *
 * Weaker than the container runner: memory, CPU and pids limits only where
 * systemd can set them, and only programs installed on the host under /usr
 * are available.
 */
export class BwrapRunner implements ExecutionRunner {
  readonly kind = 'bwrap' as const;
  private readonly binary: string;
  private readonly room: SandboxRoom | undefined;
  private readonly officeId: string | undefined;
  private readonly limits: SystemdLimits;

  constructor(
    private readonly config: ExecutionConfig,
    options: {
      binary?: string;
      room?: SandboxRoom | undefined;
      /** Marks the sandboxes of this office. */
      officeId?: string | undefined;
      limits?: SystemdLimits | undefined;
    } = {}
  ) {
    this.binary = options.binary ?? 'bwrap';
    this.room = options.room;
    this.officeId = options.officeId;
    this.limits = options.limits ?? new SystemdLimits(config);
  }

  /** Arguments for bwrap, exposed for tests. */
  async buildArgs(
    request: RunRequest,
    found?: ProtectedPath[],
    /** With `egress`: the files of the network it is started in. */
    netFiles?: string,
    /** Whether it gets a filter for its sockets, on fd 6. */
    filtered = false,
    /** Whether the command waits until the guard tells it to go on. */
    held = false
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
    if (network === 'egress' && netFiles === undefined) {
      throw new Error('The internet needs a network of its own');
    }

    const args = [
      '--die-with-parent',
      '--new-session',
      '--unshare-all',
      // In a user namespace of its own, code could take the mounts below
      // apart and move what they protect
      '--unshare-user',
      '--disable-userns',
      ...(network === 'none' ? [] : ['--share-net']),
      // It is started as root of a user namespace of our own: not so inside
      ...(network === 'egress'
        ? [
            ...['--uid', String(process.getuid?.() ?? 0)],
            ...['--gid', String(process.getgid?.() ?? 0)],
          ]
        : []),
      // As root, also of a user namespace, it would keep them
      ...['--cap-drop', 'ALL'],
      ...(filtered ? ['--seccomp', '6'] : []),
      '--clearenv',
    ];
    for (const [key, value] of Object.entries(env)) {
      args.push('--setenv', key, value);
    }
    for (const dir of SYSTEM_DIRS) {
      args.push(...this.systemMount(dir));
    }
    const etc =
      network === 'own_network'
        ? [...ETC_ENTRIES, ...ETC_NETWORK_ENTRIES]
        : ETC_ENTRIES;
    for (const entry of etc) {
      args.push('--ro-bind-try', entry, entry);
    }
    if (network === 'egress' && netFiles !== undefined) {
      for (const name of ['resolv.conf', 'hosts']) {
        args.push('--ro-bind', path.join(netFiles, name), `/etc/${name}`);
      }
      args.push('--ro-bind-try', '/etc/nsswitch.conf', '/etc/nsswitch.conf');
    }
    args.push(
      '--proc',
      '/proc',
      '--dev',
      '/dev',
      '--tmpfs',
      '/tmp',
      '--bind',
      workspace,
      SANDBOX_WORKSPACE
    );
    // Git and office folders stay read-only; secrets and databases are hidden.
    for (const entry of protectedPaths) {
      const target = `${SANDBOX_WORKSPACE}/${entry.rel}`;
      if (entry.mode === 'locked') {
        args.push('--bind', `${workspace}/${entry.rel}`, target);
      } else if (entry.mode === 'readonly') {
        args.push('--ro-bind', `${workspace}/${entry.rel}`, target);
      } else if (entry.isDirectory) {
        args.push('--tmpfs', target, '--remount-ro', target);
      } else {
        args.push('--ro-bind', '/dev/null', target);
      }
    }
    args.push(
      '--chdir',
      sandboxCwd(request.cwd),
      '--',
      ...(held ? WHEN_TOLD : []),
      request.cmd,
      ...(request.args ?? [])
    );
    return args;
  }

  async run(request: RunRequest): Promise<RunResult> {
    let limited = false;
    let result: RunResult;
    try {
      result = await withProtectedPaths(
        resolveWorkspace(request.workspace),
        request.forbiddenPaths,
        request.signal,
        async paths => {
          const network = request.network ?? this.config.network;
          // With your own network it may reach this computer anyway
          const filter =
            network === 'own_network' ? undefined : openSocketFilter();
          let net: OpenedNetwork | undefined;
          try {
            if (network === 'egress') net = await this.openInternetOnly();
            const args = await this.buildArgs(
              request,
              paths,
              net?.files,
              filter !== undefined,
              true
            );
            const { enter } = await this.limits.find();
            limited = enter.length > 0;
            // It may have been cancelled while the files were looked through
            request.signal?.throwIfAborted();
            const mark = markOf(this.officeId, randomUUID());
            const [file, ...rest] = [
              ...enter,
              ...(net?.enter ?? []),
              ...[this.binary, ...GUARD_ARGS, ...mark, ...args],
            ];
            return await spawnBounded(file!, rest, {
              guard: bwrap => guardSandbox(bwrap, mark),
              file: filter,
              env: managerEnv(),
              stdin: request.stdin,
              timeoutMs: request.timeoutMs,
              signal: request.signal,
              keep: request.keep,
              maxOutputBytes: this.config.max_output_bytes,
            });
          } finally {
            if (filter !== undefined) fs.closeSync(filter);
            net?.close();
          }
        },
        this.room
      );
    } catch (error) {
      return failure(error);
    }
    if (limited && !result.timedOut && result.exitCode === EXIT_KILLED) {
      result.stderr += `\nKilled (exit ${EXIT_KILLED}); the memory limit of ${this.config.memory_mb} MB may have been exceeded`;
    }
    return result;
  }

  /** What no limit holds for now, if anything, and why. */
  async limitsProblem(): Promise<string | undefined> {
    return (await this.limits.find()).problem;
  }

  /** End the sandboxes that this office left behind when it was killed. */
  async removeLeftovers(): Promise<void> {
    if (this.officeId === undefined) return;
    const { ended, left } = await endLeftovers(this.officeId);
    if (ended > 0) {
      Logger.warn('Ended sandboxes left by an earlier run', {
        processes: ended,
      });
    }
    if (left.length > 0) {
      Logger.warn('Could not end sandboxes left by an earlier run', {
        pids: left,
      });
    }
  }

  internetOnlyProblem(): Promise<string | undefined> {
    return problemOf(async () => (await this.openInternetOnly()).close());
  }

  private async openInternetOnly(): Promise<OpenedNetwork> {
    if (socketFilter() === undefined) {
      throw new InternetOnlyError(`not on a ${process.arch} processor`);
    }
    return openInternetOnly(
      this.config.quad9 ? undefined : ownNameServer(true)
    );
  }

  /** Keep merged-/usr symlinks (e.g. /bin -> usr/bin) as symlinks. */
  private systemMount(dir: string): string[] {
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(dir);
    } catch {
      return [];
    }
    if (stat.isSymbolicLink()) {
      return ['--symlink', fs.readlinkSync(dir), dir];
    }
    return ['--ro-bind', dir, dir];
  }
}

/** The filter as an open file without a name, to close after the run. */
function openSocketFilter(): number | undefined {
  const filter = socketFilter();
  if (filter === undefined) return undefined;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-filter-'));
  try {
    const file = path.join(dir, 'filter');
    fs.writeFileSync(file, filter);
    return fs.openSync(file, 'r');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
