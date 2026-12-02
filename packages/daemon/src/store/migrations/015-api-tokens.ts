import type { Migration } from './index';

/** API access tokens (ticket 051); only their hashes are stored. */
export const migration015: Migration = {
  version: 15,
  name: 'api-tokens',
  statements: [
    `CREATE TABLE api_tokens (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      hash TEXT NOT NULL UNIQUE,
      scopes TEXT NOT NULL,
      bootstrap INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      expires_at TEXT,
      revoked_at TEXT
    )`,
  ],
};
