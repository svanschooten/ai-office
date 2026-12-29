/**
 * The commands blocked tasks failed on. What made one fail is often mended
 * after the block, by someone else as well, while the manager still reads that
 * it failed. So the office runs it again: at the block when files were written
 * since, and after each turn that may have changed something.
 */
import { errorMessage } from '@svanschooten/ai-office-core/errors';
import { wrapExternal } from '@svanschooten/ai-office-core/external-content';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type {
  CommandOutcome,
  RunAgain,
  TaskRun,
} from '@svanschooten/ai-office-core/tasks';
import { tail } from '../execution/output';

/** How much of what a failed command printed is shown, from its end. */
const MAX_OUTPUT = 1500;

/** A command run for a task, and how to run it once more. */
export interface NotedRun extends TaskRun {
  again?: RunAgain | undefined;
  /** What it printed last, once the office ran it again. */
  output?: string | undefined;
}

export const succeeded = (
  run: Pick<TaskRun, 'exitCode' | 'timedOut'>
): boolean => run.exitCode === 0 && !run.timedOut;

/**
 * The run as it ends now; undefined when it could not be run again. One that
 * fails without the network it had stays as it was: that may be why.
 */
export async function runAgain(
  run: NotedRun,
  signal?: AbortSignal
): Promise<NotedRun | undefined> {
  if (run.again === undefined) return undefined;
  let now: CommandOutcome;
  try {
    now = await run.again(signal);
  } catch (error) {
    Logger.warn('Could not run the command of a blocked task again', {
      error: errorMessage(error),
    });
    return undefined;
  }
  // Stopped with the turn, or the sandbox did not start: that says nothing
  if (signal?.aborted === true || (now.exitCode === null && !now.timedOut)) {
    return undefined;
  }
  if (now.offline === true && !succeeded(now)) return run;
  return {
    ...run,
    exitCode: now.exitCode,
    timedOut: now.timedOut,
    changedSince: false,
    output: tail(
      [now.stdout, now.stderr].filter(s => s.trim() !== '').join('\n'),
      MAX_OUTPUT
    ),
  };
}

/** What a failed command printed, for the manager that decides on its task. */
export function outputNote(run: NotedRun | undefined): string {
  if (run === undefined || succeeded(run) || (run.output ?? '') === '') {
    return '';
  }
  return `\n\nIt ended with:\n\n${wrapExternal(run.output!, 'sandbox')}`;
}

interface Stuck {
  run: NotedRun;
  /** The message that told the manager of the block. */
  messageId: string | undefined;
  /** Something may have changed since it last ran. */
  stale: boolean;
}

/** The blocked tasks whose command failed, by `project/task`. In memory. */
export class StuckRuns {
  private readonly stuck = new Map<string, Stuck>();

  add(
    key: string,
    run: NotedRun | undefined,
    messageId: string | undefined
  ): void {
    if (run?.again === undefined || succeeded(run)) return;
    this.stuck.set(key, { run, messageId, stale: run.changedSince });
  }

  forget(key: string): void {
    this.stuck.delete(key);
  }

  /** Someone in the project wrote a file or ran a command. */
  changed(projectId: string): void {
    for (const [key, entry] of this.stuck) {
      if (key.startsWith(`${projectId}/`)) entry.stale = true;
    }
  }

  /** The tasks of a project whose command succeeds by now. */
  async mended(
    projectId: string,
    signal?: AbortSignal
  ): Promise<{ taskId: string; run: NotedRun; told: string | undefined }[]> {
    const found = [];
    for (const [key, entry] of [...this.stuck]) {
      if (!entry.stale || !key.startsWith(`${projectId}/`)) continue;
      // Before it runs: what changes meanwhile calls for another run
      entry.stale = false;
      const run = await runAgain(entry.run, signal);
      if (run === undefined) {
        entry.stale = true;
        continue;
      }
      // Decided on meanwhile, or blocked anew
      if (this.stuck.get(key) !== entry || !succeeded(run)) continue;
      this.stuck.delete(key);
      found.push({
        taskId: key.slice(projectId.length + 1),
        run,
        told: entry.messageId,
      });
    }
    return found;
  }
}
