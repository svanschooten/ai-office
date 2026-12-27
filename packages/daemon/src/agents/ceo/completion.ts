import {
  checkLine,
  failedChecks,
  renderChecks,
  type CheckResult,
  type CheckRun,
} from '@svanschooten/ai-office-core/checks';
import { CHECKS_FILE } from '@svanschooten/ai-office-core/config/checks';
import type { Task } from '@svanschooten/ai-office-core/tasks';
import type { Project } from '@svanschooten/ai-office-core/types';

/** The required checks, run on the result before a project is completed. */
export interface FinalChecks {
  results: CheckResult[];
  /** Ids of the project's own, which every task is meant to be judged by. */
  ofProject: string[];
}

/** The required checks that failed on the result. */
export function failedAtTheEnd({ results }: FinalChecks): CheckResult[] {
  return failedChecks({ results } as CheckRun);
}

/** What the lead is told when the project can't be completed. */
export function notComplete(failed: readonly CheckResult[]): string {
  return (
    `The project is not complete: its required checks ran on the result, and failed.\n\n${renderChecks(failed, { marked: true })}\n\n` +
    'Have what they show mended: make a task for it with task_create, and complete the project once it is done. ' +
    'Cancelling a task, or leaving its checks out, does not help: they run again each time you complete the project. ' +
    `If the work can't mend it, tell the user with escalate and wait for the answer: only the user can change the checks, in ${CHECKS_FILE}.`
  );
}

/** What the user is told then. */
export function notCompleteNotice(
  project: Project,
  failed: readonly CheckResult[]
): { subject: string; markdown: string } {
  return {
    subject: `${project.name ?? 'A project'} isn't finished: its checks fail`,
    markdown:
      `The project manager wanted to complete the project, but these required checks fail on the result:\n\n${renderChecks(failed)}\n\n` +
      'The manager was told to have this mended, and can complete the project once they pass. ' +
      `If a check is wrong, or can't pass, change it in ${CHECKS_FILE} and have the manager try again, with ` +
      `\`ai-office message send pm:${project.id} "The checks are changed: complete the project"\`.`,
  };
}

function names(tasks: readonly { task: Task; extra: string }[]): string {
  return tasks
    .map(({ task, extra }) => `- ${task.id} ${task.title}${extra}`)
    .join('\n');
}

function oneLine(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= 200 ? line : `${line.slice(0, 199)}…`;
}

/**
 * What the manager's summary may not mention, for the notice that a project
 * is completed: what the checks found, and work that went around them or was
 * called off. Empty when there is nothing to tell.
 */
export function completionNotes(
  tasks: readonly Task[],
  { results, ofProject }: FinalChecks
): string {
  const unchecked = tasks
    .filter(t => t.status === 'done')
    .map(task => ({
      task,
      missed: ofProject.filter(
        id =>
          task.checkRun?.results.some(
            r => r.id === id && r.outcome === 'passed'
          ) !== true
      ),
    }))
    .filter(({ missed }) => missed.length > 0)
    .map(({ task, missed }) => ({ task, extra: ` (${missed.join(', ')})` }));
  const cancelled = tasks
    .filter(t => t.status === 'cancelled')
    .map(task => ({
      task,
      extra: task.note === undefined ? '' : `: ${oneLine(task.note)}`,
    }));
  return [
    ...(results.length === 0
      ? []
      : [
          `Required checks, run on the result:\n${results.map(r => `- ${checkLine(r)}`).join('\n')}`,
        ]),
    ...(unchecked.length === 0
      ? []
      : [
          `Tasks accepted without passing these checks themselves:\n${names(unchecked)}`,
        ]),
    ...(cancelled.length === 0
      ? []
      : [`Tasks that were cancelled:\n${names(cancelled)}`]),
  ].join('\n\n');
}
