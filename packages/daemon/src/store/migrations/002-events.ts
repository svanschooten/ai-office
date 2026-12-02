import type { Migration } from './index';

/**
 * The append-only event log. Each row's hash covers the previous row's hash,
 * so editing or removing a row breaks the chain (ADR-005).
 */
export const migration002: Migration = {
  version: 2,
  name: 'events',
  statements: [
    `CREATE TABLE events (
      seq INTEGER PRIMARY KEY,
      ts TEXT NOT NULL,
      type TEXT NOT NULL,
      actor TEXT NOT NULL,
      project_id TEXT,
      worker_id TEXT,
      data TEXT NOT NULL,
      prev_hash TEXT NOT NULL,
      hash TEXT NOT NULL
    )`,
    `CREATE INDEX events_type ON events(type, seq)`,
    `CREATE INDEX events_project ON events(project_id, seq)`,
    `CREATE INDEX events_worker ON events(worker_id, seq)`,
  ],
};
