import type { Migration } from './index';

/** The commits the office made in the user's own git (ADR-035). */
export const migration035: Migration = {
  version: 35,
  name: 'own-git',
  statements: [
    // `began_at` is the commit its branch started from
    `CREATE TABLE project_commits (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      number INTEGER NOT NULL,
      commit_id TEXT NOT NULL,
      branch TEXT NOT NULL,
      began_at TEXT,
      title TEXT NOT NULL,
      files INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      pushed_to TEXT,
      pushed_at TEXT,
      PRIMARY KEY (project_id, number)
    )`,
    // Set to 1 for a project whose commits have no sign-off
    'ALTER TABLE projects ADD COLUMN without_sign_off INTEGER NOT NULL DEFAULT 0',
  ],
};
