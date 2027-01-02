import * as net from 'node:net';
import { hostToolEnv, spawnBounded } from './process';
import type { ExecutionConfig } from './types';

const PROBE_TIMEOUT_MS = 10_000;
/** After this long, what could not be limited is tried again. */
const RETRY_MS = 30_000;

/** What systemd may have been told to limit, as the kernel names it. */
const LIMITS = { memory: 'memory', cpu: 'CPU', pids: 'pids' } as const;
type Limit = keyof typeof LIMITS;

/** Tells which limits the kernel keeps for the scope that it runs in. */
const ASK = `at=$(sed -n 's/^0:://p' /proc/self/cgroup)
for name in memory cpu pids; do
  read -r max rest < "/sys/fs/cgroup$at/$name.max" && echo "$name $max"
done 2>/dev/null
exit 0`;

export interface FoundLimits {
  /** What to start a program with, to have it limited; empty without any. */
  enter: string[];
  /** What no limit holds for, and why. */
  problem?: string;
}

/**
 * Limits on memory, processor and processes, for a program that systemd puts
 * in a scope of its own. Nobody needs root for it, but the user's own systemd
 * has to run, which it may not in WSL, in a container or after it crashed. So
 * the limits are read back once, and whether it still runs is looked at before
 * each run.
 */
export class SystemdLimits {
  private found: Promise<FoundLimits> | undefined;
  private failedAt: number | undefined;

  constructor(
    private readonly config: Pick<
      ExecutionConfig,
      'memory_mb' | 'cpus' | 'pids'
    >,
    private readonly binary = 'systemd-run',
    private readonly socket = managerSocket(),
    private readonly now: () => number = Date.now
  ) {}

  async find(): Promise<FoundLimits> {
    if (!(await answers(this.socket))) {
      // Once it is back, it is looked at anew
      this.found = undefined;
      return none("your user's systemd isn't running");
    }
    const retry =
      this.failedAt !== undefined && this.now() - this.failedAt >= RETRY_MS;
    if (this.found === undefined || retry) {
      this.failedAt = undefined;
      this.found = this.probe();
      const { problem } = await this.found;
      if (problem !== undefined) this.failedAt = this.now();
    }
    return this.found;
  }

  private async probe(): Promise<FoundLimits> {
    let why = '';
    // Versions before 253 and 254 don't know these, and need neither
    for (const newer of [
      ['--expand-environment=no', '--property=OOMPolicy=continue'],
      [],
    ]) {
      const enter = this.enter(newer);
      const [file, ...args] = [...enter, 'sh', '-c', ASK];
      const result = await spawnBounded(file!, args, {
        env: managerEnv(),
        timeoutMs: PROBE_TIMEOUT_MS,
        maxOutputBytes: 4096,
      });
      if (result.exitCode === 0) return this.read(enter, result.stdout);
      why = result.stderr.trim().split('\n')[0] ?? '';
    }
    return none(`systemd-run failed: ${why}`);
  }

  private read(enter: string[], said: string): FoundLimits {
    const kept = new Map(
      said.split('\n').map(line => line.split(' ') as [string, string])
    );
    const missing = (Object.keys(LIMITS) as Limit[]).filter(
      name => !/^\d+$/.test(kept.get(name) ?? '')
    );
    if (missing.length === 0) return { enter };
    const why = "systemd can't set that here";
    return missing.length === Object.keys(LIMITS).length
      ? none(why)
      : { enter, problem: problem(missing, why) };
  }

  private enter(newer: string[]): string[] {
    const { memory_mb, cpus, pids } = this.config;
    return [
      this.binary,
      ...(process.getuid?.() === 0 ? [] : ['--user']),
      ...['--scope', '--quiet', '--collect', '--no-ask-password'],
      // Else the log of this computer gets the whole command
      '--description=AI.Office sandbox',
      `--property=MemoryMax=${memory_mb}M`,
      '--property=MemorySwapMax=0',
      `--property=CPUQuota=${Math.max(1, Math.round(cpus * 100))}%`,
      `--property=TasksMax=${pids}`,
      ...newer,
      '--',
    ];
  }
}

function none(why: string): FoundLimits {
  return { enter: [], problem: problem(Object.keys(LIMITS) as Limit[], why) };
}

function problem(missing: Limit[], why: string): string {
  const names = missing.map(name => LIMITS[name]);
  const last = names.pop();
  const list = names.length === 0 ? last : `${names.join(', ')} or ${last}`;
  return `bwrap has no ${list} limits here (${why}); prefer docker or podman`;
}

/** Where the user's own programs are, also if the office wasn't told. */
function runtimeDir(): string {
  return process.env['XDG_RUNTIME_DIR'] ?? `/run/user/${process.getuid?.()}`;
}

function managerSocket(): string {
  return process.getuid?.() === 0
    ? '/run/systemd/private'
    : `${runtimeDir()}/systemd/private`;
}

/** What systemd-run needs to find the user's systemd; bwrap doesn't mind. */
export function managerEnv(): Record<string, string> {
  return { XDG_RUNTIME_DIR: runtimeDir(), ...hostToolEnv() };
}

/** Whether something listens there; the file stays when it ended. */
function answers(socket: string): Promise<boolean> {
  return new Promise(resolve => {
    const line = net.connect(socket);
    line.once('connect', () => {
      line.destroy();
      resolve(true);
    });
    line.once('error', () => resolve(false));
  });
}
