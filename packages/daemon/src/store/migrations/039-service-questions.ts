import type { Migration } from './index';

/** What a service asks the user in the middle of a call (ADR-033). */
export const migration039: Migration = {
  version: 39,
  name: 'service questions',
  statements: ['ALTER TABLE connection_calls ADD COLUMN question TEXT'],
};
