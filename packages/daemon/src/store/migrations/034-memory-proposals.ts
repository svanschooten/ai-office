import type { Migration } from './index';

/** Facts the office proposes, from what the user typed (ADR-034). */
export const migration034: Migration = {
  version: 34,
  name: 'memory-proposals',
  statements: [
    // Until facts are drafted from them; the project's own records stay
    `CREATE TABLE user_words (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      text TEXT NOT NULL
    )`,
    // Those that wait: an answer to one erases it. They outlive their project
    `CREATE TABLE memory_proposals (
      number INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      said TEXT NOT NULL,
      project_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
  ],
};
