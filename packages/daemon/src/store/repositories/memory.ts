import type { Row } from '@libsql/client';
import type {
  MemoryFact,
  MemoryProposal,
} from '@svanschooten/ai-office-core/memory';
import type { ProjectId } from '@svanschooten/ai-office-core/types';
import type { Database, Executor } from '../database';
import { now, str } from './rows';

/** `M12`, or `P12` of a proposal, is 12; anything else is none's. */
const numberOf = (id: string, letter: 'M' | 'P' = 'M') =>
  id.startsWith(letter) && /^.[1-9]\d{0,14}$/.test(id)
    ? Number(id.slice(1))
    : -1;

/** Something the user typed for a project. */
export interface UserWords {
  seq: number;
  text: string;
}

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
  add(text: string, max: number): Promise<MemoryFact | undefined> {
    return this.db.erasing(tx => insertFact(tx, text, max));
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

  /** Keep what the user typed, until facts are drafted from it. */
  async hear(projectId: ProjectId, text: string): Promise<void> {
    await this.db.erasing(tx =>
      tx.execute({
        sql: 'INSERT INTO user_words (project_id, text) VALUES (?, ?)',
        args: [projectId, text],
      })
    );
  }

  /** What the user typed for a project, oldest first. */
  async words(projectId: ProjectId): Promise<UserWords[]> {
    const result = await this.db.execute({
      sql: 'SELECT seq, text FROM user_words WHERE project_id = ? ORDER BY seq',
      args: [projectId],
    });
    return result.rows.map(row => ({
      seq: Number(row['seq']),
      text: str(row, 'text'),
    }));
  }

  /**
   * Erase what the user typed: all of it, that for one project, or for those
   * that are called off or left out of the memory.
   */
  async forgetWords(
    which: 'all' | 'left out' | { projectId: ProjectId }
  ): Promise<void> {
    const where =
      which === 'all'
        ? ''
        : which === 'left out'
          ? ` WHERE project_id IN (SELECT id FROM projects
              WHERE status IN ('cancelled', 'archived') OR without_memory = 1)`
          : ' WHERE project_id = ?';
    const args = typeof which === 'string' ? [] : [which.projectId];
    const found = await this.db.execute({
      sql: `SELECT 1 FROM user_words${where} LIMIT 1`,
      args,
    });
    if (found.rows.length === 0) return;
    await this.db.erasing(tx =>
      tx.execute({ sql: `DELETE FROM user_words${where}`, args })
    );
  }

  /**
   * Save what was drafted from a project's words up to `lastSeq`, and erase
   * those: both or neither, so a retry drafts nothing twice.
   */
  propose(
    projectId: ProjectId,
    lastSeq: number,
    drafts: readonly Pick<MemoryProposal, 'text' | 'said'>[]
  ): Promise<MemoryProposal[]> {
    return this.db.erasing(async tx => {
      const saved: MemoryProposal[] = [];
      for (const { text, said } of drafts) {
        const result = await tx.execute({
          sql: `INSERT INTO memory_proposals (text, said, project_id, created_at)
                VALUES (?, ?, ?, ?) RETURNING *`,
          args: [text, said, projectId, now()],
        });
        saved.push(...result.rows.map(toProposal));
      }
      await tx.execute({
        sql: 'DELETE FROM user_words WHERE project_id = ? AND seq <= ?',
        args: [projectId, lastSeq],
      });
      return saved;
    });
  }

  /** Those that wait for the user, oldest first. */
  async proposals(): Promise<MemoryProposal[]> {
    const result = await this.db.execute(
      'SELECT * FROM memory_proposals ORDER BY number'
    );
    return result.rows.map(toProposal);
  }

  /**
   * Make a proposal a fact. Undefined when it waits no longer, `full` when
   * there are `max` facts already, and then it still waits.
   */
  approve(
    id: string,
    text: string,
    max: number
  ): Promise<MemoryFact | 'full' | undefined> {
    return this.db.erasing(async tx => {
      const args = [numberOf(id, 'P')];
      const found = await tx.execute({
        sql: 'SELECT 1 FROM memory_proposals WHERE number = ?',
        args,
      });
      if (found.rows.length === 0) return undefined;
      const fact = await insertFact(tx, text, max);
      if (fact === undefined) return 'full';
      await tx.execute({
        sql: 'DELETE FROM memory_proposals WHERE number = ?',
        args,
      });
      return fact;
    });
  }

  /** False when it waits no longer. */
  async reject(id: string): Promise<boolean> {
    const result = await this.db.erasing(tx =>
      tx.execute({
        sql: 'DELETE FROM memory_proposals WHERE number = ?',
        args: [numberOf(id, 'P')],
      })
    );
    return result.rowsAffected > 0;
  }
}

async function insertFact(
  tx: Executor,
  text: string,
  max: number
): Promise<MemoryFact | undefined> {
  const at = now();
  const result = await tx.execute({
    sql: `INSERT INTO memory_facts (text, created_at, updated_at)
          SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM memory_facts) < ?
          RETURNING *`,
    args: [text, at, at, max],
  });
  const row = result.rows[0];
  return row === undefined ? undefined : toFact(row);
}

function toProposal(row: Row): MemoryProposal {
  return {
    id: `P${Number(row['number'])}`,
    text: str(row, 'text'),
    said: str(row, 'said'),
    projectId: str(row, 'project_id'),
    createdAt: str(row, 'created_at'),
  };
}

function toFact(row: Row): MemoryFact {
  return {
    id: `M${Number(row['number'])}`,
    text: str(row, 'text'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
}
