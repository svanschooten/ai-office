import type { Executor } from '../database';
import { now, optStr, str } from './rows';

export interface QuestionRecord {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  projectId?: string | undefined;
  createdAt: string;
}

/** Questions for the user (legacy; replaced by messages in ticket 023). */
export class QuestionRepository {
  constructor(private readonly db: Executor) {}

  async add(q: Omit<QuestionRecord, 'createdAt'>): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO questions (id, sender_id, sender_name, text, project_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [
        q.id,
        q.senderId,
        q.senderName,
        q.text,
        q.projectId ?? null,
        now(),
      ],
    });
  }

  /** Newest first. */
  async list(): Promise<QuestionRecord[]> {
    const result = await this.db.execute(
      'SELECT * FROM questions ORDER BY created_at DESC, rowid DESC'
    );
    return result.rows.map(row => ({
      id: str(row, 'id'),
      senderId: str(row, 'sender_id'),
      senderName: str(row, 'sender_name'),
      text: str(row, 'text'),
      projectId: optStr(row, 'project_id'),
      createdAt: str(row, 'created_at'),
    }));
  }

  async delete(id: string): Promise<void> {
    await this.db.execute({
      sql: 'DELETE FROM questions WHERE id = ?',
      args: [id],
    });
  }
}
