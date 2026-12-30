import type { Migration } from '.';

/** Checkpoints that a plan proposes, and how many it may (ADR-030). */
export const migration030: Migration = {
  version: 30,
  name: 'proposed-checkpoints',
  statements: [
    'ALTER TABLE checkpoints ADD COLUMN reason TEXT',
    'ALTER TABLE projects ADD COLUMN max_checkpoints INTEGER',
  ],
};
