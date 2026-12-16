import type { Migration } from './index';

/** The checks a task is judged by, and their last run, as JSON (ADR-022). */
export const migration017: Migration = {
  version: 17,
  name: 'task-checks',
  statements: [
    'ALTER TABLE tasks ADD COLUMN checks TEXT',
    'ALTER TABLE tasks ADD COLUMN check_run TEXT',
  ],
};
