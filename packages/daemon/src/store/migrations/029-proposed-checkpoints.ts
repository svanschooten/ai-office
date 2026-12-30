import type { Migration } from '.';

/** Checkpoints that a plan proposes, and how many it may (ADR-030). */
export const migration029: Migration = {
  version: 29,
  name: 'proposed-checkpoints',
  statements: [
    'ALTER TABLE checkpoints ADD COLUMN reason TEXT',
    'ALTER TABLE projects ADD COLUMN max_checkpoints INTEGER',
  ],
};
