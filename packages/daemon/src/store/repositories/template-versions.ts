import type { PositionConfig } from '@svanschooten/ai-office-core/config/positions';
import type { Executor } from '../database';
import { json, now } from './rows';

/** The position templates workers are pinned to, by content hash. */
export class TemplateVersionRepository {
  constructor(private readonly db: Executor) {}

  async save(version: string, config: PositionConfig): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO template_versions (version, position_id, config,
              created_at)
            VALUES (?, ?, ?, ?) ON CONFLICT(version) DO NOTHING`,
      args: [version, config.id, JSON.stringify(config), now()],
    });
  }

  async get(version: string): Promise<PositionConfig | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT config FROM template_versions WHERE version = ?',
      args: [version],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : json<PositionConfig>(row, 'config');
  }
}
