import type {
  Address,
  StoredMessage,
} from '@svanschooten/ai-office-core/message';
import { OPEN_STATUSES } from '@svanschooten/ai-office-core/message';
import type { Executor } from '../database';
import { toStored } from './messages';

const OPEN = OPEN_STATUSES.map(s => `'${s}'`).join(', ');
const HELD = `'reserved', 'processing'`;
/** Held for an address by a turn that is gone, at a moment. */
const RAN_OUT = `to_addr = ? AND status IN (${HELD})
  AND (lease_until IS NULL OR lease_until <= ?)`;
/** Addresses per `withWork` query. */
const WITH_WORK_BATCH = 1000;

/**
 * When mail that is asleep is available: never by itself. It wakes nobody,
 * and comes along with the next turn that other input starts.
 */
const ASLEEP_UNTIL = '9999-12-31T00:00:00.000Z';

/** Whether a message waits without waking its agent (`sleep`). */
export function isAsleep(message: StoredMessage): boolean {
  return message.availableAt === ASLEEP_UNTIL;
}

/** What happened to a message that failed. */
export interface FailedMessage {
  message: StoredMessage;
  dead: boolean;
}

/**
 * Leases on an agent's messages. A turn claims messages with a lease; it
 * acknowledges each one by id when it is done, or fails it so it is retried
 * later. A lease that runs out (the daemon died mid-turn) puts its messages
 * back in the queue.
 */
export class MessageLeases {
  constructor(private readonly db: Executor) {}

  /**
   * The open messages for `to` that a turn can work on, in the order sent.
   * Control messages are the runtime's, not a turn's.
   */
  async open(to: Address): Promise<StoredMessage[]> {
    const result = await this.db.execute({
      sql: `SELECT * FROM messages
            WHERE to_addr = ? AND status IN (${OPEN}) AND lane != 'control'
            ORDER BY seq ASC`,
      args: [to],
    });
    return result.rows.map(toStored);
  }

  /**
   * Lease the given messages for `to`, if they are still queued. Returns the
   * ones claimed: a message another turn took, or that was cancelled, is left
   * out.
   */
  async claim(
    to: Address,
    ids: readonly string[],
    leaseId: string,
    leaseUntil: Date,
    now: Date
  ): Promise<StoredMessage[]> {
    if (ids.length === 0) return [];
    const ts = now.toISOString();
    const result = await this.db.execute({
      sql: `UPDATE messages
            SET status = 'reserved', lease_id = ?, lease_until = ?,
                delivered_at = COALESCE(delivered_at, ?), updated_at = ?
            WHERE seq IN (
              SELECT seq FROM messages
              WHERE to_addr = ? AND status = 'pending'
                AND id IN (${ids.map(() => '?').join(', ')}))
            RETURNING *`,
      args: [leaseId, leaseUntil.toISOString(), ts, ts, to, ...ids],
    });
    return result.rows.map(toStored).sort((a, b) => a.seq - b.seq);
  }

  /** Extend a lease. Returns how many messages it still holds. */
  async renew(leaseId: string, leaseUntil: Date): Promise<number> {
    const result = await this.db.execute({
      sql: `UPDATE messages SET lease_until = ?
            WHERE lease_id = ? AND status IN (${HELD})`,
      args: [leaseUntil.toISOString(), leaseId],
    });
    return result.rowsAffected;
  }

  /** The turn is done with these messages. Returns how many it still held. */
  async ack(leaseId: string, ids: readonly string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const result = await this.db.execute({
      sql: `UPDATE messages
            SET status = 'completed', lease_id = NULL, lease_until = NULL,
                updated_at = ?
            WHERE lease_id = ? AND status IN (${HELD})
              AND id IN (${ids.map(() => '?').join(', ')})`,
      args: [new Date().toISOString(), leaseId, ...ids],
    });
    return result.rowsAffected;
  }

  /**
   * Park a task until the replies to its questions arrive: it is open but
   * not claimable (`waiting`).
   */
  async park(leaseId: string, id: string): Promise<boolean> {
    const result = await this.db.execute({
      sql: `UPDATE messages
            SET status = 'waiting', lease_id = NULL, lease_until = NULL,
                updated_at = ?
            WHERE id = ? AND lease_id = ? AND status IN (${HELD})`,
      args: [new Date().toISOString(), id, leaseId],
    });
    return result.rowsAffected > 0;
  }

  /**
   * The turn left this mail for later. That is not a failure: it costs no
   * attempt and never makes a message `dead`. Each deferral pushes the next
   * try back (`availableAt(deferrals)`), so mail a model keeps skipping does
   * not cost a turn every few seconds.
   */
  async defer(
    leaseId: string,
    ids: readonly string[],
    availableAt: (deferrals: number) => Date
  ): Promise<number> {
    let deferred = 0;
    for (const id of ids) {
      const result = await this.db.execute({
        sql: `SELECT deferrals FROM messages
              WHERE id = ? AND lease_id = ? AND status IN (${HELD})`,
        args: [id, leaseId],
      });
      const row = result.rows[0];
      if (row === undefined) continue;
      const deferrals = Number(row['deferrals'] ?? 0) + 1;
      const updated = await this.db.execute({
        sql: `UPDATE messages
              SET status = 'pending', deferrals = ?, available_at = ?,
                  lease_id = NULL, lease_until = NULL, updated_at = ?
              WHERE id = ? AND lease_id = ? AND status IN (${HELD})`,
        args: [
          deferrals,
          availableAt(deferrals).toISOString(),
          new Date().toISOString(),
          id,
          leaseId,
        ],
      });
      deferred += updated.rowsAffected;
    }
    return deferred;
  }

  /**
   * The turn left this mail for later, and it must not start a turn of its
   * own again: see `isAsleep`. `counted` says whether it is a deferral more.
   */
  async sleep(
    leaseId: string,
    ids: readonly string[],
    counted: boolean
  ): Promise<number> {
    if (ids.length === 0) return 0;
    const result = await this.db.execute({
      sql: `UPDATE messages
            SET status = 'pending', deferrals = deferrals + ?,
                available_at = ?, lease_id = NULL, lease_until = NULL,
                updated_at = ?
            WHERE lease_id = ? AND status IN (${HELD})
              AND id IN (${ids.map(() => '?').join(', ')})`,
      args: [
        counted ? 1 : 0,
        ASLEEP_UNTIL,
        new Date().toISOString(),
        leaseId,
        ...ids,
      ],
    });
    return result.rowsAffected;
  }

  /**
   * Put these messages back in the queue, with no attempt counted. `note`
   * says why, for the next turn.
   */
  async release(
    leaseId: string,
    ids: readonly string[],
    note?: string
  ): Promise<number> {
    if (ids.length === 0) return 0;
    const result = await this.db.execute({
      sql: `UPDATE messages
            SET status = 'pending', lease_id = NULL, lease_until = NULL,
                last_error = COALESCE(?, last_error), updated_at = ?
            WHERE lease_id = ? AND status IN (${HELD})
              AND id IN (${ids.map(() => '?').join(', ')})`,
      args: [note ?? null, new Date().toISOString(), leaseId, ...ids],
    });
    return result.rowsAffected;
  }

  /**
   * An attempt at these messages failed: count it, and queue each again at
   * `availableAt(attempts)`, or make it `dead` once it has had `maxAttempts`.
   */
  async fail(
    leaseId: string,
    ids: readonly string[],
    error: string,
    maxAttempts: number,
    availableAt: (attempts: number) => Date
  ): Promise<FailedMessage[]> {
    const failed: FailedMessage[] = [];
    for (const id of ids) {
      const result = await this.db.execute({
        sql: `SELECT attempts FROM messages
              WHERE id = ? AND lease_id = ? AND status IN (${HELD})`,
        args: [id, leaseId],
      });
      const row = result.rows[0];
      if (row === undefined) continue;
      const message = await this.retry(
        'id = ? AND lease_id = ?',
        [id, leaseId],
        Number(row['attempts']) + 1,
        error,
        maxAttempts,
        availableAt
      );
      if (message !== undefined) failed.push(message);
    }
    return failed;
  }

  /** Whether `expire` would put a message of `to` back. */
  async anyExpired(to: Address, now: Date): Promise<boolean> {
    const result = await this.db.execute({
      sql: `SELECT 1 FROM messages WHERE ${RAN_OUT} LIMIT 1`,
      args: [to, now.toISOString()],
    });
    return result.rows.length > 0;
  }

  /**
   * Put back the messages of `to` whose lease ran out before `now`: the turn
   * that held them is gone. Each counts as a failed attempt.
   */
  async expire(
    to: Address,
    now: Date,
    maxAttempts: number,
    availableAt: (attempts: number) => Date
  ): Promise<FailedMessage[]> {
    return this.releaseHeld(
      RAN_OUT,
      [to, now.toISOString()],
      'lease expired',
      maxAttempts,
      availableAt
    );
  }

  /**
   * Put back every message of `to` that is held: called when the agent
   * starts, so nothing in this process holds them. Each counts as a failed
   * attempt, so a message that crashes the daemon does not loop for ever.
   */
  async recover(
    to: Address,
    maxAttempts: number,
    availableAt: (attempts: number) => Date
  ): Promise<FailedMessage[]> {
    return this.releaseHeld(
      `to_addr = ? AND status IN (${HELD})`,
      [to],
      'interrupted by a restart',
      maxAttempts,
      availableAt
    );
  }

  /**
   * Which of `addresses` have anything a turn or a timer could act on: an
   * open message (held ones included, of any lane) or a wait. For the
   * others, choosing a turn's input and `nextDue` find nothing, so the
   * scheduler can leave them out of a round with one query for all.
   */
  async withWork(addresses: readonly Address[]): Promise<Set<Address>> {
    const found = new Set<Address>();
    // Each address is bound twice: stay well under SQLite's parameter limit
    for (let i = 0; i < addresses.length; i += WITH_WORK_BATCH) {
      const batch = addresses.slice(i, i + WITH_WORK_BATCH);
      const list = batch.map(() => '?').join(', ');
      const result = await this.db.execute({
        sql: `SELECT to_addr AS addr FROM messages
              WHERE to_addr IN (${list}) AND status IN (${OPEN})
              UNION
              SELECT agent FROM waits WHERE agent IN (${list})`,
        args: [...batch, ...batch],
      });
      for (const row of result.rows) found.add(String(row['addr']) as Address);
    }
    return found;
  }

  /**
   * When, after `now`, the next message of `to` becomes available or a lease
   * runs out. Mail that is asleep is never due.
   */
  async nextDue(to: Address, now: Date): Promise<Date | undefined> {
    const result = await this.db.execute({
      sql: `SELECT MIN(due) AS due FROM (
              SELECT available_at AS due FROM messages
              WHERE to_addr = ? AND status = 'pending' AND lane != 'control'
                AND available_at > ? AND available_at < ?
              UNION ALL
              SELECT lease_until FROM messages
              WHERE to_addr = ? AND status IN (${HELD})
                AND lease_until IS NOT NULL)`,
      args: [to, now.toISOString(), ASLEEP_UNTIL, to],
    });
    const due = result.rows[0]?.['due'];
    return due === null || due === undefined
      ? undefined
      : new Date(String(due));
  }

  private async releaseHeld(
    where: string,
    args: string[],
    error: string,
    maxAttempts: number,
    availableAt: (attempts: number) => Date
  ): Promise<FailedMessage[]> {
    const result = await this.db.execute({
      sql: `SELECT id, attempts FROM messages WHERE ${where}`,
      args,
    });
    const released: FailedMessage[] = [];
    for (const row of result.rows) {
      const message = await this.retry(
        `id = ? AND status IN (${HELD})`,
        [String(row['id'])],
        Number(row['attempts']) + 1,
        error,
        maxAttempts,
        availableAt
      );
      if (message !== undefined) released.push(message);
    }
    return released;
  }

  private async retry(
    where: string,
    args: string[],
    attempts: number,
    error: string,
    maxAttempts: number,
    availableAt: (attempts: number) => Date
  ): Promise<FailedMessage | undefined> {
    const dead = attempts >= maxAttempts;
    const result = await this.db.execute({
      sql: `UPDATE messages
            SET status = ?, attempts = ?, last_error = ?, available_at = ?,
                lease_id = NULL, lease_until = NULL, updated_at = ?
            WHERE ${where}
            RETURNING *`,
      args: [
        dead ? 'dead' : 'pending',
        attempts,
        error,
        (dead ? new Date() : availableAt(attempts)).toISOString(),
        new Date().toISOString(),
        ...args,
      ],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : { message: toStored(row), dead };
  }
}
