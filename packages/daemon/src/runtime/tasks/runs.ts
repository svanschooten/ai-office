/**
 * How the commands run for a task ended: the last one, and those that failed
 * and did not succeed since. A turn can be cut off right after a command, so
 * its owner doesn't see it, and a small model then says that all tests pass,
 * or tries something else that works; the manager, who can't run code, has
 * only its word.
 */
import type { TaskRun } from '@svanschooten/ai-office-core/tasks';
import { wrapExternal } from '@svanschooten/ai-office-core/external-content';

import { type NotedRun, succeeded } from './reruns';

/** Longest a command is shown. */
const MAX_COMMAND = 200;
/** How many earlier commands that failed are kept: the latest ones. */
const MAX_FAILED = 3;

/** The commands run for one task that still matter. In memory. */
export class TaskRuns {
  last: NotedRun | undefined;
  /** Those that failed and did not succeed since, the latest one last. */
  private readonly failed = new Map<string, NotedRun>();

  note(run: NotedRun): void {
    this.last = run;
    // One that was stopped says nothing of how it would have ended
    if (run.scratch === true || (run.exitCode === null && !run.timedOut)) {
      return;
    }
    this.failed.delete(run.command);
    if (succeeded(run)) return;
    this.failed.set(run.command, run);
    if (this.failed.size > MAX_FAILED) {
      this.failed.delete([...this.failed.keys()][0]!);
    }
  }

  /** A file was written for the task. */
  wrote(): void {
    for (const run of this.failed.values()) run.changedSince = true;
    if (this.last !== undefined) this.last.changedSince = true;
  }

  /** The failed command that decides on the task, if one did. */
  get failing(): NotedRun | undefined {
    const latest = [...this.failed.values()].at(-1);
    if (latest !== undefined) return latest;
    return this.last === undefined || succeeded(this.last)
      ? undefined
      : this.last;
  }

  /** The failed ones a later command hides, the latest one first. */
  get hidden(): NotedRun[] {
    return [...this.failed.values()].filter(r => r !== this.last).reverse();
  }
}

/** How a program ended, in words. */
export function outcomeOf({
  exitCode,
  timedOut,
}: Pick<TaskRun, 'exitCode' | 'timedOut'>): string {
  if (timedOut) return 'stopped at its time limit';
  if (exitCode === null) return 'stopped before it ended';
  return `${exitCode === 0 ? 'succeeded' : 'failed'} (exit code ${exitCode})`;
}

/** A command as it is shown: a worker's own text, so material (ADR-024). */
function shown(run: TaskRun): string {
  const flat = run.command.replace(/\s+/g, ' ').trim();
  const command =
    flat.length > MAX_COMMAND ? `${flat.slice(0, MAX_COMMAND - 1)}…` : flat;
  return (
    wrapExternal(command, 'worker', run.by) +
    (run.changedSince ? ' Files were written after it.' : '')
  );
}

/**
 * Said with a task that is handed in, blocked or gone on with; nothing when no
 * command ran for it. The task's owner may be the tester, who leaves the code
 * to who made it.
 */
export function runLines(
  runs: TaskRuns | undefined,
  reader: 'owner' | 'manager'
): string {
  if (runs?.last === undefined) return '';
  const { last, hidden } = runs;
  const lines = [
    `The last command run for this task ${outcomeOf(last)}: ${shown(last)}`,
    ...hidden.map(
      run =>
        `An earlier command for this task ${outcomeOf(run)}, and has not succeeded since: ${shown(run)}`
    ),
  ];
  if (hidden.length > 0 || !succeeded(last)) {
    lines.push(
      `If the definition of done needs ${hidden.length > 0 ? 'a command that failed' : 'it'} to succeed, the task is not finished, whatever its summary says. If it ran tests, what the user asked for decides which side is wrong, the test or what it tests: ` +
        (reader === 'owner'
          ? "change only that one, and only if it is your task to make it. If it isn't, say in your hand-in what it should do."
          : 'have only that one changed.')
    );
  }
  return `\n\n${lines.join('\n\n')}`;
}
