import type { Executor } from '../database';
import { now, str } from './rows';

/** Facts about the office that outlive the process. */
export class OfficeStateRepository {
  constructor(private readonly db: Executor) {}

  async get(key: string): Promise<string | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT value FROM office_state WHERE key = ?',
      args: [key],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : str(row, 'value');
  }

  async set(key: string, value: string): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO office_state (key, value, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET
              value = excluded.value, updated_at = excluded.updated_at`,
      args: [key, value, now()],
    });
  }
}
