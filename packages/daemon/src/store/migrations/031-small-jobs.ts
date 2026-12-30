import type { Migration } from './index';

/** Which projects are small jobs (ADR-031). */
export const migration031: Migration = {
  version: 31,
  name: 'small-jobs',
  statements: ['ALTER TABLE projects ADD COLUMN kind TEXT'],
};
