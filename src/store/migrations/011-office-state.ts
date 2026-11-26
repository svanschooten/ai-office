import type { Migration } from './index';

/**
 * Lifecycle persistence (ticket 044): facts about the office itself, such as
 * whether it is running, so a crash can be told from a clean stop.
 */
export const migration011: Migration = {
  version: 11,
  name: 'office-state',
  statements: [
    `CREATE TABLE office_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
  ],
};
