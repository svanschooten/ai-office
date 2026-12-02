import type { Migration } from './index';

/**
 * Usage and budgets (ticket 032): one row per model call, and a project's
 * budget and why it was paused. Usage rows outlive their project, so daily
 * totals stay right.
 */
export const migration008: Migration = {
  version: 8,
  name: 'usage',
  statements: [
    `CREATE TABLE usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      backend TEXT NOT NULL,
      model TEXT NOT NULL,
      worker_id TEXT,
      project_id TEXT,
      turn_id TEXT,
      steps INTEGER NOT NULL,
      input_tokens INTEGER NOT NULL,
      output_tokens INTEGER NOT NULL,
      cached_tokens INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      cost REAL,
      ok INTEGER NOT NULL
    )`,
    `CREATE INDEX usage_project ON usage (project_id, worker_id)`,
    `CREATE INDEX usage_ts ON usage (ts)`,
    `ALTER TABLE projects ADD COLUMN budget TEXT`,
    `ALTER TABLE projects ADD COLUMN pause_reason TEXT`,
  ],
};
