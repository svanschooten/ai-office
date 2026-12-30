import type { Row } from '@libsql/client';
import type {
  ConnectionCall,
  ConnectionCallState,
  ServiceQuestion,
} from '@svanschooten/ai-office-core/connections';
import type { Message } from '@svanschooten/ai-office-core/message';
import type { Database } from '../database';
import { MessageRepository } from './messages';
import { now, optStr, str } from './rows';

/** A call as it is kept; its arguments as the text that will be sent. */
export interface CallRecord extends Omit<
  ConnectionCall,
  'arguments' | 'projectName' | 'url'
> {
  arguments: string;
  /** The task its worker was on, which waits with it. */
  taskId?: string | undefined;
}

export type OpenedCall =
  { outcome: 'opened' } | { outcome: 'twice' } | { outcome: 'full' };

const OPEN = `('waiting', 'sending', 'asks')`;

export class ConnectionCallRepository {
  constructor(private readonly db: Database) {}

  /**
   * Keep a call and put the question in the user's inbox, together. Not when
   * the worker has the same one open, or `max` of them.
   */
  async open(
    call: CallRecord,
    max: number,
    question: Message
  ): Promise<OpenedCall> {
    return this.db.transaction(async tx => {
      const { rows } = await tx.execute({
        sql: `SELECT connection, tool, arguments FROM connection_calls
              WHERE worker_id = ? AND state IN ${OPEN}`,
        args: [call.workerId],
      });
      const same = rows.some(
        row =>
          str(row, 'connection') === call.connection &&
          str(row, 'tool') === call.tool &&
          str(row, 'arguments') === call.arguments
      );
      if (same) return { outcome: 'twice' };
      if (rows.length >= max) return { outcome: 'full' };
      await tx.execute({
        sql: `INSERT INTO connection_calls
                (id, project_id, worker_id, worker_name, task_id, connection,
                 tool, version, arguments, state, question, created_at,
                 updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          call.id,
          call.projectId,
          call.workerId,
          call.workerName,
          call.taskId ?? null,
          call.connection,
          call.tool,
          call.version,
          call.arguments,
          call.state,
          call.question === undefined ? null : JSON.stringify(call.question),
          call.createdAt,
          call.updatedAt,
        ],
      });
      await new MessageRepository(tx).insert(question, {
        status: 'awaiting_user',
        deliveredAt: question.createdAt,
      });
      return { outcome: 'opened' };
    });
  }

  async get(id: string): Promise<CallRecord | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM connection_calls WHERE id = ?',
      args: [id],
    });
    return result.rows[0] === undefined ? undefined : toCall(result.rows[0]);
  }

  /** Those not settled yet, oldest first. */
  async unsettled(): Promise<CallRecord[]> {
    const result = await this.db.execute(
      `SELECT * FROM connection_calls WHERE state IN ${OPEN}
       ORDER BY created_at, id`
    );
    return result.rows.map(toCall);
  }

  /** The service asks something about a call on its way: ask the user again. */
  async asks(
    id: string,
    asked: ServiceQuestion,
    { subject, markdown }: Message
  ): Promise<boolean> {
    return this.db.transaction(async tx => {
      const { rowsAffected } = await tx.execute({
        sql: `UPDATE connection_calls SET state = 'asks', question = ?, updated_at = ?
              WHERE id = ? AND state = 'sending'`,
        args: [JSON.stringify(asked), now(), id],
      });
      if (rowsAffected !== 1) return false;
      await tx.execute({
        sql: `UPDATE messages SET subject = ?, markdown = ?, updated_at = ?
              WHERE id = ? AND status = 'awaiting_user'`,
        args: [subject, markdown, now(), id],
      });
      return true;
    });
  }

  /** Only from the state it should be in: false when another was first. */
  async move(
    id: string,
    from: ConnectionCallState,
    to: ConnectionCallState,
    note?: string
  ): Promise<boolean> {
    const { rowsAffected } = await this.db.execute({
      sql: `UPDATE connection_calls SET state = ?, note = ?, question = NULL, updated_at = ?
            WHERE id = ? AND state = ?`,
      args: [to, note ?? null, now(), id, from],
    });
    return rowsAffected === 1;
  }
}

function toCall(row: Row): CallRecord {
  const question = optStr(row, 'question');
  return {
    id: str(row, 'id'),
    projectId: str(row, 'project_id'),
    workerId: str(row, 'worker_id'),
    workerName: str(row, 'worker_name'),
    taskId: optStr(row, 'task_id'),
    connection: str(row, 'connection'),
    tool: str(row, 'tool'),
    version: str(row, 'version'),
    arguments: str(row, 'arguments'),
    state: str(row, 'state') as ConnectionCallState,
    question:
      question === undefined
        ? undefined
        : (JSON.parse(question) as ServiceQuestion),
    note: optStr(row, 'note'),
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
}
