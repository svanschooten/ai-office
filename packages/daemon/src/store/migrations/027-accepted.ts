import type { Migration } from './index';

/** When the user accepted the result of a project. */
export const migration027: Migration = {
  version: 27,
  name: 'accepted',
  statements: ['ALTER TABLE projects ADD COLUMN accepted_at TEXT'],
};
