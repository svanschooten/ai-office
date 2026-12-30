import type { Migration } from './index';

/** Whether a browser is on the office's own computer (ADR-029). */
export const migration029: Migration = {
  version: 29,
  name: 'on-computer',
  statements: [
    'ALTER TABLE auth_sessions ADD COLUMN on_computer INTEGER NOT NULL DEFAULT 0',
  ],
};
