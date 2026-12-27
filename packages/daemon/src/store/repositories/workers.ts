import type { Row } from '@libsql/client';
import { z } from 'zod';
import type {
  WorkerState,
  WorkerStatus,
} from '@svanschooten/ai-office-core/types';
import type { WorkerSchema } from '@svanschooten/ai-office-core/config/schemas';
import type { Executor } from '../database';
import { now, optStr, str } from './rows';

export type WorkerConfig = z.infer<typeof WorkerSchema>;

export interface WorkerRecord extends WorkerState {
  config: WorkerConfig;
}

/** Hired workers: their config and current state. */
export class WorkerRepository {
  constructor(private readonly db: Executor) {}

  /** Insert a worker, or replace its config. */
  async saveConfig(config: WorkerConfig, status?: WorkerStatus): Promise<void> {
    const ts = now();
    await this.db.execute({
      sql: `INSERT INTO workers (id, name, position, team_id, project_id, status,
              config, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name,
              position = excluded.position,
              team_id = excluded.team_id,
              project_id = excluded.project_id,
              config = excluded.config,
              updated_at = excluded.updated_at`,
      args: [
        config.id,
        config.name,
        config.position,
        config.team ?? null,
        config.current_project ?? null,
        status ?? 'hired',
        JSON.stringify(config),
        ts,
        ts,
      ],
    });
  }

  /** Update part of a worker's state. */
  async updateState(
    id: string,
    state: Partial<Omit<WorkerState, 'id' | 'updatedAt'>>
  ): Promise<void> {
    const sets: string[] = [];
    const args: (string | number | null)[] = [];
    if (state.status !== undefined) {
      sets.push('status = ?');
      args.push(state.status);
    }
    if (state.currentProject !== undefined) {
      sets.push('project_id = ?');
      args.push(state.currentProject);
    }
    if (state.awaitingInput !== undefined) {
      sets.push('awaiting_input = ?');
      args.push(state.awaitingInput ? 1 : 0);
    }
    if (state.lastQuestion !== undefined) {
      sets.push('last_question = ?');
      args.push(state.lastQuestion);
    }
    if (state.waitReason !== undefined) {
      sets.push('wait_reason = ?');
      args.push(state.waitReason);
    }
    if (sets.length === 0) return;
    sets.push('updated_at = ?');
    args.push(now(), id);
    await this.db.execute({
      sql: `UPDATE workers SET ${sets.join(', ')} WHERE id = ?`,
      args,
    });
  }

  async get(id: string): Promise<WorkerRecord | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM workers WHERE id = ?',
      args: [id],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : toWorker(row);
  }

  /** Every worker ever hired, oldest first. */
  async list(): Promise<WorkerRecord[]> {
    const result = await this.db.execute(
      'SELECT * FROM workers ORDER BY created_at, id'
    );
    return result.rows.map(toWorker);
  }

  /** Workers that are not terminated, oldest first. */
  async listActive(): Promise<WorkerRecord[]> {
    const result = await this.db.execute(
      "SELECT * FROM workers WHERE status != 'terminated' ORDER BY created_at, id"
    );
    return result.rows.map(toWorker);
  }
}

function toWorker(row: Row): WorkerRecord {
  return {
    id: str(row, 'id'),
    status: str(row, 'status') as WorkerStatus,
    currentProject: optStr(row, 'project_id') ?? null,
    awaitingInput: Number(row['awaiting_input']) === 1,
    lastQuestion: optStr(row, 'last_question') ?? null,
    waitReason: optStr(row, 'wait_reason') ?? null,
    updatedAt: str(row, 'updated_at'),
    config: JSON.parse(str(row, 'config')) as WorkerConfig,
  };
}
