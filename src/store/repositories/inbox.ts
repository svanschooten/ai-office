import type {
  Address,
  InboxMessage,
  MessageIntent,
  MessageStatus,
} from '../../core/message-bus';
import type { Executor } from '../database';
import { json, optStr, str, toJson } from './rows';

/** Durable inboxes. The owner is `user` or a worker id. */
export class InboxRepository {
  constructor(private readonly db: Executor) {}

  async add(owner: string, message: InboxMessage): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO inbox (id, owner, from_address, to_address, intent, subject,
              markdown, reply_to, status, metadata, created_at, received_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        message.id,
        owner,
        message.from,
        message.to,
        message.intent,
        message.subject,
        message.markdown,
        message.replyTo ?? null,
        message.status,
        toJson(message.metadata),
        message.createdAt,
        message.receivedAt,
      ],
    });
  }

  /** Newest first. */
  async list(owner: string): Promise<InboxMessage[]> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM inbox WHERE owner = ? ORDER BY seq DESC',
      args: [owner],
    });
    return result.rows.map(row => ({
      id: str(row, 'id'),
      from: str(row, 'from_address') as Address,
      to: str(row, 'to_address') as Address,
      intent: str(row, 'intent') as MessageIntent,
      subject: str(row, 'subject'),
      markdown: str(row, 'markdown'),
      replyTo: optStr(row, 'reply_to'),
      status: str(row, 'status') as MessageStatus,
      metadata: json<Record<string, unknown>>(row, 'metadata'),
      createdAt: str(row, 'created_at'),
      receivedAt: str(row, 'received_at'),
    }));
  }

  async setStatus(
    owner: string,
    id: string,
    status: MessageStatus
  ): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE inbox SET status = ? WHERE owner = ? AND id = ?',
      args: [status, owner, id],
    });
  }
}
