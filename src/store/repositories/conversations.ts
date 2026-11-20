import type { Executor } from '../database';
import { json, now, str } from './rows';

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
    return result.rows.map(row => ({
      seq: Number(row['seq']),
      workerId: str(row, 'worker_id'),
      threadId: str(row, 'thread_id'),
      role: str(row, 'role'),
      content: str(row, 'content'),
      metadata: json(row, 'metadata') ?? null,
      createdAt: str(row, 'created_at'),
    }));
  }
}
