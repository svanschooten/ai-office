import * as fs from 'node:fs';
import * as path from 'node:path';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { findProtectedPaths, type ProtectedPath } from './protected-paths';
import { turnSlot, type SandboxWaitReason, type TurnWait } from '../turn-slot';
import type { SandboxRoom } from './sandbox-room';
import type { RunResult } from './types';

/*
 * Both runners mount a locked or read-only path from its path on the host, and
 * follow a link there to anywhere. Code in another sandbox of the project
 * could put one in its place between the search and the mount. It can't do
 * that to a path it has mounted itself, so sandboxes run beside each other
 * only where they mount the same, and else wait.
 */

/** After so many searches that another run made useless, a run goes alone. */
const MAX_SEARCHES = 3;

/** With this many mounts, starting them takes seconds of the timeout. */
const MANY_MOUNTS = 100;

interface Turn {
  workspace: string;
  /** What it mounts; runs that mount the same may run beside each other. */
  mounts: string;
  alone: boolean;
  /** Set while it sleeps in the queue. */
  wake?: (() => void) | undefined;
}

const running = new Set<Turn>();
/** In the order they came. */
const waiting: Turn[] = [];
/** For each search going on, the runs that were running during it. */
const searches = new Set<Set<Turn>>();

/** The same folder, or one inside the other. */
function overlap(a: string, b: string): boolean {
  return (
    a === b ||
    a.startsWith(`${b}${path.sep}`) ||
    b.startsWith(`${a}${path.sep}`)
  );
}

function clash(a: Turn, b: Turn): boolean {
  if (!overlap(a.workspace, b.workspace)) return false;
  // A project inside another one may lack mounts the other has, and the
  // other way around: they never run beside each other
  return (
    a.alone || b.alone || a.workspace !== b.workspace || a.mounts !== b.mounts
  );
}

/** One that runs, or that came first, keeps this one from running. */
function blocked(turn: Turn): boolean {
  const place = waiting.indexOf(turn);
  const ahead = place === -1 ? waiting : waiting.slice(0, place);
  return [...running, ...ahead].some(other => clash(turn, other));
}

function wakeNext(): void {
  for (const turn of [...waiting]) {
    if (turn.wake !== undefined && !blocked(turn)) turn.wake();
  }
}

function admit(turn: Turn): void {
  const place = waiting.indexOf(turn);
  if (place !== -1) waiting.splice(place, 1);
  running.add(turn);
  for (const seen of searches) seen.add(turn);
  wakeNext();
}

function leave(turn: Turn): void {
  const place = waiting.indexOf(turn);
  if (place !== -1) waiting.splice(place, 1);
  running.delete(turn);
  wakeNext();
}

function sleep(turn: Turn, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const cancel = () => reject(signal!.reason as Error);
    turn.wake = () => {
      turn.wake = undefined;
      signal?.removeEventListener('abort', cancel);
      resolve();
    };
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

/**
 * The mounts another run of the project must have too. Not those in the office
 * folder: it is read-only in every sandbox, and databases come and go there.
 */
function mountsOf(workspace: string, paths: ProtectedPath[]): string {
  return JSON.stringify(
    paths
      .filter(p => !p.rel.toLowerCase().startsWith('.ai-office/'))
      .map(({ rel, mode }) => {
        // Which one it is: a program outside may have replaced it, and a
        // running sandbox then holds the old one. The number of a removed one
        // is used again, its time of making is not
        const now = fs.lstatSync(path.join(workspace, rel), {
          bigint: true,
          throwIfNoEntry: false,
        });
        return [rel, mode, `${now?.dev} ${now?.ino} ${now?.birthtimeNs}`];
      })
  );
}

/**
 * Give `use` the protected paths of `workspace` once no other sandbox of the
 * project can change what they stand for, and there is `room` on this PC. The
 * turn ends with `use`, so nothing of the run may outlive that.
 */
export async function withProtectedPaths(
  workspace: string,
  extraPatterns: readonly string[] | undefined,
  signal: AbortSignal | undefined,
  use: (paths: ProtectedPath[]) => Promise<RunResult>,
  room?: SandboxRoom
): Promise<RunResult> {
  const turn: Turn = { workspace, mounts: '', alone: false };
  const place = room?.place();
  let waitedSince: number | undefined;
  let waitsFor: SandboxWaitReason | undefined;
  /** The office's turn lets others work while this waits. */
  let away: TurnWait | undefined;
  let result: RunResult;
  let waitedMs = 0;

  const search = async () => {
    const paths = await findProtectedPaths(workspace, extraPatterns, signal);
    turn.mounts = mountsOf(workspace, paths);
    return paths;
  };
  const standStill = (reason: SandboxWaitReason) => {
    waitedSince ??= Date.now();
    if (waitsFor === reason) return;
    waitsFor = reason;
    if (away === undefined) {
      away = turnSlot.getStore()?.waitForSandbox(reason);
    } else {
      away.on(reason);
    }
    Logger.info(
      reason === 'room'
        ? 'Sandbox: waiting for room on this PC'
        : 'Sandbox: waiting for other runs in the project',
      { workspace }
    );
  };
  const queue = async () => {
    if (!waiting.includes(turn)) waiting.push(turn);
    // What it mounts may have changed, so others may go now
    wakeNext();
    if (!blocked(turn)) return;
    standStill('sandbox');
    await sleep(turn, signal);
  };

  let searched = 0;
  /** The paths, once nothing of the project stands in its way. */
  const takeTurn = async (): Promise<ProtectedPath[]> => {
    for (; ; searched++) {
      signal?.throwIfAborted();
      if (searched >= MAX_SEARCHES) {
        turn.alone = true;
        while (blocked(turn)) await queue();
        admit(turn);
        return search();
      }
      const seen = new Set(running);
      searches.add(seen);
      let found: ProtectedPath[];
      try {
        found = await search();
      } finally {
        searches.delete(seen);
      }
      // A run that mounts something else could have moved what was looked
      // for, also one that has ended since
      const stale = [...seen].some(other => clash(turn, other));
      if (!stale && !blocked(turn)) {
        admit(turn);
        return found;
      }
      await queue();
    }
  };

  try {
    let paths = await takeTurn();
    // Only with its turn in the project, so none holds room it can't use yet
    while (
      place !== undefined &&
      (await room!.take(place, signal, () => standStill('room')))
    ) {
      // The project may have changed while it waited
      const before = turn.mounts;
      paths = await search();
      if (turn.alone || turn.mounts === before) break;
      // By one beside it, perhaps: from the start, but not back in the line
      room!.leave(place);
      leave(turn);
      searched++;
      paths = await takeTurn();
    }

    if (waitedSince !== undefined) {
      away?.over();
      waitedMs = Date.now() - waitedSince;
      Logger.info('Sandbox: done waiting', { workspace, waitedMs });
    }
    result = await use(paths);
    if (result.timedOut && paths.length >= MANY_MOUNTS) {
      result.stderr += `\nThe sandbox had ${paths.length} protected paths to mount first, and that counts against the timeout`;
    }
  } finally {
    if (place !== undefined) room!.leave(place);
    leave(turn);
    // After the command: the next one needn't wait for this turn's slot
    const since = Date.now();
    await away?.rejoin(signal);
    waitedMs += Date.now() - since;
  }
  return waitedMs > 0 ? { ...result, waitedMs } : result;
}
