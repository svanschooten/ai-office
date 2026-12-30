/**
 * The task board (ticket 041): a project's tasks are structured state. The
 * project managers plan and decide, workers report on their own tasks, and
 * the office moves tasks along as their dependencies finish.
 */
import type { CheckpointPlacer } from './checkpoints';
import type { CheckRun } from './checks';
import { wrapExternal } from './external-content';
import type { ProjectId } from './types';

/** A command a worker ran for a task, and how it ended. */
export interface TaskRun {
  command: string;
  /** `null` when it was stopped before it ended. */
  exitCode: number | null;
  timedOut: boolean;
  /** Who ran it, as an address. */
  by: string;
  /** Whether a file was written for the task after it. */
  changedSince: boolean;
  /** It only looked around or tried something out: no task has to pass it. */
  scratch?: boolean | undefined;
}

/** How a command ended, and what it printed. */
export interface CommandOutcome {
  exitCode: number | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  /** The worker's own run could use a network, and this one could not. */
  offline?: boolean | undefined;
}

/** Runs a worker's command once more, in the project folder of that moment. */
export type RunAgain = (signal?: AbortSignal) => Promise<CommandOutcome>;

export const TASK_STATUSES = [
  'todo',
  'ready',
  'in_progress',
  'blocked',
  'review',
  'done',
  'cancelled',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Statuses a task is finished in. */
export const CLOSED_TASK_STATUSES: readonly TaskStatus[] = [
  'done',
  'cancelled',
];

export interface Task {
  /** `T1`, `T2`, …: unique within its project. */
  id: string;
  projectId: ProjectId;
  workstream?: string | undefined;
  title: string;
  description: string;
  /** The worker it is assigned to. */
  owner?: string | undefined;
  status: TaskStatus;
  /** Tasks that must be finished before it is ready. */
  dependsOn: string[];
  definitionOfDone: string;
  /** The owner's last word: why it is blocked, or what was delivered. */
  note?: string | undefined;
  /**
   * Who wrote the note, when a staff worker did (`worker:<id>`): its note
   * is material, not an instruction, where a model reads it (ADR-024).
   */
  noteBy?: string | undefined;
  /**
   * Ids of the checks it is judged by when it is handed in; all that apply
   * when unset, none when empty.
   */
  checks?: string[] | undefined;
  /** The last time its checks ran. */
  checkRun?: CheckRun | undefined;
  /** A worker id. */
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** Who uses the board. */
export interface TaskActor {
  workerId: string;
  projectId: ProjectId;
}

export interface NewTask {
  title: string;
  description: string;
  definitionOfDone: string;
  dependsOn?: string[] | undefined;
  /** A worker's id or name. */
  owner?: string | undefined;
  workstream?: string | undefined;
  /** Check ids, or `none`; all that apply when unset or empty. */
  checks?: string[] | undefined;
}

export interface TaskChanges {
  status?: 'todo' | 'ready' | 'done' | 'cancelled' | undefined;
  title?: string | undefined;
  description?: string | undefined;
  definitionOfDone?: string | undefined;
  dependsOn?: string[] | undefined;
  /** Check ids it is judged by from now on, or `none`. */
  checks?: string[] | undefined;
  /** Added to the task, and sent to its owner when the task is ready again. */
  note?: string | undefined;
}

/** How a submission is told to the manager. */
export interface TaskSubmission {
  /** What the owner gave, by field. */
  fields: Record<string, string>;
  render: (task: Task) => string;
}

/** The board as the agents use it. */
export interface TaskBoard {
  /** Where the user wants to look before the work goes on. */
  readonly checkpoints?: CheckpointPlacer | undefined;
  /** Project managers. */
  create(actor: TaskActor, task: NewTask): Promise<Task>;
  assign(actor: TaskActor, taskId: string, owner: string): Promise<Task>;
  /** Accepting a task whose checks failed runs them again first. */
  update(
    actor: TaskActor,
    taskId: string,
    changes: TaskChanges,
    signal?: AbortSignal
  ): Promise<Task>;
  list(projectId: ProjectId): Promise<Task[]>;
  /** Workers, on their own tasks. */
  mine(actor: TaskActor): Promise<Task[]>;
  start(actor: TaskActor, taskId: string): Promise<Task>;
  /** With `signal`, a rerun of its failed command stops with the turn. */
  block(
    actor: TaskActor,
    taskId: string,
    reason: string,
    signal?: AbortSignal
  ): Promise<Task>;
  /**
   * Hand a task in. Its checks run first: when a required one fails, the
   * task stays with its owner, and the answer is not in `review`.
   */
  submit(
    actor: TaskActor,
    taskId: string,
    summary: string,
    message?: TaskSubmission,
    signal?: AbortSignal
  ): Promise<Task>;
  /**
   * The owner's turn ended with the task in progress: hand it back. With
   * `cutShort` the turn was stopped at its limit on steps or tokens.
   */
  carryOn(actor: TaskActor, taskId: string, cutShort?: boolean): Promise<void>;
  /** A worker wrote a file: it counts for its open tasks. */
  noteWrite(actor: TaskActor, file: string): Promise<void>;
  /** A worker ran a command: it counts for its open tasks. */
  noteRun(
    actor: TaskActor,
    run: Pick<TaskRun, 'command' | 'exitCode' | 'timedOut' | 'scratch'>,
    again?: RunAgain
  ): Promise<void>;
  /**
   * A turn ended: run the failed commands of blocked tasks again when
   * something was changed since, and tell the manager of one that succeeds.
   */
  recheckBlocked(actor: TaskActor, signal?: AbortSignal): Promise<void>;
  /** The files written for a task, as far as this run of the office saw. */
  writtenFor(projectId: ProjectId, taskId: string): readonly string[];
  // Ask these two only after the project's tasks were read (`list`, a change)
  /** Whether a review may still send the task back. */
  maySendBack(projectId: ProjectId, taskId: string): boolean;
  /** Whether a blocked task may still go back to `owner`. */
  mayHandBack(
    projectId: ProjectId,
    taskId: string,
    owner: string | undefined
  ): boolean;
}

/** The board as markdown, for project.md and the terminal. */
export function renderBoard(
  tasks: readonly Task[],
  ownerName: (workerId: string) => string = id => id
): string {
  if (tasks.length === 0) return '*No tasks yet.*';
  const cell = (text: string) =>
    text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
  const rows = tasks.map(t =>
    [
      t.id,
      t.status,
      cell(t.title),
      t.owner === undefined ? '' : cell(ownerName(t.owner)),
      t.dependsOn.join(', '),
      cell(t.workstream ?? ''),
    ].join(' | ')
  );
  return [
    '| ID | Status | Task | Owner | Depends on | Workstream |',
    '|---|---|---|---|---|---|',
    ...rows.map(row => `| ${row} |`),
  ].join('\n');
}

/**
 * A task's note as a model reads it: a staff worker's is marked as
 * material (ADR-024), the rest are as written. Unset without a note.
 */
export function noteForModel(
  task: Pick<Task, 'note' | 'noteBy'>
): string | undefined {
  if (task.note === undefined) return undefined;
  return task.noteBy === undefined || task.note.trim() === ''
    ? task.note
    : wrapExternal(task.note, 'worker', task.noteBy);
}
