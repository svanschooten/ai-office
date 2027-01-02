import type { Migration } from './index';

/**
 * The photos and files the user sends (design/PHOTOS.md). Without a project,
 * one waits in the office's folder to be sent.
 */
export const migration042: Migration = {
  version: 42,
  name: 'attachments',
  statements: [
    `CREATE TABLE attachments (
      id TEXT PRIMARY KEY,
      token_id TEXT NOT NULL,
      project_id TEXT,
      folder TEXT,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      copy_name TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX attachments_of_project ON attachments(project_id)`,
  ],
};
