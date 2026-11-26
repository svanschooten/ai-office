import type { Migration } from './index';

/** Team proposals (ticket 043): the slots and budget the user adjusts. */
export const migration013: Migration = {
  version: 13,
  name: 'team-proposals',
  statements: [`ALTER TABLE teams ADD COLUMN proposal TEXT`],
};
