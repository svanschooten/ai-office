import type { Migration } from './index';

/**
 * Who wrote a task's note: a staff worker's address when it blocked or
 * handed in the task, so the note is marked where it is shown again
 * (ADR-024). Unset for a manager's note, the board's, and older ones.
 */
export const migration018: Migration = {
  version: 18,
  name: 'task-note-by',
  statements: ['ALTER TABLE tasks ADD COLUMN note_by TEXT'],
};
