import type { Migration } from './index';

/**
 * The first office.db schema. Tables for later tickets (events, messages,
 * tasks, usage, api_tokens) arrive in their own migrations.
 */
export const migration001: Migration = {
  version: 1,
  name: 'initial',
  statements: [
    `CREATE TABLE projects (
      id TEXT PRIMARY KEY,
      name TEXT,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      root_directory TEXT NOT NULL,
      team_id TEXT,
      details TEXT,
      questions TEXT,
      answers TEXT,
      analysis TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE teams (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      analysis TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE INDEX teams_project ON teams(project_id)`,
    `CREATE TABLE team_slots (
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      position_id TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 1,
      reason TEXT,
      PRIMARY KEY (team_id, position_id)
    )`,
    `CREATE TABLE workers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      position TEXT NOT NULL,
      template_version TEXT,
      team_id TEXT,
      project_id TEXT,
      status TEXT NOT NULL,
      awaiting_input INTEGER NOT NULL DEFAULT 0,
      last_question TEXT,
      config TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE INDEX workers_status ON workers(status)`,
    `CREATE TABLE conversations (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      worker_id TEXT NOT NULL,
      thread_id TEXT NOT NULL DEFAULT 'main',
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      metadata TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX conversations_worker ON conversations(worker_id, thread_id, seq)`,
    `CREATE TABLE agent_queue (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL,
      owner TEXT NOT NULL,
      type TEXT NOT NULL,
      sender TEXT NOT NULL,
      payload TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 50,
      created_at TEXT NOT NULL,
      UNIQUE (owner, id)
    )`,
    `CREATE TABLE inbox (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL,
      owner TEXT NOT NULL,
      from_address TEXT NOT NULL,
      to_address TEXT NOT NULL,
      intent TEXT NOT NULL,
      subject TEXT NOT NULL,
      markdown TEXT NOT NULL,
      reply_to TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      metadata TEXT,
      created_at TEXT NOT NULL,
      received_at TEXT NOT NULL,
      UNIQUE (owner, id)
    )`,
    `CREATE TABLE questions (
      id TEXT PRIMARY KEY,
      sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      text TEXT NOT NULL,
      project_id TEXT,
      created_at TEXT NOT NULL
    )`,
    `CREATE TABLE doc_files (
      scope TEXT NOT NULL,
      path TEXT NOT NULL,
      hash TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (scope, path)
    )`,
    `CREATE TABLE doc_chunks (
      scope TEXT NOT NULL,
      path TEXT NOT NULL,
      chunk INTEGER NOT NULL DEFAULT 0,
      text TEXT NOT NULL,
      dims INTEGER NOT NULL,
      embedding F32_BLOB NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (scope, path, chunk)
    )`,
  ],
};
