import type { Migration } from './index';

/** Tokens limited to some projects (ticket 052). */
export const migration016: Migration = {
  version: 16,
  name: 'token-projects',
  statements: ['ALTER TABLE api_tokens ADD COLUMN projects TEXT'],
};
