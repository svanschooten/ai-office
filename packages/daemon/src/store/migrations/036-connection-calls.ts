import type { Migration } from './index';

/** Calls that wait for the user, and which tools ask (ADR-033). */
export const migration036: Migration = {
  version: 36,
  name: 'connection calls',
  statements: [
    // NULL: as its claim says; a tool that doesn't say it reads asks
    `ALTER TABLE connection_tools ADD COLUMN ask INTEGER`,
    `CREATE TABLE connection_calls (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      worker_id TEXT NOT NULL,
      worker_name TEXT NOT NULL,
      task_id TEXT,
      connection TEXT NOT NULL,
      tool TEXT NOT NULL,
      version TEXT NOT NULL,
      arguments TEXT NOT NULL,
      state TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE INDEX connection_calls_by_state ON connection_calls(state, worker_id)`,
  ],
};
