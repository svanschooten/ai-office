/**
 * How the last command run for a task ended. A turn can be cut off right after
 * it, so its owner doesn't see it, and a small model then says that all tests
 * pass; the manager, who can't run code, has only its word.
 */
import type { TaskRun } from '@svanschooten/ai-office-core/tasks';
import { wrapExternal } from '@svanschooten/ai-office-core/external-content';

import { succeeded } from './reruns';

/** Longest a command is shown. */
const MAX_COMMAND = 200;

/** How a program ended, in words. */
export function outcomeOf({
  exitCode,
  timedOut,
}: Pick<TaskRun, 'exitCode' | 'timedOut'>): string {
  if (timedOut) return 'stopped at its time limit';
  if (exitCode === null) return 'stopped before it ended';
  return `${exitCode === 0 ? 'succeeded' : 'failed'} (exit code ${exitCode})`;
}

/**
 * Said with a task that is handed in, blocked or gone on with; nothing when no
 * command ran for it. The command is a worker's own text: material (ADR-024).
 * The task's owner may be the tester, who leaves the code to who made it.
 */
export function lastRunLine(
  run: TaskRun | undefined,
  reader: 'owner' | 'manager'
): string {
  if (run === undefined) return '';
  const flat = run.command.replace(/\s+/g, ' ').trim();
  const command =
    flat.length > MAX_COMMAND ? `${flat.slice(0, MAX_COMMAND - 1)}…` : flat;
  const good = succeeded(run);
  return (
    `\n\nThe last command run for this task ${outcomeOf(run)}: ${wrapExternal(command, 'worker', run.by)}` +
    (run.changedSince ? ' Files were written after it.' : '') +
    (good
      ? ''
      : ' If the definition of done needs it to succeed, the task is not finished, whatever its summary says. If it ran tests, what the user asked for decides which side is wrong, the test or what it tests: ' +
        (reader === 'owner'
          ? "change only that one, and only if it is your task to make it. If it isn't, say in your hand-in what it should do."
          : 'have only that one changed.'))
  );
}
