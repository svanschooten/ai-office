import type { Row } from '@libsql/client';
import {
  EventInput,
  EventType,
  GENESIS_HASH,
  OfficeEvent,
  hashEvent,
} from '@svanschooten/ai-office-core/events';
import type { Database, Executor } from '../database';
import { optStr, str } from './rows';

export interface EventQuery {
  /** Only events after this sequence number. */
  after?: number | undefined;
  limit?: number | undefined;
  /** Only events before this sequence number. */
  before?: number | undefined;
  /** The limit keeps the newest events instead of the oldest. */
  latest?: boolean | undefined;
  /** Newest first, instead of in sequence order. */
  newestFirst?: boolean | undefined;
  types?: readonly string[] | undefined;
  projectId?: string | undefined;
  /** Only events of these projects. */
  projectIds?: readonly string[] | undefined;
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

  /** Whether the events table exists (migration 002 has run). */
  async exists(): Promise<boolean> {
    const result = await this.db.execute(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'events'"
    );
    return result.rows.length > 0;
  }

  /** Append an event; returns it with its sequence number and hashes. */
  async append<T extends EventType>(
    input: EventInput<T>,
    ts: string = new Date().toISOString()
  ): Promise<OfficeEvent<T>> {
    return this.db.transaction(tx => this.appendIn(tx, input, ts));
  }

  /** Append inside a transaction the caller already has open. */
  async appendIn<T extends EventType>(
    tx: Executor,
    input: EventInput<T>,
    ts: string = new Date().toISOString()
  ): Promise<OfficeEvent<T>> {
    {
      const last = (
        await tx.execute(
          'SELECT seq, hash FROM events ORDER BY seq DESC LIMIT 1'
        )
      ).rows[0];
      const seq = last === undefined ? 1 : Number(last['seq']) + 1;
      const prevHash = last === undefined ? GENESIS_HASH : str(last, 'hash');
      // Hash exactly what is stored: the JSON round trip turns a Date into a
      // string and drops undefined fields, as reading the row back would
      const data = JSON.parse(
        JSON.stringify(input.data ?? {})
      ) as typeof input.data;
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
    }
  }

  /** The sequence number of the last event; 0 in an empty log. */
  async head(): Promise<number> {
    const result = await this.db.execute('SELECT MAX(seq) AS seq FROM events');
    return Number(result.rows[0]?.['seq'] ?? 0);
  }

  /** Events in sequence order, or newest first. */
  async list(query: EventQuery = {}): Promise<OfficeEvent[]> {
    const where: string[] = ['seq > ?'];
    const args: (string | number)[] = [query.after ?? 0];
    if (query.before !== undefined) {
      where.push('seq < ?');
      args.push(query.before);
    }
    if (query.types !== undefined && query.types.length > 0) {
      where.push(`type IN (${query.types.map(() => '?').join(', ')})`);
      args.push(...query.types);
    }
    if (query.projectId !== undefined) {
      where.push('project_id = ?');
      args.push(query.projectId);
    }
    if (query.projectIds !== undefined) {
      where.push(
        `project_id IN (${query.projectIds.map(() => '?').join(', ')})`
      );
      args.push(...query.projectIds);
    }
    if (query.workerId !== undefined) {
      where.push('worker_id = ?');
      args.push(query.workerId);
    }
    const descending = query.latest === true || query.newestFirst === true;
    const order = descending ? ' DESC' : '';
    let sql = `SELECT * FROM events WHERE ${where.join(' AND ')} ORDER BY seq${order}`;
    if (query.limit !== undefined) {
      sql += ' LIMIT ?';
      args.push(query.limit);
    }
    const result = await this.db.execute({ sql, args });
    const events = result.rows.map(toEvent);
    return query.latest === true && query.newestFirst !== true
      ? events.reverse()
      : events;
  }

  /**
   * Walk the whole log and check every link: sequence numbers, the previous
   * hash and each row's own hash.
   */
  async verify(batch = 1000): Promise<VerifyResult> {
    let prevHash = GENESIS_HASH;
    let expectedSeq = 1;
    let count = 0;
    // The chain starts at 1; a row before it was inserted by hand
    const first = (await this.db.execute('SELECT MIN(seq) AS seq FROM events'))
      .rows[0]?.['seq'];
    if (first !== null && first !== undefined && Number(first) < 1) {
      return {
        ok: false,
        count,
        seq: Number(first),
        reason: 'event before the start of the chain',
      };
    }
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
    // Rows before seq 1 and gaps are caught above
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
