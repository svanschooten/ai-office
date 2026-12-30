import type { Row } from '@libsql/client';
import type {
  IgnoreChanges,
  LeftOut,
  SavePoint,
  SavePointReason,
} from '@svanschooten/ai-office-core/save-points';
import type { ProjectId } from '@svanschooten/ai-office-core/types';
import type { Executor } from '../database';
import { json, optStr, str } from './rows';
import type { TaskRecord } from './tasks';

/** What a task was at a save point. */
export type TaskAt = Pick<
  TaskRecord,
  'id' | 'status' | 'note' | 'noteBy' | 'checkRun'
>;

/** A save point with what only the office needs of it. */
export interface SavePointRecord extends SavePoint {
  number: number;
  /** The files, in the project's repository of save points. */
  tree?: string | undefined;
  /** Their permissions and what was left out, in the same place. */
  modes?: string | undefined;
  board: TaskAt[];
}

export class SavePointRepository {
  constructor(private readonly db: Executor) {}

  async nextNumber(projectId: ProjectId): Promise<number> {
    const result = await this.db.execute({
      sql: 'SELECT COALESCE(MAX(number), 0) + 1 AS n FROM save_points WHERE project_id = ?',
      args: [projectId],
    });
    return Number(result.rows[0]!['n']);
  }

  async add(point: SavePointRecord): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO save_points (project_id, number, created_at, reason,
              task_id, checkpoint, restored, tree, modes, files, left_out, left_out_count, board,
              error, ignored)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        point.projectId,
        point.number,
        point.createdAt,
        point.reason,
        point.taskId ?? null,
        point.checkpoint ?? null,
        point.restored ?? null,
        point.tree ?? null,
        point.modes ?? null,
        point.files,
        JSON.stringify(point.leftOut),
        point.leftOutCount,
        JSON.stringify(point.board),
        point.error ?? null,
        point.ignored === undefined ? null : JSON.stringify(point.ignored),
      ],
    });
  }

  /** A project's save points, oldest first. */
  async list(projectId: ProjectId): Promise<SavePointRecord[]> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM save_points WHERE project_id = ? ORDER BY number',
      args: [projectId],
    });
    return result.rows.map(toRecord);
  }

  async remove(projectId: ProjectId, number: number): Promise<void> {
    await this.db.execute({
      sql: 'DELETE FROM save_points WHERE project_id = ? AND number = ?',
      args: [projectId, number],
    });
  }
}

function toRecord(row: Row): SavePointRecord {
  const number = Number(row['number']);
  return {
    id: `S${number}`,
    number,
    projectId: str(row, 'project_id'),
    createdAt: str(row, 'created_at'),
    reason: str(row, 'reason') as SavePointReason,
    taskId: optStr(row, 'task_id'),
    checkpoint: optStr(row, 'checkpoint'),
    restored: optStr(row, 'restored'),
    tree: optStr(row, 'tree'),
    modes: optStr(row, 'modes'),
    files: Number(row['files']),
    leftOut: json<LeftOut[]>(row, 'left_out') ?? [],
    leftOutCount: Number(row['left_out_count']),
    board: json<TaskAt[]>(row, 'board') ?? [],
    error: optStr(row, 'error'),
    ignored: json<IgnoreChanges>(row, 'ignored') ?? undefined,
  };
}
