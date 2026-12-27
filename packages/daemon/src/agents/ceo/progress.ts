import { checkLine } from '@svanschooten/ai-office-core/checks';
import {
  CLOSED_TASK_STATUSES,
  type Task,
} from '@svanschooten/ai-office-core/tasks';
import { openQuestions } from '@svanschooten/ai-office-core/project-questions';
import type {
  Project,
  ProjectStatus,
} from '@svanschooten/ai-office-core/types';
import { ENDED_PROJECT_STATES } from '@svanschooten/ai-office-core/lifecycle';

/** Most tasks of a project the CEO is shown; open ones come first. */
const MAX_TASKS = 40;

/** Most projects in an overview of the office. */
const MAX_PROJECTS = 20;

const MAX_NOTE = 300;

/** What a status means for the one who asks. */
const PROJECT_STATUS: Record<ProjectStatus, string> = {
  draft: 'not started',
  analyzing: 'you are analyzing it; no work has been done',
  proposed:
    'its team waits for the user to approve it in the inbox; no work has been done',
  staffing: 'its team is being hired; no work has been done',
  planning: 'its team is planning; the work itself has not started',
  awaiting_plan_approval:
    'its plan waits for the user to approve it in the inbox; the work itself has not started',
  executing: 'its team is at work',
  completed: 'completed',
  archived: 'completed and archived',
  paused: 'paused; nobody works on it until the user resumes it',
  failed: 'failed; nobody works on it',
  cancelled: 'cancelled; nobody works on it',
};

const TASK_STATUS: Record<Task['status'], string> = {
  todo: 'not started',
  ready: 'not started, its owner can begin',
  in_progress: 'being worked on, not finished',
  blocked: 'blocked, not finished',
  review: 'handed in, not accepted yet',
  done: 'done',
  cancelled: 'cancelled, will not be done',
};

/**
 * Small models fill the gaps: asked how a project goes, they told of tests
 * that passed before any were written.
 */
export const PROGRESS_RULES = `Keep to these rules, without mentioning them:
- Tell of the progress only what is written above. A task is finished only when it is done; a note is what its worker says, not proof.
- If you are asked about progress that isn't written there, say that you don't know.
- Don't offer to do something, and don't ask for an approval: the user approves in the inbox, not by answering you.`;

function plural(n: number, one: string): string {
  return `${n} ${one}${n === 1 ? '' : 's'}`;
}

/** `1 of 4 tasks done`; cancelled ones don't count. */
function count(tasks: readonly Task[]): string {
  const real = tasks.filter(t => t.status !== 'cancelled');
  if (real.length === 0) return 'no tasks on its board';
  const done = real.filter(t => t.status === 'done').length;
  return `${done} of ${plural(real.length, 'task')} done`;
}

function heading(project: Project): string {
  return `${project.name ?? project.id} (${project.id}): ${PROJECT_STATUS[project.status]}`;
}

function oneLine(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= MAX_NOTE ? line : `${line.slice(0, MAX_NOTE - 1)}…`;
}

function taskLine(
  task: Task,
  finished: ReadonlySet<string>,
  nameOf: (workerId: string) => string
): string {
  const owner = task.owner === undefined ? 'nobody' : nameOf(task.owner);
  const checks = task.checkRun?.results ?? [];
  const waitsFor = task.dependsOn.filter(id => !finished.has(id));
  const status =
    task.status === 'todo' && waitsFor.length > 0
      ? `not started, waits for ${waitsFor.join(', ')}`
      : TASK_STATUS[task.status];
  return [
    `- ${task.id} ${oneLine(task.title)}: ${status} (owner: ${owner})`,
    ...(task.note === undefined ? [] : [`  Last note: ${oneLine(task.note)}`]),
    ...(checks.length === 0
      ? []
      : [`  Checks: ${oneLine(checks.map(checkLine).join('; '))}`]),
  ].join('\n');
}

/** Where a project stands, from its task board, for the CEO to answer from. */
export function projectProgress(
  project: Project,
  tasks: readonly Task[],
  nameOf: (workerId: string) => string = id => id
): string {
  const isClosed = (t: Task) => CLOSED_TASK_STATUSES.includes(t.status);
  const finished = new Set(tasks.filter(isClosed).map(t => t.id));
  const shown = [
    ...tasks.filter(t => !isClosed(t)),
    ...tasks.filter(isClosed),
  ].slice(0, MAX_TASKS);
  const hidden = tasks.length - shown.length;
  return [
    `Project ${heading(project)}`,
    `What was asked for, which says nothing of what is finished:\n${project.description}`,
    [
      `Its task board now, with ${count(tasks)}${shown.length === 0 ? '.' : ':'}`,
      ...shown.map(t => taskLine(t, finished, nameOf)),
      ...(hidden === 0 ? [] : [`- and ${plural(hidden, 'more task')}`]),
    ].join('\n'),
  ].join('\n\n');
}

/**
 * What the user still has to answer: the CEO can't keep an answer it is
 * given in a chat, so it says where to give it.
 */
export function questionsNote(project: Project): string[] {
  const open = openQuestions(project);
  if (open.length === 0 || ENDED_PROJECT_STATES.includes(project.status)) {
    return [];
  }
  return [
    `What you asked the user about it or found unclear, which is not answered yet:\n${open.map(q => `- ${oneLine(q)}`).join('\n')}\nYou can't keep an answer given to you here. If the user answers one, say that it isn't kept, and that they can answer under "Questions" on the project's page, or with \`ai-office project answer\`.`,
  ];
}

/** Projects, oldest first, in a line each; of too many, the newest. */
export function officeProgress(
  projects: readonly { project: Project; tasks: readonly Task[] }[]
): string {
  if (projects.length === 0) return 'The office has no open projects now.';
  const hidden = projects.length - MAX_PROJECTS;
  return [
    'The open projects of the office now:',
    ...projects
      .slice(-MAX_PROJECTS)
      .map(({ project, tasks }) => `- ${heading(project)}; ${count(tasks)}`),
    ...(hidden <= 0 ? [] : [`- and ${plural(hidden, 'older project')}`]),
  ].join('\n');
}
