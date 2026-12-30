import type { Row } from '@libsql/client';
import type { MemoryFact } from '@svanschooten/ai-office-core/memory';
import type { Database } from '../database';
import { now, str } from './rows';

/** `M12` is 12; anything else is no fact's. */
const numberOf = (id: string) =>
  /^M[1-9]\d{0,14}$/.test(id) ? Number(id.slice(1)) : -1;

/** What is removed or replaced here is gone from the file as well. */
export class MemoryRepository {
  constructor(private readonly db: Pick<Database, 'execute' | 'erasing'>) {}

  async list(): Promise<MemoryFact[]> {
    const result = await this.db.execute(
      'SELECT * FROM memory_facts ORDER BY number'
    );
    return result.rows.map(toFact);
  }

  /** Undefined when there are `max` already. */
  async add(text: string, max: number): Promise<MemoryFact | undefined> {
    const at = now();
    // One statement, so two at once can't both take the last place
    const result = await this.db.erasing(tx =>
      tx.execute({
        sql: `INSERT INTO memory_facts (text, created_at, updated_at)
            SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM memory_facts) < ?
            RETURNING *`,
        args: [text, at, at, max],
      })
    );
    const row = result.rows[0];
    return row === undefined ? undefined : toFact(row);
  }

  async edit(id: string, text: string): Promise<MemoryFact | undefined> {
    const result = await this.db.erasing(tx =>
      tx.execute({
        sql: `UPDATE memory_facts SET text = ?, updated_at = ?
            WHERE number = ? RETURNING *`,
        args: [text, now(), numberOf(id)],
      })
    );
    const row = result.rows[0];
    return row === undefined ? undefined : toFact(row);
  }

  async remove(id: string): Promise<boolean> {
    const result = await this.db.erasing(tx =>
      tx.execute({
        sql: 'DELETE FROM memory_facts WHERE number = ?',
        args: [numberOf(id)],
      })
    );
    return result.rowsAffected > 0;
  }
}

function toFact(row: Row): MemoryFact {
  return {
    id: `M${Number(row['number'])}`,
    text: str(row, 'text'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
}
