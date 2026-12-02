import type { Migration } from './index';

/**
 * Project managers (ticket 040): a team's workstreams, and the staff the
 * CEO proposes to the user once a project has a team.
 */
export const migration009: Migration = {
  version: 9,
  name: 'project-managers',
  statements: [
    `ALTER TABLE teams ADD COLUMN workstreams TEXT`,
    `CREATE TABLE staff_requests (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      position_id TEXT NOT NULL,
      count INTEGER NOT NULL,
      reason TEXT NOT NULL,
      requested_by TEXT NOT NULL,
      replaces TEXT,
      lead INTEGER NOT NULL DEFAULT 0,
      workstream TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE INDEX staff_requests_project ON staff_requests (project_id, status)`,
  ],
};
