import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import * as fs from 'node:fs';
import type { Duplex } from 'node:stream';
import type { ProcessGuard } from './process';

/**
 * bwrap reports the process inside on fd 3, and holds it on fd 4 until it
 * reads something there.
 */
export const GUARD_ARGS = ['--info-fd', '3', '--block-fd', '4'];

/** How long to wait for a killed sandbox to be gone. */
const GONE_TIMEOUT_MS = 5000;
const GONE_POLL_MS = 10;

/**
 * Ends a bwrap run, and tells when it has ended. Neither can go by bwrap
 * itself: the process inside ties its life to bwrap's only once the sandbox is
 * set up, and takes a while to die after it. That process is pid 1 of the
 * sandbox, so all in there goes with it, and it is only reported dead once
 * they have. The command is held back until that process is known here.
 */
export function guardSandbox(
  bwrap: ChildProcessWithoutNullStreams
): ProcessGuard {
  /** The process inside; its start time tells it from a later one. */
  let inside: { pid: number; started: string } | undefined;
  let stopped = false;

  const exited = () => bwrap.exitCode !== null || bwrap.signalCode !== null;
  /** The pid of the process inside, while there is one that runs. */
  const running = () => {
    if (inside === undefined) return undefined;
    const now = statOf(inside.pid);
    return now?.started === inside.started && !'ZX'.includes(now.state)
      ? inside.pid
      : undefined;
  };
  const end = () => {
    const pid = running();
    if (pid === undefined) return;
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // It has just ended by itself
    }
  };

  const info = bwrap.stdio?.[3] as Duplex | undefined;
  const hold = bwrap.stdio?.[4] as Duplex | undefined;
  info?.on('error', () => undefined);
  hold?.on('error', () => undefined);
  let text = '';
  info?.on('data', (chunk: Buffer) => {
    if (inside !== undefined) return;
    text += chunk.toString();
    const report = parse(text);
    if (report === undefined) return;
    const pid = report['child-pid'];
    const stat = statOf(pid);
    // Ours if bwrap, not yet waited for, is its parent; should bwrap be gone
    // already, if it is in the pid namespace that bwrap made
    if (
      stat === undefined ||
      !(
        (!exited() && stat.parent === bwrap.pid) ||
        pidNamespace(pid) === `pid:[${report['pid-namespace']}]`
      )
    ) {
      return;
    }
    inside = { pid, started: stat.started };
    if (stopped) end();
    else hold?.write('\n');
  });
  // However bwrap ended, what is left of the sandbox goes
  bwrap.on('exit', end);

  return {
    stop() {
      stopped = true;
      // Unknown still: it is ended as soon as bwrap reports it
      end();
    },
    async ended() {
      const until = Date.now() + GONE_TIMEOUT_MS;
      for (;;) {
        end();
        const left = running() ?? (exited() ? undefined : bwrap.pid);
        if (left === undefined || Date.now() >= until) return left;
        await new Promise(resolve => setTimeout(resolve, GONE_POLL_MS));
      }
    },
  };
}

/** What bwrap wrote about the sandbox, once it is all there. */
function parse(
  text: string
): { 'child-pid': number; 'pid-namespace'?: number } | undefined {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Parent, state and start time of a process, if there is one. */
function statOf(pid: number) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    // The name before the state may hold spaces and brackets
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return {
      state: fields[0]!,
      parent: Number(fields[1]),
      started: fields[19]!,
    };
  } catch {
    return undefined;
  }
}

function pidNamespace(pid: number): string | undefined {
  try {
    return fs.readlinkSync(`/proc/${pid}/ns/pid`);
  } catch {
    return undefined;
  }
}
