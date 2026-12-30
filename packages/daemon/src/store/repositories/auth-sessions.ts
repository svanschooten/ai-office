import type { Row } from '@libsql/client';
import type { BrowserSession } from '@svanschooten/ai-office-core/auth';
import type { Executor } from '../database';
import { optStr, str } from './rows';

/** Browser sessions. One that ended is deleted: the event log has its trail. */
export class AuthSessionRepository {
  constructor(private readonly db: Executor) {}

  async insert(session: BrowserSession): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO auth_sessions (id, hash, token_id, client, remembered,
              on_computer, created_at, last_used_at, expires_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        session.id,
        session.hash,
        session.tokenId,
        session.client ?? null,
        session.remembered ? 1 : 0,
        session.onComputer ? 1 : 0,
        session.createdAt,
        session.lastUsedAt,
        session.expiresAt,
      ],
    });
  }

  async get(id: string): Promise<BrowserSession | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM auth_sessions WHERE id = ?',
      args: [id],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : toSession(row);
  }

  /** Every session, oldest first. */
  async list(): Promise<BrowserSession[]> {
    const result = await this.db.execute(
      'SELECT * FROM auth_sessions ORDER BY created_at, id'
    );
    return result.rows.map(toSession);
  }

  /** The session with this hash; `hash` is unique, and indexed. */
  async findByHash(hash: string): Promise<BrowserSession | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM auth_sessions WHERE hash = ?',
      args: [hash],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : toSession(row);
  }

  async used(id: string, at: string, expiresAt: string): Promise<void> {
    await this.db.execute({
      sql: `UPDATE auth_sessions SET last_used_at = ?, expires_at = ?
            WHERE id = ?`,
      args: [at, expiresAt, id],
    });
  }

  async setOnComputer(id: string, onComputer: boolean): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE auth_sessions SET on_computer = ? WHERE id = ?',
      args: [onComputer ? 1 : 0, id],
    });
  }

  /** Returns false when there is no such session. */
  async delete(id: string): Promise<boolean> {
    const result = await this.db.execute({
      sql: 'DELETE FROM auth_sessions WHERE id = ?',
      args: [id],
    });
    return result.rowsAffected > 0;
  }

  async deleteByHash(hash: string): Promise<void> {
    await this.db.execute({
      sql: 'DELETE FROM auth_sessions WHERE hash = ?',
      args: [hash],
    });
  }

  /** Forget those that expired by `at`. */
  async deleteExpired(at: string): Promise<void> {
    await this.db.execute({
      sql: 'DELETE FROM auth_sessions WHERE expires_at <= ?',
      args: [at],
    });
  }

  /** End all but the token's `keep` newest. */
  async deleteOldest(tokenId: string, keep: number): Promise<void> {
    await this.db.execute({
      sql: `DELETE FROM auth_sessions WHERE token_id = ? AND id NOT IN (
              SELECT id FROM auth_sessions WHERE token_id = ?
              ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
      args: [tokenId, tokenId, keep],
    });
  }
}

function toSession(row: Row): BrowserSession {
  return {
    id: str(row, 'id'),
    hash: str(row, 'hash'),
    tokenId: str(row, 'token_id'),
    client: optStr(row, 'client'),
    remembered: Number(row['remembered']) === 1,
    onComputer: Number(row['on_computer']) === 1,
    createdAt: str(row, 'created_at'),
    lastUsedAt: str(row, 'last_used_at'),
    expiresAt: str(row, 'expires_at'),
  };
}
