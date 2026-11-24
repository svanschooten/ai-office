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

    // The inboxes. The user's inbox keeps each message's own address; an
    // agent's inbox row is addressed to that agent, so a message that went
    // to a project or a role stays in each recipient's queue. A message that
    // several agents received keeps its id once; the other copies get
    // `<id>@<owner>`.
    `INSERT OR IGNORE INTO messages (id, thread_id, reply_to, from_addr, to_addr, lane,
        intent, subject, markdown, priority, project_id, metadata, status,
        available_at, delivered_at, created_at, updated_at)
     SELECT CASE WHEN EXISTS (SELECT 1 FROM inbox o
                               WHERE o.id = i.id AND o.seq < i.seq)
                 THEN i.id || '@' || i.owner ELSE i.id END,
        COALESCE(i.reply_to, i.id), i.reply_to, i.from_address,
        CASE WHEN i.owner = 'user' THEN i.to_address
             WHEN i.owner = 'ceo' THEN 'ceo'
             ELSE 'worker:' || i.owner END,
        CASE WHEN i.intent IN ('request', 'delegate') THEN 'task' ELSE 'mail' END,
        i.intent, i.subject, i.markdown, 50,
        CASE WHEN json_valid(i.metadata) THEN json_extract(i.metadata, '$.projectId') END,
        i.metadata, i.status, i.created_at, i.received_at, i.created_at, i.received_at
     FROM inbox i ORDER BY i.seq`,
    // A question for the user waits for the user, not for the CEO
    `UPDATE messages SET status = 'awaiting_user'
     WHERE to_addr = 'ceo' AND intent = 'request' AND subject = 'Question'
       AND status = 'pending'`,

    // Internal tasks that were in an agent's queue (bus messages are rows already)
    `INSERT OR IGNORE INTO messages (id, thread_id, from_addr, to_addr, lane, intent,
        subject, markdown, priority, metadata, status, available_at, delivered_at,
        created_at, updated_at)
     SELECT q.id, q.id, q.sender,
        CASE WHEN q.owner = 'ceo' THEN 'ceo' ELSE 'worker:' || q.owner END,
        'task', 'request', q.type, '', q.priority,
        json_object('internal', json('true'), 'type', q.type, 'payload', json(q.payload)),
        'pending', q.created_at, q.created_at, q.created_at, q.created_at
     FROM agent_queue q
     WHERE NOT EXISTS (SELECT 1 FROM messages m
                        WHERE m.id IN (q.id, q.id || '@' || q.owner))
     ORDER BY q.seq`,

    // Questions for the user
    `INSERT OR IGNORE INTO messages (id, thread_id, from_addr, to_addr, lane, intent,
        subject, markdown, project_id, metadata, status, available_at, delivered_at,
        created_at, updated_at)
     SELECT id, id,
        CASE WHEN sender_id LIKE '%:%' OR sender_id IN ('ceo', 'user')
             THEN sender_id ELSE 'worker:' || sender_id END,
        'user', 'mail', 'request', 'Question', text,
        project_id,
        json_object('workerName', sender_name, 'projectId', project_id),
        'awaiting_user', created_at, created_at, created_at, created_at
     FROM questions ORDER BY rowid`,

    // The old CEO marked a message completed when it arrived, before it ran;
    // one still in its queue hasn't run yet
    `UPDATE messages SET status = 'pending'
     WHERE status = 'completed' AND EXISTS (
       SELECT 1 FROM agent_queue q
        WHERE messages.id IN (q.id, q.id || '@' || q.owner)
          AND messages.to_addr =
              CASE WHEN q.owner = 'ceo' THEN 'ceo' ELSE 'worker:' || q.owner END)`,

    `DROP TABLE inbox`,
    `DROP TABLE questions`,
    `DROP TABLE agent_queue`,
  ],
};
