import type { Playbook } from '@svanschooten/ai-office-core/config/playbooks';
import type { Executor } from '../database';
import { json, now } from './rows';

/** The playbooks workers are pinned to, by content hash (ADR-023). */
export class PlaybookVersionRepository {
  constructor(private readonly db: Executor) {}

  async save(version: string, playbook: Playbook): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO playbook_versions (version, playbook_id, content,
              created_at)
            VALUES (?, ?, ?, ?) ON CONFLICT(version) DO NOTHING`,
      args: [version, playbook.id, JSON.stringify(playbook), now()],
    });
  }

  async get(version: string): Promise<Playbook | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT content FROM playbook_versions WHERE version = ?',
      args: [version],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : json<Playbook>(row, 'content');
  }
}
