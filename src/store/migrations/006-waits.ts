import type { Migration } from './index';

/**
 * Asynchronous asks (ticket 034): a worker that asks a question ends its
 * turn and waits for the reply. The wait survives a restart.
 */
export const migration006: Migration = {
  version: 6,
  name: 'waits',
  statements: [
    `CREATE TABLE waits (
      request_id TEXT PRIMARY KEY,
      agent TEXT NOT NULL,
      peer TEXT NOT NULL,
      task_id TEXT,
      timeout_id TEXT,
      deadline TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX waits_agent ON waits(agent)`,
    `ALTER TABLE workers ADD COLUMN wait_reason TEXT`,
  ],
};
