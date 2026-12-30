import type { Migration } from './index';

/** Where the text of a project may go (ADR-036). */
export const migration038: Migration = {
  version: 38,
  name: 'text-rule',
  statements: [
    // Without one it may go anywhere, as before
    'ALTER TABLE projects ADD COLUMN text_rule TEXT',
    // Without one its runs follow the office's setting
    'ALTER TABLE routines ADD COLUMN text_rule TEXT',
  ],
};
