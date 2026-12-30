import type { Migration } from './index';

/** What a project's files and tasks were at a moment (ADR-029). */
export const migration025: Migration = {
  version: 25,
  name: 'save-points',
  statements: [
    `CREATE TABLE save_points (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      number INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      reason TEXT NOT NULL,
      task_id TEXT,
      restored TEXT,
      tree TEXT,
      modes TEXT,
      files INTEGER NOT NULL DEFAULT 0,
      left_out TEXT NOT NULL DEFAULT '[]',
      left_out_count INTEGER NOT NULL DEFAULT 0,
      board TEXT NOT NULL DEFAULT '[]',
      error TEXT,
      PRIMARY KEY (project_id, number)
    )`,
  ],
};
