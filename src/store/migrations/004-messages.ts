import type { Migration } from './index';

/**
 * One `messages` table for every message: bus traffic, the user's inbox and
 * each agent's work queue. It replaces `inbox`, `questions` and
 * `agent_queue`, and copies their rows.
 */
export const migration004: Migration = {
  version: 4,
  name: 'messages',
  statements: [
    `CREATE TABLE messages (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      thread_id TEXT NOT NULL,
      reply_to TEXT,
      from_addr TEXT NOT NULL,
      to_addr TEXT NOT NULL,
      lane TEXT NOT NULL,
      intent TEXT NOT NULL,
      subject TEXT NOT NULL,
      markdown TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 50,
      project_id TEXT,
      metadata TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      available_at TEXT NOT NULL,
      lease_until TEXT,
      delivered_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE INDEX messages_queue ON messages(to_addr, status, priority DESC, seq)`,
    `CREATE INDEX messages_project ON messages(project_id, seq)`,
    `CREATE INDEX messages_thread ON messages(thread_id, seq)`,

    // The inboxes
    `INSERT OR IGNORE INTO messages (id, thread_id, reply_to, from_addr, to_addr, lane,
        intent, subject, markdown, priority, project_id, metadata, status,
        available_at, delivered_at, created_at, updated_at)
     SELECT id, COALESCE(reply_to, id), reply_to, from_address, to_address,
        CASE WHEN intent IN ('request', 'delegate') THEN 'task' ELSE 'mail' END,
        intent, subject, markdown, 50,
        CASE WHEN json_valid(metadata) THEN json_extract(metadata, '$.projectId') END,
        metadata, status, created_at, received_at, created_at, received_at
     FROM inbox ORDER BY seq`,
    // A question for the user waits for the user, not for the CEO
    `UPDATE messages SET status = 'awaiting_user'
     WHERE to_addr = 'ceo' AND intent = 'request' AND subject = 'Question'
       AND status = 'pending'`,

    // Internal tasks that were in an agent's queue (bus messages are rows already)
    `INSERT OR IGNORE INTO messages (id, thread_id, from_addr, to_addr, lane, intent,
        subject, markdown, priority, metadata, status, available_at, delivered_at,
        created_at, updated_at)
     SELECT id, id, sender,
        CASE WHEN owner = 'ceo' THEN 'ceo' ELSE 'worker:' || owner END,
        'task', 'request', type, '', priority,
        json_object('internal', json('true'), 'type', type, 'payload', json(payload)),
        'pending', created_at, created_at, created_at, created_at
     FROM agent_queue ORDER BY seq`,

    // Questions for the user
    `INSERT OR IGNORE INTO messages (id, thread_id, from_addr, to_addr, lane, intent,
        subject, markdown, project_id, metadata, status, available_at, delivered_at,
        created_at, updated_at)
     SELECT id, id, sender_id, 'user', 'mail', 'request', 'Question', text,
        project_id,
        json_object('workerName', sender_name, 'projectId', project_id),
        'awaiting_user', created_at, created_at, created_at, created_at
     FROM questions ORDER BY rowid`,

    `DROP TABLE inbox`,
    `DROP TABLE questions`,
    `DROP TABLE agent_queue`,
  ],
};
