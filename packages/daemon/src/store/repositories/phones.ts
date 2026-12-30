import type { Executor } from '../database';
import { str } from './rows';

/** A browser that is told while the web UI is closed. */
export interface StoredPhone {
  id: string;
  /** The browser session it was turned on in, and ends with. */
  sessionId: string;
  /** Where its push service takes what is for it. Never shown or logged. */
  endpoint: string;
  p256dh: string;
  auth: string;
  createdAt: string;
}

export class PhoneRepository {
  constructor(private readonly db: Executor) {}

  /** In place of what the same session, or the same browser, had. */
  async put(phone: StoredPhone): Promise<void> {
    await this.db.execute({
      sql: 'DELETE FROM phones WHERE session_id = ? OR endpoint = ?',
      args: [phone.sessionId, phone.endpoint],
    });
    await this.db.execute({
      sql: `INSERT INTO phones (id, session_id, endpoint, p256dh, auth, created_at)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [
        phone.id,
        phone.sessionId,
        phone.endpoint,
        phone.p256dh,
        phone.auth,
        phone.createdAt,
      ],
    });
  }

  /** The oldest first. */
  async list(): Promise<StoredPhone[]> {
    const { rows } = await this.db.execute(
      'SELECT * FROM phones ORDER BY created_at, id'
    );
    return rows.map(row => ({
      id: str(row, 'id'),
      sessionId: str(row, 'session_id'),
      endpoint: str(row, 'endpoint'),
      p256dh: str(row, 'p256dh'),
      auth: str(row, 'auth'),
      createdAt: str(row, 'created_at'),
    }));
  }

  /** Returns false when there is none with this id. */
  async delete(id: string): Promise<boolean> {
    const { rowsAffected } = await this.db.execute({
      sql: 'DELETE FROM phones WHERE id = ?',
      args: [id],
    });
    return rowsAffected > 0;
  }
}
