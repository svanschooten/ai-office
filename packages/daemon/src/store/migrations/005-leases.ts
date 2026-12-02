import type { Migration } from './index';

/**
 * Message leasing (ticket 030): a turn claims its input with a lease, a
 * message that keeps failing is kept with its last error, and mail a turn
 * leaves for later counts its deferrals apart from its attempts.
 */
export const migration005: Migration = {
  version: 5,
  name: 'leases',
  statements: [
    `ALTER TABLE messages ADD COLUMN lease_id TEXT`,
    `ALTER TABLE messages ADD COLUMN last_error TEXT`,
    // Mail a turn left for later: not a failure, so not an attempt
    `ALTER TABLE messages ADD COLUMN deferrals INTEGER NOT NULL DEFAULT 0`,
    // Nothing holds a message that was being worked on before leases: it is
    // queued again
    `UPDATE messages SET status = 'pending', lease_until = NULL
     WHERE status IN ('reserved', 'processing')`,
  ],
};
