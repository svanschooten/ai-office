import type { Migration } from './index';

/**
 * Playbook versions (ADR-023): the content of every playbook a worker was
 * hired with, so it keeps reading that one until it is reloaded.
 */
export const migration019: Migration = {
  version: 19,
  name: 'playbook-versions',
  statements: [
    `CREATE TABLE playbook_versions (
      version TEXT PRIMARY KEY,
      playbook_id TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
  ],
};
