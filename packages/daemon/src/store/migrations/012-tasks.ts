import type { Migration } from './index';

/** The task board (ticket 041). */
export const migration012: Migration = {
  version: 12,
  name: 'tasks',
  statements: [
    `CREATE TABLE tasks (
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      number INTEGER NOT NULL,
      workstream TEXT,
      title TEXT NOT NULL,
      description_md TEXT NOT NULL,
      owner_worker_id TEXT,
      status TEXT NOT NULL,
      depends_on TEXT NOT NULL,
      definition_of_done TEXT NOT NULL,
      note TEXT,
      message_id TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_id, id)
    )`,
    `CREATE INDEX tasks_owner ON tasks (owner_worker_id, status)`,
  ],
};
