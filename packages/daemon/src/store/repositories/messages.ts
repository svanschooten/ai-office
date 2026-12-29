import type { Row } from '@libsql/client';
import {
  Address,
  InboxMessage,
  Message,
  MessageIntent,
  MessageLane,
  MessageStatus,
  OPEN_STATUSES,
  StoredMessage,
  defaultLane,
} from '@svanschooten/ai-office-core/message';
import { refersTo } from '@svanschooten/ai-office-core/ids';
import type { Executor } from '../database';
import { json, optStr, str, toJson } from './rows';

export interface InsertOptions {
  /** Defaults to `pending`. */
  status?: MessageStatus | undefined;
  /** When the recipient already has it. */
  deliveredAt?: string | undefined;
  /** Not to be picked up before this time; defaults to when it was sent. */
  availableAt?: string | undefined;
}

/** What messages can be searched by; unset fields match everything. */
export interface MessageSearch {
  projectId?: string | undefined;
  /** Only messages of these projects. */
  projectIds?: readonly string[] | undefined;
  from?: string | undefined;
  to?: string | undefined;
  intent?: string | undefined;
  /** One, or any of several. */
  status?: string | readonly string[] | undefined;
  threadId?: string | undefined;
  template?: string | undefined;
}

const SEARCH_COLUMNS = [
  ['projectId', 'project_id'],
  ['from', 'from_addr'],
  ['to', 'to_addr'],
  ['intent', 'intent'],
  ['status', 'status'],
  ['threadId', 'thread_id'],
  ['template', "json_extract(metadata, '$.template')"],
] as const satisfies readonly (readonly [keyof MessageSearch, string])[];

/** `?, ?, ?` for the values. */
const placeholders = (values: readonly unknown[]) =>
  values.map(() => '?').join(', ');

const OPEN = OPEN_STATUSES.map(s => `'${s}'`).join(', ');

/**
 * Every message in the office, with its delivery state. One table answers
 * "what is in X's queue" and "show the board for project P".
 */
export class MessageRepository {
  /** Hears of each notice the office put in the user's inbox. */
  onNotice?: ((message: Message) => void) | undefined;

  constructor(private readonly db: Executor) {}

  /**
   * Store a message. If its id is already stored, nothing changes and
   * `false` is returned.
   */
  async insert(
    message: Message,
    options: InsertOptions = {}
  ): Promise<boolean> {
    const result = await this.db.execute({
      sql: `INSERT INTO messages (id, thread_id, reply_to, from_addr, to_addr, lane,
              intent, subject, markdown, priority, project_id, metadata, status,
              available_at, delivered_at, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO NOTHING`,
      args: [
        message.id,
        message.threadId ?? message.replyTo ?? message.id,
        message.replyTo ?? null,
        message.from,
        message.to,
        message.lane ?? defaultLane(message.intent),
        message.intent,
        message.subject,
        message.markdown,
        message.priority ?? 50,
        message.projectId ?? projectOf(message) ?? null,
        toJson(message.metadata),
        options.status ?? 'pending',
        options.availableAt ?? message.createdAt,
        options.deliveredAt ?? null,
        message.createdAt,
        message.createdAt,
      ],
    });
    return result.rowsAffected > 0;
  }

  async get(id: string): Promise<StoredMessage | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM messages WHERE id = ?',
      args: [id],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : toStored(row);
  }

  /**
   * The message sent to `to` that `ref` names: its id, or its short form as
   * a model writes it (see `refersTo`). None when no message, or more than
   * one, fits.
   */
  async findFor(to: string, ref: string): Promise<StoredMessage | undefined> {
    const given = ref.trim().replace(/^#/, '');
    const exact =
      (await this.get(given)) ??
      (given.toLowerCase() === given
        ? undefined
        : await this.get(given.toLowerCase()));
    if (exact !== undefined) return exact.to === to ? exact : undefined;
    const prefix = given.toLowerCase().slice(0, 8);
    if (prefix.length < 8) return undefined;
    const found = (
      await this.query('to_addr = ? AND id LIKE ?', [to, `${prefix}%`], 'seq')
    ).filter(m => refersTo(m.id, ref));
    return found.length === 1 ? found[0] : undefined;
  }

  /**
   * A project's templated messages, oldest first, without the copies kept
   * for information.
   */
  async templated(
    projectId: string,
    template?: string
  ): Promise<StoredMessage[]> {
    const result = await this.db.execute({
      sql: `SELECT * FROM messages
            WHERE project_id = ?
              AND json_extract(metadata, '$.template') IS NOT NULL
              AND json_extract(metadata, '$.copy') IS NULL
              ${template === undefined ? '' : "AND json_extract(metadata, '$.template') = ?"}
            ORDER BY seq`,
      args: [projectId, ...(template === undefined ? [] : [template])],
    });
    return result.rows.map(toStored);
  }

  /** How many open messages each address still has to take or handle. */
  async depths(): Promise<Map<string, number>> {
    const result = await this.db.execute(
      `SELECT to_addr, COUNT(*) AS depth FROM messages
       WHERE status IN (${OPEN}) GROUP BY to_addr`
    );
    return new Map(
      result.rows.map(row => [String(row['to_addr']), Number(row['depth'])])
    );
  }

  /**
   * Messages after `after` in the order sent, up to `limit`; with `latest`,
   * the last `limit` of them, still in the order sent.
   */
  async search(
    filter: MessageSearch,
    after: number,
    limit: number,
    options: { latest?: boolean | undefined } = {}
  ): Promise<StoredMessage[]> {
    const where = ['seq > ?'];
    const args: (string | number)[] = [after];
    for (const [key, column] of SEARCH_COLUMNS) {
      const value = filter[key];
      if (value === undefined) continue;
      const values = typeof value === 'string' ? [value] : value;
      where.push(`${column} IN (${placeholders(values)})`);
      args.push(...values);
    }
    if (filter.projectIds !== undefined) {
      where.push(`project_id IN (${placeholders(filter.projectIds)})`);
      args.push(...filter.projectIds);
    }
    const latest = options.latest === true;
    const result = await this.db.execute({
      sql: `SELECT * FROM messages WHERE ${where.join(' AND ')}
            ORDER BY seq${latest ? ' DESC' : ''} LIMIT ?`,
      args: [...args, limit],
    });
    const rows = result.rows.map(toStored);
    return latest ? rows.reverse() : rows;
  }

  /**
   * Set a message's status. With `from`, only if it has one of those
   * statuses now. Returns whether a row changed.
   */
  async setStatus(
    id: string,
    status: MessageStatus,
    from?: readonly MessageStatus[]
  ): Promise<boolean> {
    const guard =
      from === undefined
        ? ''
        : ` AND status IN (${from.map(() => '?').join(', ')})`;
    const result = await this.db.execute({
      sql: `UPDATE messages SET status = ?, updated_at = ? WHERE id = ?${guard}`,
      args: [status, new Date().toISOString(), id, ...(from ?? [])],
    });
    return result.rowsAffected > 0;
  }

  /**
   * Store a message that an endpoint received for `to`, unless it is stored
   * already. A message that went to several recipients under one id (the
   * in-memory bus does that) gets a copy `<id>@<to>` per extra recipient.
   * Returns the id of the row in `to`'s queue.
   */
  async receive(
    to: Address,
    message: Message,
    status: MessageStatus = 'pending'
  ): Promise<string> {
    const existing = await this.get(message.id);
    const id =
      existing !== undefined && existing.to !== to
        ? `${message.id}@${to}`
        : message.id;
    const inserted = await this.insert(
      { ...message, id, to },
      { status, deliveredAt: new Date().toISOString() }
    );
    if (!inserted) {
      await this.markDelivered(id);
      if (status !== 'pending') await this.setStatus(id, status, OPEN_STATUSES);
    }
    return id;
  }

  /** The recipient has taken the message. */
  async markDelivered(id: string): Promise<void> {
    const ts = new Date().toISOString();
    await this.db.execute({
      sql: `UPDATE messages SET delivered_at = ?, updated_at = ?
            WHERE id = ? AND delivered_at IS NULL`,
      args: [ts, ts, id],
    });
  }

  /** A delivery or a turn failed. */
  async recordAttempt(id: string): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE messages SET attempts = attempts + 1, updated_at = ? WHERE id = ?',
      args: [new Date().toISOString(), id],
    });
  }

  /** Open messages for `to` that no endpoint has taken yet, oldest first. */
  async undelivered(to: string): Promise<StoredMessage[]> {
    return this.query(
      `to_addr = ? AND delivered_at IS NULL AND status IN (${OPEN})
       AND available_at <= ?`,
      [to, new Date().toISOString()],
      'seq ASC'
    );
  }

  /**
   * What is waiting in `to`'s queue: open messages it has taken, highest
   * priority first, then in the order they were sent.
   */
  async queue(to: string): Promise<StoredMessage[]> {
    return this.query(
      `to_addr = ? AND delivered_at IS NOT NULL AND status IN (${OPEN})`,
      [to],
      'priority DESC, seq ASC'
    );
  }

  /**
   * The questions `from` asked the user that are not answered yet, oldest
   * first.
   */
  async openQuestions(from: string): Promise<StoredMessage[]> {
    return this.query(
      `from_addr = ? AND to_addr = 'ceo' AND subject = 'Question'
       AND status IN (${OPEN}, 'awaiting_user')`,
      [from],
      'seq ASC'
    );
  }

  /** Everything sent to `to`, newest first. */
  async mailbox(to: string): Promise<StoredMessage[]> {
    return this.query('to_addr = ?', [to], 'seq DESC');
  }

  /** What the user sees: messages to the user and questions waiting for them. */
  async userInbox(): Promise<StoredMessage[]> {
    return this.query(
      'to_addr = ? OR status = ?',
      ['user', 'awaiting_user'],
      'seq DESC'
    );
  }

  /** The board for a project, oldest first. */
  async forProject(projectId: string): Promise<StoredMessage[]> {
    return this.query('project_id = ?', [projectId], 'seq ASC');
  }

  /** A conversation, oldest first. */
  async thread(threadId: string): Promise<StoredMessage[]> {
    return this.query('thread_id = ?', [threadId], 'seq ASC');
  }

  private async query(
    where: string,
    args: (string | number)[],
    order: string
  ): Promise<StoredMessage[]> {
    const result = await this.db.execute({
      sql: `SELECT * FROM messages WHERE ${where} ORDER BY ${order}`,
      args,
    });
    return result.rows.map(toStored);
  }
}

function projectOf(message: Message): string | undefined {
  if (message.to.startsWith('project:')) return message.to.slice(8);
  const fromMetadata = message.metadata?.['projectId'];
  return typeof fromMetadata === 'string' ? fromMetadata : undefined;
}

export function toStored(row: Row): StoredMessage {
  return {
    seq: Number(row['seq']),
    id: str(row, 'id'),
    threadId: str(row, 'thread_id'),
    replyTo: optStr(row, 'reply_to'),
    from: str(row, 'from_addr') as Address,
    to: str(row, 'to_addr') as Address,
    lane: str(row, 'lane') as MessageLane,
    intent: str(row, 'intent') as MessageIntent,
    subject: str(row, 'subject'),
    markdown: str(row, 'markdown'),
    priority: Number(row['priority']),
    projectId: optStr(row, 'project_id'),
    metadata: json<Record<string, unknown>>(row, 'metadata'),
    status: str(row, 'status') as MessageStatus,
    attempts: Number(row['attempts']),
    deferrals: Number(row['deferrals'] ?? 0),
    availableAt: str(row, 'available_at'),
    leaseUntil: optStr(row, 'lease_until'),
    leaseId: optStr(row, 'lease_id'),
    lastError: optStr(row, 'last_error'),
    deliveredAt: optStr(row, 'delivered_at'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
}

/** The plain message, without its delivery state. */
export function toMessage(stored: StoredMessage): Message {
  return {
    id: stored.id,
    from: stored.from,
    to: stored.to,
    intent: stored.intent,
    subject: stored.subject,
    markdown: stored.markdown,
    createdAt: stored.createdAt,
    lane: stored.lane,
    threadId: stored.threadId,
    replyTo: stored.replyTo,
    priority: stored.priority,
    projectId: stored.projectId,
    metadata: stored.metadata,
  };
}

export function toInboxMessage(stored: StoredMessage): InboxMessage {
  return {
    ...toMessage(stored),
    status: stored.status,
    receivedAt: stored.deliveredAt ?? stored.createdAt,
  };
}
