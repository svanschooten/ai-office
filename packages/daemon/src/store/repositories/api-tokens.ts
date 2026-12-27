import type { Row } from '@libsql/client';
import type { ApiToken, Scope } from '@svanschooten/ai-office-core/auth';
import type { Executor } from '../database';
import { json, now, optStr, str, toJson } from './rows';

/** API access tokens. */
export class ApiTokenRepository {
  constructor(private readonly db: Executor) {}

  async insert(token: ApiToken): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO api_tokens (id, name, hash, scopes, bootstrap,
              created_at, expires_at, projects)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        token.id,
        token.name,
        token.hash,
        JSON.stringify(token.scopes),
        token.bootstrap ? 1 : 0,
        token.createdAt,
        token.expiresAt ?? null,
        toJson(token.projects),
      ],
    });
  }

  /** Every token, revoked ones included, oldest first. */
  async list(): Promise<ApiToken[]> {
    const result = await this.db.execute(
      'SELECT * FROM api_tokens ORDER BY created_at, id'
    );
    return result.rows.map(toToken);
  }

  async get(id: string): Promise<ApiToken | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM api_tokens WHERE id = ?',
      args: [id],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : toToken(row);
  }

  /** The token with this hash; `hash` is unique, and indexed. */
  async findByHash(hash: string): Promise<ApiToken | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM api_tokens WHERE hash = ?',
      args: [hash],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : toToken(row);
  }

  /** Returns false when there is no such token, or it was revoked already. */
  async revoke(id: string, at: string = now()): Promise<boolean> {
    const result = await this.db.execute({
      sql: `UPDATE api_tokens SET revoked_at = ?
            WHERE id = ? AND revoked_at IS NULL`,
      args: [at, id],
    });
    return result.rowsAffected > 0;
  }

  async used(id: string, at: string = now()): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE api_tokens SET last_used_at = ? WHERE id = ?',
      args: [at, id],
    });
  }
}

function toToken(row: Row): ApiToken {
  return {
    id: str(row, 'id'),
    name: str(row, 'name'),
    hash: str(row, 'hash'),
    scopes: json<Scope[]>(row, 'scopes') ?? [],
    projects: json<string[]>(row, 'projects'),
    bootstrap: Number(row['bootstrap']) === 1,
    createdAt: str(row, 'created_at'),
    lastUsedAt: optStr(row, 'last_used_at'),
    expiresAt: optStr(row, 'expires_at'),
    revokedAt: optStr(row, 'revoked_at'),
  };
}
