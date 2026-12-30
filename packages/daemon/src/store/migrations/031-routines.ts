import type { Migration } from './index';

/** Small jobs and projects at set times, and their runs (ADR-032). */
export const migration031: Migration = {
  version: 31,
  name: 'routines',
  statements: [
    `CREATE TABLE routines (
      number INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      description TEXT NOT NULL,
      root_directory TEXT NOT NULL,
      schedule TEXT NOT NULL,
      budget TEXT,
      position TEXT,
      backend TEXT,
      model TEXT,
      status TEXT NOT NULL,
      failures INTEGER NOT NULL DEFAULT 0,
      next_at TEXT,
      office_files TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE routine_runs (
      routine INTEGER NOT NULL REFERENCES routines(number) ON DELETE CASCADE,
      number INTEGER NOT NULL,
      due_at TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      outcome TEXT NOT NULL,
      project_id TEXT,
      note TEXT,
      tokens INTEGER NOT NULL DEFAULT 0,
      cost REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (routine, number)
    )`,
  ],
};
