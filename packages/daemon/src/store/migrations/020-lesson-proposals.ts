import type { Migration } from './index';

/**
 * Lessons from reviews (ADR-025): what reviews found wrong with a task, kept
 * until lessons are drafted from it, and the drafts that wait for the user.
 * A project says for itself whether they are drafted; the office's setting
 * holds when it says nothing.
 */
export const migration020: Migration = {
  version: 20,
  name: 'lesson-proposals',
  statements: [
    'ALTER TABLE projects ADD COLUMN draft_lessons INTEGER',
    `CREATE TABLE task_reviews (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      task_id TEXT NOT NULL,
      position TEXT NOT NULL,
      check_id TEXT,
      note TEXT NOT NULL,
      drafted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`,
    'CREATE INDEX task_reviews_project ON task_reviews (project_id, drafted)',
    `CREATE TABLE lesson_proposals (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      position TEXT NOT NULL,
      text TEXT NOT NULL,
      task_id TEXT NOT NULL,
      review TEXT NOT NULL,
      replaces TEXT,
      similar TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    'CREATE INDEX lesson_proposals_status ON lesson_proposals (status, project_id)',
  ],
};
