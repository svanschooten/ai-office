import type { Migration } from './index';

/** Connections, what was agreed to, and what went out (ADR-033). */
export const migration033: Migration = {
  version: 33,
  name: 'connections',
  statements: [
    `CREATE TABLE connections (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      local INTEGER NOT NULL,
      key_env TEXT,
      problem TEXT,
      checked_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    // offered: as the server has it now; agreed: as the user saw it
    `CREATE TABLE connection_tools (
      connection TEXT NOT NULL,
      name TEXT NOT NULL,
      offered TEXT,
      agreed TEXT,
      enabled INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (connection, name)
    )`,
    `CREATE TABLE project_connections (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      connection TEXT NOT NULL,
      positions TEXT,
      PRIMARY KEY (project_id, connection)
    )`,
    // There from the first connection on: what goes out is kept since then
    `CREATE TABLE project_web (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      web INTEGER NOT NULL
    )`,
    `CREATE TABLE outgoing (
      number INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      worker_id TEXT NOT NULL,
      at TEXT NOT NULL,
      kind TEXT NOT NULL,
      target TEXT NOT NULL,
      sent TEXT
    )`,
    // What each run gets; web is 0 for off
    `ALTER TABLE routines ADD COLUMN connections TEXT`,
    `ALTER TABLE routines ADD COLUMN web INTEGER`,
    `CREATE INDEX outgoing_by_project ON outgoing(project_id, number)`,
  ],
};
