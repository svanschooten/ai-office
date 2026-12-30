import type { Row } from '@libsql/client';
import type { Executor } from '../database';
import { json, now, str } from './rows';

/** What a thread's older entries came down to. */
export interface ThreadSummary {
  summary: string;
  /** The last entry the summary covers. */
  throughSeq: number;
}

export interface ConversationEntry {
  seq: number;
  workerId: string;
  threadId: string;
  role: string;
  content: string;
  metadata: unknown;
  createdAt: string;
}

/** Conversation history, per worker and thread. */
export class ConversationRepository {
  constructor(private readonly db: Executor) {}

  async append(
    workerId: string,
    role: string,
    content: string,
    metadata?: unknown,
    threadId = 'main'
  ): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO conversations (worker_id, thread_id, role, content, metadata, created_at)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [
        workerId,
        threadId,
        role,
        content,
        metadata === undefined ? null : JSON.stringify(metadata),
        now(),
      ],
    });
  }

  async list(
    workerId: string,
    threadId = 'main'
  ): Promise<ConversationEntry[]> {
    const result = await this.db.execute({
      sql: `SELECT * FROM conversations WHERE worker_id = ? AND thread_id = ?
            ORDER BY seq`,
      args: [workerId, threadId],
    });
    return result.rows.map(toEntry);
  }

  /**
   * A worker's entries in every thread after `afterSeq`, oldest first, up to
   * `limit`; with `latest`, the last `limit` of them, still oldest first.
   */
  async history(
    workerId: string,
    afterSeq: number,
    limit: number,
    options: { latest?: boolean | undefined } = {}
  ): Promise<ConversationEntry[]> {
    const latest = options.latest === true;
    const result = await this.db.execute({
      sql: `SELECT * FROM conversations WHERE worker_id = ? AND seq > ?
            ORDER BY seq${latest ? ' DESC' : ''} LIMIT ?`,
      args: [workerId, afterSeq, limit],
    });
    const entries = result.rows.map(toEntry);
    return latest ? entries.reverse() : entries;
  }

  /**
   * The entries of a thread after `afterSeq`, oldest first; with `limit`,
   * only the last `limit` of them.
   */
  async after(
    workerId: string,
    threadId: string,
    afterSeq: number,
    limit?: number
  ): Promise<ConversationEntry[]> {
    const result = await this.db.execute({
      sql:
        limit === undefined
          ? `SELECT * FROM conversations
             WHERE worker_id = ? AND thread_id = ? AND seq > ?
             ORDER BY seq`
          : `SELECT * FROM (SELECT * FROM conversations
               WHERE worker_id = ? AND thread_id = ? AND seq > ?
               ORDER BY seq DESC LIMIT ?)
             ORDER BY seq`,
      args:
        limit === undefined
          ? [workerId, threadId, afterSeq]
          : [workerId, threadId, afterSeq, limit],
    });
    return result.rows.map(toEntry);
  }

  /**
   * The model's latest entry in each of the `limit` threads it worked in
   * most recently, other than `threadId`; newest first. With `projectId`,
   * no thread of another project.
   */
  async latestElsewhere(
    workerId: string,
    threadId: string,
    limit: number,
    projectId?: string
  ): Promise<ConversationEntry[]> {
    const result = await this.db.execute({
      sql: `SELECT c.* FROM conversations c
            JOIN (SELECT thread_id, MAX(seq) AS seq FROM conversations
                  WHERE worker_id = ? AND thread_id != ? AND role = 'assistant'
                    AND (? IS NULL OR thread_id = 'project:' || ?
                         OR thread_id NOT LIKE 'project:%')
                  GROUP BY thread_id) latest ON latest.seq = c.seq
            ORDER BY c.seq DESC LIMIT ?`,
      args: [workerId, threadId, projectId ?? null, projectId ?? null, limit],
    });
    return result.rows.map(toEntry);
  }

  /** How many entries a thread has after `afterSeq`. */
  async countAfter(
    workerId: string,
    threadId: string,
    afterSeq: number
  ): Promise<number> {
    const result = await this.db.execute({
      sql: `SELECT COUNT(*) AS n FROM conversations
            WHERE worker_id = ? AND thread_id = ? AND seq > ?`,
      args: [workerId, threadId, afterSeq],
    });
    return Number(result.rows[0]?.['n'] ?? 0);
  }

  async summary(
    workerId: string,
    threadId: string
  ): Promise<ThreadSummary | undefined> {
    const result = await this.db.execute({
      sql: `SELECT summary, through_seq FROM conversation_summaries
            WHERE worker_id = ? AND thread_id = ?`,
      args: [workerId, threadId],
    });
    const row = result.rows[0];
    return row === undefined
      ? undefined
      : {
          summary: str(row, 'summary'),
          throughSeq: Number(row['through_seq']),
        };
  }

  async saveSummary(
    workerId: string,
    threadId: string,
    summary: ThreadSummary
  ): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO conversation_summaries (worker_id, thread_id, summary, through_seq, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(worker_id, thread_id) DO UPDATE SET
              summary = excluded.summary,
              through_seq = excluded.through_seq,
              updated_at = excluded.updated_at`,
      args: [workerId, threadId, summary.summary, summary.throughSeq, now()],
    });
  }
}

function toEntry(row: Row): ConversationEntry {
  return {
    seq: Number(row['seq']),
    workerId: str(row, 'worker_id'),
    threadId: str(row, 'thread_id'),
    role: str(row, 'role'),
    content: str(row, 'content'),
    metadata: json(row, 'metadata') ?? null,
    createdAt: str(row, 'created_at'),
  };
}
