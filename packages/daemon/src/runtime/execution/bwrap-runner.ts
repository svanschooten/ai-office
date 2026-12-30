import * as fs from 'node:fs';
import { GUARD_ARGS, guardSandbox } from './bwrap-sandbox';
import { failure, hostToolEnv, spawnBounded } from './process';
import { findProtectedPaths, type ProtectedPath } from './protected-paths';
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

/** Extra /etc entries for name resolution when egress is allowed. */
const ETC_NETWORK_ENTRIES = [
  '/etc/resolv.conf',
  '/etc/hosts',
  '/etc/nsswitch.conf',
];

/**
 * Linux-only runner for hosts without a container engine. Uses bubblewrap
 * namespaces: only system folders (read-only) and the project folder are
 * visible (its git and office folders read-only, secrets and worker databases
 * hidden), the environment is cleared and the network is unshared.
 *
 * Weaker than the container runner: no memory, CPU or pids limits, and
 * only programs installed on the host under /usr are available.
 */
export class BwrapRunner implements ExecutionRunner {
  readonly kind = 'bwrap' as const;
  private readonly binary: string;
  private readonly room: SandboxRoom | undefined;

  constructor(
    private readonly config: ExecutionConfig,
    options: { binary?: string; room?: SandboxRoom | undefined } = {}
  ) {
    this.binary = options.binary ?? 'bwrap';
    this.room = options.room;
  }

  /** Arguments for bwrap, exposed for tests. */
  async buildArgs(
    request: RunRequest,
    found?: ProtectedPath[]
  ): Promise<string[]> {
    const workspace = resolveWorkspace(request.workspace);
    const network = request.network ?? this.config.network;
    const env = sandboxEnv(this.config.env, request.env);

    const args = [
      '--die-with-parent',
      '--new-session',
      '--unshare-all',
      // In a user namespace of its own, code could take the mounts below
      // apart and move what they protect
      '--unshare-user',
      '--disable-userns',
      ...(network === 'egress' ? ['--share-net'] : []),
      '--clearenv',
    ];
    for (const [key, value] of Object.entries(env)) {
      args.push('--setenv', key, value);
    }
    for (const dir of SYSTEM_DIRS) {
      args.push(...this.systemMount(dir));
    }
    const etc =
      network === 'egress'
        ? [...ETC_ENTRIES, ...ETC_NETWORK_ENTRIES]
        : ETC_ENTRIES;
    for (const entry of etc) {
      args.push('--ro-bind-try', entry, entry);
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
    const protectedPaths =
      found ??
      (await findProtectedPaths(
        workspace,
        request.forbiddenPaths,
        request.signal
      ));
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
      request.cmd,
      ...(request.args ?? [])
    );
    return args;
  }

  async run(request: RunRequest): Promise<RunResult> {
    try {
      return await withProtectedPaths(
        resolveWorkspace(request.workspace),
        request.forbiddenPaths,
        request.signal,
        async paths => {
          const args = await this.buildArgs(request, paths);
          // It may have been cancelled while the files were looked through
          request.signal?.throwIfAborted();
          return spawnBounded(this.binary, [...GUARD_ARGS, ...args], {
            guard: guardSandbox,
            env: hostToolEnv(),
            stdin: request.stdin,
            timeoutMs: request.timeoutMs,
            signal: request.signal,
            keep: request.keep,
            maxOutputBytes: this.config.max_output_bytes,
          });
        },
        this.room
      );
    } catch (error) {
      return failure(error);
    }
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
