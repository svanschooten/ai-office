import type { Migration } from './index';

/**
 * Template versions (ticket 042): the content of every position template a
 * worker was hired from, so it keeps working from it.
 */
export const migration010: Migration = {
  version: 10,
  name: 'template-versions',
  statements: [
    `CREATE TABLE template_versions (
      version TEXT PRIMARY KEY,
      position_id TEXT NOT NULL,
      config TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
  ],
};
