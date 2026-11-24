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
    // A project paused before this migration has no paused_from. The event
    // log (022) recorded where it was paused from; without that, the team's
    // state says how far it got. A staffed team means the project was
    // planning or executing: resume continues execution rather than
    // analysing it again.
    `UPDATE projects SET paused_from = COALESCE(
       (SELECT CASE json_extract(e.data, '$.from')
                 WHEN 'approved' THEN 'staffing'
                 ELSE json_extract(e.data, '$.from') END
          FROM events e
         WHERE e.type = 'project.status_changed'
           AND e.project_id = projects.id
           AND json_extract(e.data, '$.to') = 'paused'
           AND json_extract(e.data, '$.from') IN ('analyzing', 'proposed',
               'approved', 'planning', 'awaiting_plan_approval', 'executing')
         ORDER BY e.seq DESC LIMIT 1),
       (SELECT CASE t.status
                 WHEN 'proposed' THEN 'proposed'
                 WHEN 'approved' THEN 'staffing'
                 WHEN 'active' THEN 'executing' END
          FROM teams t WHERE t.project_id = projects.id
         ORDER BY t.updated_at DESC LIMIT 1))
     WHERE status = 'paused' AND paused_from IS NULL`,
    // Nothing runs while the daemon is down, so a worker that was 'active' is idle
    `UPDATE workers SET status = 'idle' WHERE status = 'active'`,
  ],
};
