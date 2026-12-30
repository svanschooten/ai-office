import type { Migration } from './index';

/** What changes to `.gitignore` hide at a save point (ADR-029). */
export const migration026: Migration = {
  version: 26,
  name: 'ignore-changes',
  statements: ['ALTER TABLE save_points ADD COLUMN ignored TEXT'],
};
