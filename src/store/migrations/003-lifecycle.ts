import type { Migration } from './index';

/**
 * Lifecycle states (ticket 025): a project remembers the state it was paused
 * from, and projects, teams and workers move to the new state names.
 */
export const migration003: Migration = {
  version: 3,
  name: 'lifecycle',
  statements: [
    `ALTER TABLE projects ADD COLUMN paused_from TEXT`,
    `UPDATE projects SET status = 'staffing' WHERE status = 'approved'`,
    `UPDATE projects SET status = 'cancelled' WHERE status = 'deleted'`,
    `UPDATE teams SET status = CASE status
       WHEN 'awaiting_approval' THEN 'proposed'
       WHEN 'forming' THEN 'approved'
       WHEN 'completed' THEN 'disbanded'
       WHEN 'terminated' THEN 'disbanded'
       WHEN 'proposed' THEN 'proposed'
       WHEN 'approved' THEN 'approved'
       WHEN 'disbanded' THEN 'disbanded'
       ELSE 'active' END`,
    // Nothing runs while the daemon is down, so a worker that was 'active' is idle
    `UPDATE workers SET status = 'idle' WHERE status = 'active'`,
  ],
};
