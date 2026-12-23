import type { Migration } from './index';

/**
 * What the task board counted to stop loops on a task, as JSON, so that a
 * restart doesn't start counting again. Unset while there is nothing.
 */
export const migration021: Migration = {
  version: 21,
  name: 'task-loop-counts',
  statements: ['ALTER TABLE tasks ADD COLUMN loop_counts TEXT'],
};
