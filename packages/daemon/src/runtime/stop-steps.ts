/**
 * Stopping goes on when a part of it fails: what comes after must be closed
 * all the same.
 */
import { Logger } from '@svanschooten/ai-office-core/logger';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

/** What it does, as in "could not …", and how. */
export type StopStep = readonly [what: string, run: () => unknown];

/**
 * Run the steps in order, each whether or not the ones before it worked.
 * Throws at the end when any failed, naming all of them.
 */
export async function runStopSteps(steps: readonly StopStep[]): Promise<void> {
  const failures: string[] = [];
  const causes: unknown[] = [];
  for (const [what, run] of steps) {
    try {
      await run();
    } catch (error) {
      const why = errorMessage(error);
      Logger.error(`Stopping: could not ${what}; going on`, { error: why });
      failures.push(`could not ${what}: ${why}`);
      causes.push(error);
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(causes, failures.join('; '));
  }
}

/** Wait for all of them, also when one fails; then throw what failed. */
export async function allDone(running: readonly unknown[]): Promise<void> {
  const errors = (await Promise.allSettled(running)).flatMap(r =>
    r.status === 'rejected' ? [r.reason as unknown] : []
  );
  if (errors.length > 0) {
    throw new AggregateError(
      errors,
      errors.map(e => errorMessage(e)).join('; ')
    );
  }
}
