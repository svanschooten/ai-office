import * as path from 'node:path';
import { findProtectedPaths, type ProtectedPath } from './protected-paths';

interface Turn {
  workspace: string;
  /** No other sandbox of this project may run meanwhile. */
  alone: boolean;
  start: () => void;
}

const running = new Set<Turn>();
const waiting: Turn[] = [];

/** The same folder, or one inside the other. */
function overlap(a: string, b: string): boolean {
  return (
    a === b ||
    a.startsWith(`${b}${path.sep}`) ||
    b.startsWith(`${a}${path.sep}`)
  );
}

function clash(a: Turn, b: Turn): boolean {
  return (a.alone || b.alone) && overlap(a.workspace, b.workspace);
}

/** In the order they came, so that one that waits to be alone gets there. */
function startNext(): void {
  for (let i = 0; i < waiting.length;) {
    const turn = waiting[i]!;
    const blocked =
      [...running].some(other => clash(turn, other)) ||
      waiting.slice(0, i).some(other => clash(turn, other));
    if (blocked) {
      i++;
      continue;
    }
    waiting.splice(i, 1);
    running.add(turn);
    turn.start();
  }
}

/** Wait for a turn; call the result to end it. */
function takeTurn(
  workspace: string,
  alone: boolean,
  signal: AbortSignal | undefined
): Promise<() => void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const cancel = () => {
      waiting.splice(waiting.indexOf(turn), 1);
      reject(signal!.reason as Error);
      startNext();
    };
    const turn: Turn = {
      workspace,
      alone,
      start: () => {
        signal?.removeEventListener('abort', cancel);
        resolve(() => {
          running.delete(turn);
          startNext();
        });
      },
    };
    signal?.addEventListener('abort', cancel, { once: true });
    waiting.push(turn);
    startNext();
  });
}

/**
 * Give `use` the protected paths of `workspace`, and keep the project's other
 * sandboxes out where they could undo them.
 *
 * A locked folder is mounted from its path on the host, and both runners
 * follow a link there, to anywhere. Another sandbox of the project could put
 * one in its place after the files were looked for. So a run with locked
 * folders runs alone; other runs share the project.
 *
 * `use` passes what may outlive it, such as a container being removed, to
 * `until`: the turn ends after that.
 */
export async function withProtectedPaths<T>(
  workspace: string,
  extraPatterns: readonly string[] | undefined,
  signal: AbortSignal | undefined,
  use: (
    paths: ProtectedPath[],
    until: (gone: Promise<unknown>) => void
  ) => Promise<T>
): Promise<T> {
  let end = await takeTurn(workspace, false, signal);
  let gone: Promise<unknown> | undefined;
  try {
    let paths = await findProtectedPaths(workspace, extraPatterns, signal);
    if (paths.some(p => p.mode === 'locked')) {
      end();
      end = () => undefined;
      end = await takeTurn(workspace, true, signal);
      // What was found may be out of date after the wait
      paths = await findProtectedPaths(workspace, extraPatterns, signal);
    }
    return await use(paths, promise => {
      gone = promise;
    });
  } finally {
    if (gone === undefined) end();
    else void gone.finally(end);
  }
}
