/**
 * The checks of the task board: which there are, running them for a task or
 * for the whole result, and keeping what came of them.
 */

import {
  AIOfficeError,
  NotFoundError,
} from '@svanschooten/ai-office-core/errors';
import {
  CheckResult,
  NO_CHECKS,
  renderDefinitions,
} from '@svanschooten/ai-office-core/checks';
import type {
  CheckEventResult,
  EventSink,
} from '@svanschooten/ai-office-core/events';
import type { Task } from '@svanschooten/ai-office-core/tasks';
import type { Project, ProjectId } from '@svanschooten/ai-office-core/types';
import type { TaskRecord } from '../../store/repositories/tasks';
import { emitSafely } from '../event-bus';
import type { TaskChecks } from '../task-checks';
import { failures } from './reviews';
import type { TaskTeam } from './team';

export interface BoardChecksDeps {
  events: EventSink;
  project: (id: ProjectId) => Project | undefined;
  /** Runs the checks of a task that is handed in; without it, none do. */
  checks?: TaskChecks | undefined;
}

export class BoardChecks {
  /** Tasks whose checks are running, as `project/task`. */
  private readonly running = new Set<string>();

  constructor(
    private readonly deps: BoardChecksDeps,
    private readonly team: TaskTeam
  ) {}

  /** The checks tasks can be judged by, for the manager that plans them. */
  async brief(projectId: ProjectId): Promise<string> {
    const project = this.deps.project(projectId);
    if (this.deps.checks === undefined || project === undefined) return '';
    const offered = await this.deps.checks.offered(
      project,
      await this.team.members(projectId)
    );
    if (offered.length === 0) return '';
    const lines = offered.map(({ check, position }) => {
      const whose =
        position === undefined ? '' : `, for tasks of a ${position}`;
      return `${renderDefinitions([check])}${whose}`;
    });
    return `\n\nChecks run when a task is handed in. One that fails a required check goes straight back to its owner; you get the results with each task that is handed in:\n${lines.join('\n')}\n\nAll of them run for every task: leave \`checks\` out of task_create. Only for a task that can't pass yet, as it makes nothing they look at or needs other tasks first, give the ids of those it can pass, or ["${NO_CHECKS}"]. You can still change that with task_update.\n\nThe required ones run once more on the result when you call project_complete, which is refused while one fails. Leaving a check out, or cancelling the task that fails it, only puts that off.`;
  }

  /** The checks the owner of a task will be judged by. */
  async note(task: Task): Promise<string> {
    const project = this.deps.project(task.projectId);
    if (this.deps.checks === undefined || project === undefined) return '';
    const checks = await this.deps.checks.applying(
      project,
      await this.team.ownerOf(task),
      task
    );
    return checks.length === 0
      ? ''
      : `\n\nThese checks run when you hand it in, and a failed one means it isn't finished:\n${renderDefinitions(checks)}${failures(task)}`;
  }

  /** Check ids given to a new task: they must exist. */
  async named(
    projectId: ProjectId,
    given: readonly string[] | undefined
  ): Promise<string[] | undefined> {
    const ids = [...new Set((given ?? []).map(id => id.trim()))].filter(
      id => id !== ''
    );
    // A model fills in an empty list where it means nothing by it
    if (ids.length === 0) return undefined;
    if (ids.length === 1 && ids[0] === NO_CHECKS) return [];
    const project = this.deps.project(projectId);
    const offered =
      this.deps.checks === undefined || project === undefined
        ? []
        : await this.deps.checks.offered(
            project,
            await this.team.members(projectId)
          );
    const known = offered.map(o => o.check.id);
    const unknown = ids.filter(id => !known.includes(id));
    if (unknown.length > 0) {
      throw new AIOfficeError(
        known.length === 0
          ? `There are no checks in this project: leave \`checks\` out.`
          : `No check ${unknown.join(', ')}. Checks: ${known.join(', ')}. Leave \`checks\` out for all of them, or give ["${NO_CHECKS}"] for none.`
      );
    }
    return ids;
  }

  /**
   * Run a task's checks, outside the queue of changes. `find` gives the task,
   * or throws if they may not run.
   */
  async run(
    projectId: ProjectId,
    find: () => Promise<Task>,
    signal?: AbortSignal
  ): Promise<CheckResult[]> {
    const { checks } = this.deps;
    const project = this.deps.project(projectId);
    // Without a project the change that follows says what is wrong
    if (checks === undefined || project === undefined) return [];
    const task = await find();
    const key = `${projectId}/${task.id}`;
    if (this.running.has(key)) {
      throw new AIOfficeError(
        `The checks of ${task.id} are running already; wait for them.`
      );
    }
    this.running.add(key);
    try {
      return await checks.run(
        project,
        await this.team.ownerOf(task),
        task,
        signal
      );
    } finally {
      this.running.delete(key);
    }
  }

  /**
   * Run the required checks on the result of a project, before its lead may
   * complete it. They run outside the queue of changes, as they can take
   * minutes.
   */
  async final(
    projectId: ProjectId,
    signal?: AbortSignal
  ): Promise<{ results: CheckResult[]; ofProject: string[] }> {
    const { checks } = this.deps;
    const project = this.deps.project(projectId);
    if (checks === undefined || project === undefined) {
      return { results: [], ofProject: [] };
    }
    const final = await checks.runRequired(
      project,
      await this.team.contributors(projectId),
      signal
    );
    if (final.results.length > 0) {
      emitSafely(this.deps.events, {
        type: 'project.checks',
        actor: 'system',
        projectId,
        data: {
          passed: !final.results.some(r => r.outcome === 'failed'),
          results: final.results.map(eventResult),
        },
      });
    }
    return final;
  }

  /** The user accepts what a check runs; gives the scripts that were changed. */
  async acceptScripts(
    projectId: ProjectId,
    checkId: string
  ): Promise<string[]> {
    const project = this.deps.project(projectId);
    if (project === undefined) throw new NotFoundError('Project', projectId);
    if (this.deps.checks === undefined) {
      throw new NotFoundError('Check', checkId);
    }
    return this.deps.checks.acceptScripts(
      project,
      await this.team.contributors(projectId),
      checkId
    );
  }

  /** Keep a run with its task, and record it. */
  saveRun(
    task: TaskRecord,
    results: CheckResult[],
    bounces: number,
    sentBack: boolean
  ): void {
    // Nothing applies any more: an earlier run says nothing about this one
    task.checkRun =
      results.length === 0
        ? undefined
        : { at: new Date().toISOString(), results, bounces };
    if (results.length === 0) return;
    emitSafely(this.deps.events, {
      type: 'task.checks',
      actor: 'system',
      projectId: task.projectId,
      data: {
        taskId: task.id,
        owner: task.owner,
        sentBack,
        results: results.map(eventResult),
      },
    });
  }
}

/** A result for the event log, without its output. */
function eventResult(result: CheckResult): CheckEventResult {
  return {
    id: result.id,
    outcome: result.outcome,
    required: result.required,
    exitCode: result.exitCode,
    durationMs: result.durationMs,
  };
}
