/** What a change that the user asks for in a completed project looks like. */

import { isProjectManager } from '@svanschooten/ai-office-core/roles';
import type { WorkerRecord } from '../../store/repositories/workers';

const MAX_TITLE = 80;

/** The first line of it, short enough for the board. */
export function changeTitle(change: string): string {
  const line = change.trim().split('\n', 1)[0]!.trim();
  return line.length <= MAX_TITLE ? line : `${line.slice(0, MAX_TITLE - 1)}…`;
}

/** What the project manager is told; it may not remember its team. */
export function changeAsked(
  taskId: string,
  change: string,
  team: readonly WorkerRecord[]
): string {
  const others = team
    .filter(w => !isProjectManager(w.config))
    .map(w => `- ${w.config.name} (${w.config.position}): use '${w.id}'`);
  return [
    `The project was completed. The user looked at the result, and asks for this change:`,
    change,
    `It is on the board as ${taskId}, without an owner. Look at what is there first. Then give ${taskId} to the worker it suits with task_assign. If it takes more than one worker, make a task of each part with task_create, and set ${taskId} to 'done' only once all of those are done.`,
    `Your team:\n${others.join('\n') || '(nobody: ask for staff first)'}`,
    'Do what is asked and leave the rest of the result as it is. Complete the project again when the change is in it.',
  ].join('\n\n');
}
