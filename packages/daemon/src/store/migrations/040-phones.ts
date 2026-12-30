import type { Migration } from './index';

/** Where to send notifications while the web UI is closed; gone with the sign-in (ADR-039). */
export const migration040: Migration = {
  version: 40,
  name: 'phones',
  statements: [
    `CREATE TABLE phones (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL UNIQUE REFERENCES auth_sessions(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
  ],
};
