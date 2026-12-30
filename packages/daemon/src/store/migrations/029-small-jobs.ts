import type { Migration } from './index';

/** Which projects are small jobs (ADR-031). */
export const migration029: Migration = {
  version: 29,
  name: 'small-jobs',
  statements: ['ALTER TABLE projects ADD COLUMN kind TEXT'],
};
