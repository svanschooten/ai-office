import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import * as fs from 'node:fs';
import type { Duplex } from 'node:stream';
import type { ProcessGuard } from './process';

/**
 * bwrap reports the process inside on fd 3, and holds it on fd 4 until it
 * reads something there.
 */
export const GUARD_ARGS = ['--info-fd', '3', '--block-fd', '4'];

/**
 * Put before the command: it says on fd 5 that it is there, and goes on once
 * it is told to. By then the sandbox dies with bwrap, and bwrap with the
 * office. If either went before that, nobody answers, and nothing runs.
 */
export const WHEN_TOLD = [
  // By its path: the PATH inside may be one of the user's own
  '/bin/sh',
  '-c',
  'echo >&5 && read -r go <&5 && exec "$@" 5>&-',
  'sh',
];

/**
 * Names the office and the run in bwrap's own arguments, where the process
 * inside has them too from its very start. To bwrap it means nothing: it
 * takes away a variable that isn't there.
 */
export function markOf(officeId: string | undefined, run: string): string[] {
  return ['--unsetenv', `${officeMark(officeId ?? 'none')}${run}`];
}

const officeMark = (officeId: string) => `AI_OFFICE_RUN_${officeId}_`;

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
  bwrap: ChildProcessWithoutNullStreams,
  mark?: string[]
): ProcessGuard {
  let inside: Known | undefined;
  // One killed before it could report the process inside leaves that waiting
  // for ever for its go-ahead
  const endUnreported = markedEnder(name => name === mark?.[1]);
  let stopped = false;

  const exited = () => bwrap.exitCode !== null || bwrap.signalCode !== null;
  /** The pid of the process inside, while there is one that runs. */
  const running = () =>
    inside !== undefined && runs(inside) ? inside.pid : undefined;
  const end = () => {
    const pid = running();
    if (pid !== undefined) kill(pid);
  };

  const info = bwrap.stdio?.[3] as Duplex | undefined;
  const hold = bwrap.stdio?.[4] as Duplex | undefined;
  info?.on('error', () => undefined);
  hold?.on('error', () => undefined);
  const command = (bwrap.stdio as unknown[] | undefined)?.[5] as
    Duplex | undefined;
  command?.on('error', () => undefined);
  command?.once('data', () => {
    if (!stopped) command.write('go\n');
  });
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
        const left =
          running() ??
          (!exited()
            ? bwrap.pid
            : inside === undefined
              ? endUnreported().left[0]
              : undefined);
        if (left === undefined || Date.now() >= until) return left;
        await new Promise(resolve => setTimeout(resolve, GONE_POLL_MS));
      }
    },
  };
}

/** A process; its start time tells it from a later one with its pid. */
interface Known {
  pid: number;
  started: string;
}

/**
 * Ends the processes with a mark that is wanted. Gives those that have not
 * ended yet. It remembers them: one that is ending has no arguments any more.
 */
function markedEnder(wanted: (name: string) => boolean) {
  const found = new Map<number, Known>();
  return () => {
    for (const known of marked(wanted)) found.set(known.pid, known);
    const left = [...found.values()].filter(runs).map(({ pid }) => pid);
    left.forEach(kill);
    return { found: found.size, left };
  };
}

/** Ends all sandboxes of an office; only while it runs none that it knows. */
export async function endLeftovers(
  officeId: string
): Promise<{ ended: number; left: number[] }> {
  const end = markedEnder(name => name.startsWith(officeMark(officeId)));
  const until = Date.now() + GONE_TIMEOUT_MS;
  for (;;) {
    const { found, left } = end();
    if (left.length === 0 || Date.now() >= until) {
      return { ended: found - left.length, left };
    }
    await new Promise(resolve => setTimeout(resolve, GONE_POLL_MS));
  }
}

/** The processes that have such a mark in their arguments. */
function marked(wanted: (name: string) => boolean): Known[] {
  return fs
    .readdirSync('/proc')
    .filter(name => /^\d+$/.test(name))
    .map(Number)
    .filter(pid =>
      argumentsOf(pid).some(
        (arg, i, args) => args[i - 1] === '--unsetenv' && wanted(arg)
      )
    )
    .flatMap(pid => {
      const stat = statOf(pid);
      return stat === undefined ? [] : [{ pid, started: stat.started }];
    });
}

function runs({ pid, started }: Known): boolean {
  const now = statOf(pid);
  return now?.started === started && !'ZX'.includes(now.state);
}

function argumentsOf(pid: number): string[] {
  try {
    return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
  } catch {
    return [];
  }
}

function kill(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // It has just ended by itself, or is somebody else's
  }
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
