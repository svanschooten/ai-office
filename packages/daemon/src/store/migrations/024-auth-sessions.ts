import type { Migration } from './index';

/** Browser sessions, so that a restart ends none; only their hashes are stored. */
export const migration024: Migration = {
  version: 24,
  name: 'auth-sessions',
  statements: [
    `CREATE TABLE auth_sessions (
      id TEXT PRIMARY KEY,
      hash TEXT NOT NULL UNIQUE,
      token_id TEXT NOT NULL REFERENCES api_tokens(id) ON DELETE CASCADE,
      client TEXT,
      remembered INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      last_used_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )`,
    'CREATE INDEX idx_auth_sessions_token ON auth_sessions (token_id, created_at)',
  ],
};
