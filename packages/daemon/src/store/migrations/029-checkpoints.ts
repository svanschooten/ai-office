import type { Migration } from '.';

/** Moments the user wants to look at before the work goes on (ADR-030). */
export const migration029: Migration = {
  version: 29,
  name: 'checkpoints',
  statements: [
    `CREATE TABLE checkpoints (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      number INTEGER NOT NULL,
      kind TEXT NOT NULL,
      text TEXT NOT NULL,
      amount REAL,
      approval INTEGER NOT NULL,
      status TEXT NOT NULL,
      after_tasks TEXT NOT NULL DEFAULT '[]',
      meanwhile TEXT NOT NULL DEFAULT '[]',
      early INTEGER NOT NULL DEFAULT 0,
      comes_after TEXT,
      rounds INTEGER NOT NULL DEFAULT 0,
      save_point TEXT,
      since TEXT,
      created_at TEXT NOT NULL,
      reached_at TEXT,
      answered_at TEXT,
      dropped INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (project_id, number)
    )`,
    'ALTER TABLE save_points ADD COLUMN checkpoint TEXT',
  ],
};
