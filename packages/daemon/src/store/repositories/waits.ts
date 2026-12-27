import type { Address } from '@svanschooten/ai-office-core/message';
import type { Executor } from '../database';
import { str, optStr } from './rows';

/** An agent waiting for the reply to a question it asked. */
export interface Wait {
  /** The question. */
  requestId: string;
  /** Who waits. */
  agent: Address;
  /** Who was asked. */
  peer: Address;
  /** The task parked until the reply arrives, if the question was asked for one. */
  taskId?: string | undefined;
  /** The message that wakes the agent if no reply comes. */
  timeoutId?: string | undefined;
  deadline: string;
  createdAt: string;
}

/** How a wait ended. */
export interface SettledWait extends Wait {
  outcome: 'reply' | 'timeout';
}

/**
 * Open waits. A wait ends when a reply to its question is stored for the
 * agent, or at its deadline. Either way the parked task is queued again;
 * a reply also cancels the timeout message.
 */
export class WaitRepository {
  constructor(private readonly db: Executor) {}

  async add(wait: Wait): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO waits (request_id, agent, peer, task_id, timeout_id, deadline, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(request_id) DO NOTHING`,
      args: [
        wait.requestId,
        wait.agent,
        wait.peer,
        wait.taskId ?? null,
        wait.timeoutId ?? null,
        wait.deadline,
        wait.createdAt,
      ],
    });
  }

  async list(agent: Address): Promise<Wait[]> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM waits WHERE agent = ? ORDER BY created_at',
      args: [agent],
    });
    return result.rows.map(row => ({
      requestId: str(row, 'request_id'),
      agent: str(row, 'agent') as Address,
      peer: str(row, 'peer') as Address,
      taskId: optStr(row, 'task_id'),
      timeoutId: optStr(row, 'timeout_id'),
      deadline: str(row, 'deadline'),
      createdAt: str(row, 'created_at'),
    }));
  }

  /** Whether `settle` would end a wait of `agent`. */
  async anyOver(agent: Address, now: Date): Promise<boolean> {
    const result = await this.db.execute({
      sql: `SELECT 1 FROM waits w
            WHERE w.agent = ? AND (w.deadline <= ? OR EXISTS (
              SELECT 1 FROM messages m
              WHERE m.reply_to = w.request_id AND m.to_addr = w.agent))
            LIMIT 1`,
      args: [agent, now.toISOString()],
    });
    return result.rows.length > 0;
  }

  /**
   * Put back the tasks of `agent` that are parked but have no wait left:
   * nothing would ever wake them. Returns how many.
   */
  async unparkOrphans(agent: Address): Promise<number> {
    const ts = new Date().toISOString();
    const result = await this.db.execute({
      sql: `UPDATE messages SET status = 'pending', available_at = ?, updated_at = ?
            WHERE to_addr = ? AND status = 'waiting'
              AND id NOT IN (SELECT task_id FROM waits WHERE task_id IS NOT NULL)`,
      args: [ts, ts, agent],
    });
    return result.rowsAffected;
  }

  /**
   * Drop every wait of `agent` (it is gone): cancel their timeout messages
   * and put their parked tasks back in the queue.
   */
  async clear(agent: Address): Promise<void> {
    const ts = new Date().toISOString();
    await this.db.execute({
      sql: `UPDATE messages SET status = 'cancelled', updated_at = ?
            WHERE status = 'pending'
              AND id IN (SELECT timeout_id FROM waits WHERE agent = ?)`,
      args: [ts, agent],
    });
    await this.db.execute({
      sql: 'DELETE FROM waits WHERE agent = ?',
      args: [agent],
    });
    await this.unparkOrphans(agent);
  }

  /**
   * End the waits of `agent` that got a reply or reached their deadline by
   * `now`, and queue their parked tasks again. Run it in a transaction, so a
   * crash can't end a wait without freeing its task.
   */
  async settle(agent: Address, now: Date): Promise<SettledWait[]> {
    const ts = now.toISOString();
    const replied = await this.db.execute({
      sql: `SELECT DISTINCT w.request_id FROM waits w
            JOIN messages m ON m.reply_to = w.request_id AND m.to_addr = w.agent
            WHERE w.agent = ?`,
      args: [agent],
    });
    const repliedIds = new Set(replied.rows.map(row => str(row, 'request_id')));
    const settled: SettledWait[] = [];
    for (const wait of await this.list(agent)) {
      const outcome = repliedIds.has(wait.requestId)
        ? 'reply'
        : wait.deadline <= ts
          ? 'timeout'
          : undefined;
      if (outcome === undefined) continue;
      await this.db.execute({
        sql: 'DELETE FROM waits WHERE request_id = ?',
        args: [wait.requestId],
      });
      if (outcome === 'reply' && wait.timeoutId !== undefined) {
        await this.db.execute({
          sql: `UPDATE messages SET status = 'cancelled', updated_at = ?
                WHERE id = ? AND status = 'pending'`,
          args: [ts, wait.timeoutId],
        });
      }
      settled.push({ ...wait, outcome });
    }

    // A parked task goes back to the queue once nothing it waits for is open
    for (const taskId of new Set(settled.map(w => w.taskId))) {
      if (taskId === undefined) continue;
      await this.db.execute({
        sql: `UPDATE messages SET status = 'pending', available_at = ?, updated_at = ?
              WHERE id = ? AND status = 'waiting'
                AND NOT EXISTS (SELECT 1 FROM waits WHERE task_id = ?)`,
        args: [ts, ts, taskId, taskId],
      });
    }
    return settled;
  }
}
