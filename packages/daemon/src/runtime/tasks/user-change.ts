/** What a change that the user asks for in a completed project looks like. */

import { isProjectManager } from '@svanschooten/ai-office-core/roles';
import type { WorkerRecord } from '../../store/repositories/workers';

const MAX_TITLE = 80;

/** The first line of it, short enough for the board. */
export function changeTitle(change: string): string {
  const line = change.trim().split('\n', 1)[0]!.trim();
  return line.length <= MAX_TITLE ? line : `${line.slice(0, MAX_TITLE - 1)}…`;
}

const roster = (team: readonly WorkerRecord[]): string =>
  team
    .filter(w => !isProjectManager(w.config))
    .map(w => `- ${w.config.name} (${w.config.position}): use '${w.id}'`)
    .join('\n') || '(nobody: ask for staff first)';

/** What the project manager is told; it may not remember its team. */
export function changeAsked(
  taskId: string,
  change: string,
  team: readonly WorkerRecord[]
): string {
  return [
    `The project was completed. The user looked at the result, and asks for this change:`,
    change,
    `It is on the board as ${taskId}, without an owner. Look at what is there first. Then give ${taskId} to the worker it suits with task_assign. If it takes more than one worker, make a task of each part with task_create, and set ${taskId} to 'done' only once all of those are done.`,
    `Your team:\n${roster(team)}`,
    'Do what is asked and leave the rest of the result as it is. Complete the project again when the change is in it.',
  ].join('\n\n');
}

/** The change that the user asks for at a checkpoint, and how it is told. */
export function changeAtCheckpoint(
  checkpoint: { id: string; text: string },
  change: string,
  team: readonly WorkerRecord[]
) {
  const title = changeTitle(change);
  return {
    task: {
      title,
      description: `The user looked at the work at checkpoint ${checkpoint.id} ("${checkpoint.text}"), and asks for this change:\n\n${change}`,
      definitionOfDone:
        'All that the user asks for here is in the work, and what worked before still works.',
    },
    message: (taskId: string) => ({
      subject: `The user asks for a change: ${title}`,
      markdown: [
        `The user looked at the work at checkpoint ${checkpoint.id} ("${checkpoint.text}"), and asks for this change:`,
        change,
        `It is on the board as ${taskId}, without an owner. Give it to the worker it suits with task_assign. If it takes more than one worker, make a task of each part with task_create, make ${taskId} depend on them with task_update, and set it to 'done' once they are. The user is asked to look again after that.`,
        `Your team:\n${roster(team)}`,
      ].join('\n\n'),
    }),
  };
}
