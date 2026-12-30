import type { Migration } from './index';

/** Which projects are small jobs (ADR-031). */
export const migration030: Migration = {
  version: 30,
  name: 'small-jobs',
  statements: ['ALTER TABLE projects ADD COLUMN kind TEXT'],
};
