import type { Row } from '@libsql/client';
import type { CheckRun } from '@svanschooten/ai-office-core/checks';
import type { Task, TaskStatus } from '@svanschooten/ai-office-core/tasks';
import type { ProjectId } from '@svanschooten/ai-office-core/types';
import type { Executor } from '../database';
import { json, optStr, str } from './rows';

/** A stored task, with the message that handed it to its owner. */
export interface TaskRecord extends Task {
  /** Unset while the owner has not been given it (since it became ready). */
  messageId?: string | undefined;
}

/**
 * The board's own count of what has been tried on a task, to stop loops. Not
 * part of the task: no answer, event or model gets it.
 */
export interface LoopCounts {
  sentBack?: number | undefined;
  refused?: number | undefined;
  carriedOn?: number | undefined;
  /** The carry-on message last sent for the task. */
  carryOn?: string | undefined;
  /** Hand-backs of the blocked task, by owner. */
  handedBack?: Record<string, number> | undefined;
}

export class TaskRepository {
  constructor(private readonly db: Executor) {}

  /** The next task number of a project. */
  async nextNumber(projectId: ProjectId): Promise<number> {
    const result = await this.db.execute({
      sql: 'SELECT COALESCE(MAX(number), 0) + 1 AS n FROM tasks WHERE project_id = ?',
      args: [projectId],
    });
    return Number(result.rows[0]!['n']);
  }

  /** Insert a task, or replace it, together with what is counted on it. */
  async save(task: TaskRecord, counts?: LoopCounts): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO tasks (project_id, id, number, workstream, title,
              description_md, owner_worker_id, status, depends_on,
              definition_of_done, note, note_by, message_id, created_by,
              created_at, updated_at, checks, check_run, loop_counts)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(project_id, id) DO UPDATE SET
              workstream = excluded.workstream,
              title = excluded.title,
              description_md = excluded.description_md,
              owner_worker_id = excluded.owner_worker_id,
              status = excluded.status,
              depends_on = excluded.depends_on,
              definition_of_done = excluded.definition_of_done,
              note = excluded.note,
              note_by = excluded.note_by,
              message_id = excluded.message_id,
              updated_at = excluded.updated_at,
              checks = excluded.checks,
              check_run = excluded.check_run,
              loop_counts = excluded.loop_counts`,
      args: [
        task.projectId,
        task.id,
        Number(task.id.slice(1)),
        task.workstream ?? null,
        task.title,
        task.description,
        task.owner ?? null,
        task.status,
        JSON.stringify(task.dependsOn),
        task.definitionOfDone,
        task.note ?? null,
        task.noteBy ?? null,
        task.messageId ?? null,
        task.createdBy,
        task.createdAt,
        task.updatedAt,
        task.checks === undefined ? null : JSON.stringify(task.checks),
        task.checkRun === undefined ? null : JSON.stringify(task.checkRun),
        countsColumn(counts),
      ],
    });
  }

  /** Save what is counted on a task that is otherwise as it was. */
  async saveCounts(
    projectId: ProjectId,
    taskId: string,
    counts: LoopCounts | undefined
  ): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE tasks SET loop_counts = ? WHERE project_id = ? AND id = ?',
      args: [countsColumn(counts), projectId, taskId],
    });
  }

  /** What is counted on a project's tasks, by task id. */
  async loopCounts(projectId: ProjectId): Promise<Map<string, LoopCounts>> {
    const result = await this.db.execute({
      sql: `SELECT id, loop_counts FROM tasks
            WHERE project_id = ? AND loop_counts IS NOT NULL`,
      args: [projectId],
    });
    return new Map(
      result.rows.map(row => [
        str(row, 'id'),
        json<LoopCounts>(row, 'loop_counts')!,
      ])
    );
  }

  /** Forget the hand-backs of all of a project's tasks. */
  async forgetHandBacks(projectId: ProjectId): Promise<void> {
    await this.db.execute({
      sql: `UPDATE tasks SET loop_counts = json_remove(loop_counts, '$.handedBack')
            WHERE project_id = ? AND loop_counts IS NOT NULL`,
      args: [projectId],
    });
  }

  /** A project's tasks, in the order they were made. */
  async list(projectId: ProjectId): Promise<TaskRecord[]> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM tasks WHERE project_id = ? ORDER BY number',
      args: [projectId],
    });
    return result.rows.map(toTask);
  }

  /** Unfinished tasks of a worker, in any project. */
  async openOf(workerId: string): Promise<TaskRecord[]> {
    const result = await this.db.execute({
      sql: `SELECT * FROM tasks WHERE owner_worker_id = ?
              AND status NOT IN ('done', 'cancelled')
            ORDER BY project_id, number`,
      args: [workerId],
    });
    return result.rows.map(toTask);
  }

  /** When the project's board last changed. */
  async lastChange(projectId: ProjectId): Promise<string | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT MAX(updated_at) AS at FROM tasks WHERE project_id = ?',
      args: [projectId],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : optStr(row, 'at');
  }
}

function countsColumn(counts: LoopCounts | undefined): string | null {
  return counts === undefined ? null : JSON.stringify(counts);
}

function toTask(row: Row): TaskRecord {
  return {
    id: str(row, 'id'),
    projectId: str(row, 'project_id'),
    workstream: optStr(row, 'workstream'),
    title: str(row, 'title'),
    description: str(row, 'description_md'),
    owner: optStr(row, 'owner_worker_id'),
    status: str(row, 'status') as TaskStatus,
    dependsOn: json<string[]>(row, 'depends_on') ?? [],
    definitionOfDone: str(row, 'definition_of_done'),
    note: optStr(row, 'note'),
    noteBy: optStr(row, 'note_by'),
    checks: json<string[]>(row, 'checks'),
    checkRun: json<CheckRun>(row, 'check_run'),
    messageId: optStr(row, 'message_id'),
    createdBy: str(row, 'created_by'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
}
