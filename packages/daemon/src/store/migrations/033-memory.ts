import type { Migration } from './index';

/** What the office remembers of the user (ADR-034). */
export const migration033: Migration = {
  version: 33,
  name: 'memory',
  statements: [
    `CREATE TABLE memory_facts (
      number INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    // Set to 1 for a project that is left out of it
    'ALTER TABLE projects ADD COLUMN without_memory INTEGER NOT NULL DEFAULT 0',
  ],
};
