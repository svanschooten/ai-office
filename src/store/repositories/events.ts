import type { Row } from '@libsql/client';
import {
  EventInput,
  EventType,
  GENESIS_HASH,
  OfficeEvent,
  hashEvent,
} from '../../core/events';
import type { Database } from '../database';
import { optStr, str } from './rows';

export interface EventQuery {
  /** Only events after this sequence number. */
  after?: number | undefined;
  limit?: number | undefined;
  types?: readonly string[] | undefined;
  projectId?: string | undefined;
  workerId?: string | undefined;
}

export type VerifyResult =
  | { ok: true; count: number; head: string }
  | {
      ok: false;
      count: number;
      /** The first event that doesn't match the chain. */
      seq: number;
      reason: string;
    };

/** The append-only, hash-chained event log. */
export class EventRepository {
  constructor(private readonly db: Database) {}

  /** Append an event; returns it with its sequence number and hashes. */
  async append<T extends EventType>(
    input: EventInput<T>,
    ts: string = new Date().toISOString()
  ): Promise<OfficeEvent<T>> {
    return this.db.transaction(async tx => {
      const last = (
        await tx.execute(
          'SELECT seq, hash FROM events ORDER BY seq DESC LIMIT 1'
        )
      ).rows[0];
      const seq = last === undefined ? 1 : Number(last['seq']) + 1;
      const prevHash = last === undefined ? GENESIS_HASH : str(last, 'hash');
      const data = input.data ?? {};
      const hash = hashEvent(prevHash, { ...input, data, seq, ts });
      await tx.execute({
        sql: `INSERT INTO events (seq, ts, type, actor, project_id, worker_id, data, prev_hash, hash)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          seq,
          ts,
          input.type,
          input.actor,
          input.projectId ?? null,
          input.workerId ?? null,
          JSON.stringify(data),
          prevHash,
          hash,
        ],
      });
      return { ...input, data, seq, ts, prevHash, hash } as OfficeEvent<T>;
    });
  }

  /** Events in sequence order. */
  async list(query: EventQuery = {}): Promise<OfficeEvent[]> {
    const where: string[] = ['seq > ?'];
    const args: (string | number)[] = [query.after ?? 0];
    if (query.types !== undefined && query.types.length > 0) {
      where.push(`type IN (${query.types.map(() => '?').join(', ')})`);
      args.push(...query.types);
    }
    if (query.projectId !== undefined) {
      where.push('project_id = ?');
      args.push(query.projectId);
    }
    if (query.workerId !== undefined) {
      where.push('worker_id = ?');
      args.push(query.workerId);
    }
    let sql = `SELECT * FROM events WHERE ${where.join(' AND ')} ORDER BY seq`;
    if (query.limit !== undefined) {
      sql += ' LIMIT ?';
      args.push(query.limit);
    }
    const result = await this.db.execute({ sql, args });
    return result.rows.map(toEvent);
  }

  /**
   * Walk the whole log and check every link: sequence numbers, the previous
   * hash and each row's own hash.
   */
  async verify(batch = 1000): Promise<VerifyResult> {
    let prevHash = GENESIS_HASH;
    let expectedSeq = 1;
    let count = 0;
    for (;;) {
      const result = await this.db.execute({
        sql: 'SELECT * FROM events WHERE seq >= ? ORDER BY seq LIMIT ?',
        args: [expectedSeq, batch],
      });
      if (result.rows.length === 0) break;
      for (const row of result.rows) {
        const seq = Number(row['seq']);
        if (seq !== expectedSeq) {
          return {
            ok: false,
            count,
            seq: expectedSeq,
            reason: `event ${expectedSeq} is missing`,
          };
        }
        if (str(row, 'prev_hash') !== prevHash) {
          return {
            ok: false,
            count,
            seq,
            reason: 'previous hash does not match',
          };
        }
        let data: unknown;
        try {
          data = JSON.parse(str(row, 'data'));
        } catch {
          return { ok: false, count, seq, reason: 'data is not valid JSON' };
        }
        const hash = hashEvent(prevHash, {
          seq,
          ts: str(row, 'ts'),
          type: str(row, 'type'),
          actor: str(row, 'actor'),
          projectId: optStr(row, 'project_id'),
          workerId: optStr(row, 'worker_id'),
          data,
        });
        if (hash !== str(row, 'hash')) {
          return {
            ok: false,
            count,
            seq,
            reason: 'hash does not match content',
          };
        }
        prevHash = hash;
        expectedSeq++;
        count++;
      }
    }
    // Rows past a gap are caught above; rows before seq 1 can't exist
    return { ok: true, count, head: prevHash };
  }
}

function toEvent(row: Row): OfficeEvent {
  return {
    seq: Number(row['seq']),
    ts: str(row, 'ts'),
    type: str(row, 'type') as EventType,
    actor: str(row, 'actor'),
    projectId: optStr(row, 'project_id'),
    workerId: optStr(row, 'worker_id'),
    data: JSON.parse(str(row, 'data')),
    prevHash: str(row, 'prev_hash'),
    hash: str(row, 'hash'),
  } as OfficeEvent;
}
