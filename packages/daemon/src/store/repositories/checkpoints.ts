import type { Row } from '@libsql/client';
import type {
  Checkpoint,
  CheckpointKind,
  CheckpointStatus,
} from '@svanschooten/ai-office-core/checkpoints';
import type { ProjectId } from '@svanschooten/ai-office-core/types';
import type { Executor } from '../database';
import { json, optStr, str } from './rows';

export class CheckpointRepository {
  constructor(private readonly db: Executor) {}

  /** The next number of a project; that of a dropped one isn't used again. */
  async nextNumber(projectId: ProjectId): Promise<number> {
    const result = await this.db.execute({
      sql: 'SELECT COALESCE(MAX(number), 0) + 1 AS n FROM checkpoints WHERE project_id = ?',
      args: [projectId],
    });
    return Number(result.rows[0]!['n']);
  }

  /** Insert one, or replace it. */
  async save(checkpoint: Checkpoint): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO checkpoints (project_id, number, kind, text, amount,
              approval, status, after_tasks, meanwhile, rounds, save_point,
              since, created_at, reached_at, answered_at, early,
              comes_after, reason)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(project_id, number) DO UPDATE SET
              text = excluded.text,
              amount = excluded.amount,
              approval = excluded.approval,
              status = excluded.status,
              after_tasks = excluded.after_tasks,
              meanwhile = excluded.meanwhile,
              rounds = excluded.rounds,
              save_point = excluded.save_point,
              since = excluded.since,
              reached_at = excluded.reached_at,
              answered_at = excluded.answered_at,
              early = excluded.early,
              comes_after = excluded.comes_after`,
      args: [
        checkpoint.projectId,
        numberOf(checkpoint.id),
        checkpoint.kind,
        checkpoint.text,
        checkpoint.amount ?? null,
        checkpoint.approval ? 1 : 0,
        checkpoint.status,
        JSON.stringify(checkpoint.after),
        JSON.stringify(checkpoint.meanwhile),
        checkpoint.rounds,
        checkpoint.savePoint ?? null,
        checkpoint.since ?? null,
        checkpoint.createdAt,
        checkpoint.reachedAt ?? null,
        checkpoint.answeredAt ?? null,
        checkpoint.early === true ? 1 : 0,
        checkpoint.comesAfter ?? null,
        checkpoint.reason ?? null,
      ],
    });
  }

  /** Only that: what else changed since it was reached stays. */
  async setSavePoint(
    projectId: ProjectId,
    id: string,
    savePoint: string
  ): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE checkpoints SET save_point = ? WHERE project_id = ? AND number = ?',
      args: [savePoint, projectId, numberOf(id)],
    });
  }

  /** A project's checkpoints in the order they were made, dropped ones not. */
  async list(projectId: ProjectId): Promise<Checkpoint[]> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM checkpoints WHERE project_id = ? AND dropped = 0 ORDER BY number',
      args: [projectId],
    });
    return result.rows.map(toCheckpoint);
  }

  /** Those of all projects that wait for the user. */
  async waiting(): Promise<Checkpoint[]> {
    const result = await this.db.execute(
      "SELECT * FROM checkpoints WHERE status = 'waiting' AND dropped = 0 ORDER BY reached_at"
    );
    return result.rows.map(toCheckpoint);
  }

  async drop(projectId: ProjectId, id: string): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE checkpoints SET dropped = 1 WHERE project_id = ? AND number = ?',
      args: [projectId, numberOf(id)],
    });
  }
}

const numberOf = (id: string) => Number(id.slice(1));

function toCheckpoint(row: Row): Checkpoint {
  const amount = row['amount'];
  return {
    id: `C${Number(row['number'])}`,
    projectId: str(row, 'project_id'),
    kind: str(row, 'kind') as CheckpointKind,
    text: str(row, 'text'),
    amount: amount === null ? undefined : Number(amount),
    approval: Number(row['approval']) === 1,
    status: str(row, 'status') as CheckpointStatus,
    after: json<string[]>(row, 'after_tasks') ?? [],
    meanwhile: json<string[]>(row, 'meanwhile') ?? [],
    early: Number(row['early']) === 1,
    comesAfter: optStr(row, 'comes_after'),
    rounds: Number(row['rounds']),
    savePoint: optStr(row, 'save_point'),
    since: optStr(row, 'since'),
    createdAt: str(row, 'created_at'),
    reachedAt: optStr(row, 'reached_at'),
    answeredAt: optStr(row, 'answered_at'),
    reason: optStr(row, 'reason'),
  };
}
