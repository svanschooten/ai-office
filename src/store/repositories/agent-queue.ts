import type { AgentMessage } from '../../core/types';
import type { Executor } from '../database';
import { str } from './rows';

/** Each agent's work queue. The owner is `ceo` or a worker id. */
export class AgentQueueRepository {
  constructor(private readonly db: Executor) {}

  async enqueue(owner: string, message: AgentMessage): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO agent_queue (id, owner, type, sender, payload, priority, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        message.id,
        owner,
        message.type,
        message.sender,
        JSON.stringify(message.payload ?? null),
        message.priority,
        message.createdAt,
      ],
    });
  }

  /** Highest priority first; insertion order within a priority. */
  async list(owner: string): Promise<AgentMessage[]> {
    const result = await this.db.execute({
      sql: `SELECT * FROM agent_queue WHERE owner = ?
            ORDER BY priority DESC, seq ASC`,
      args: [owner],
    });
    return result.rows.map(row => ({
      id: str(row, 'id'),
      type: str(row, 'type'),
      sender: str(row, 'sender'),
      payload: JSON.parse(str(row, 'payload')),
      priority: Number(row['priority']),
      createdAt: str(row, 'created_at'),
    }));
  }

  async remove(owner: string, id: string): Promise<void> {
    await this.db.execute({
      sql: 'DELETE FROM agent_queue WHERE owner = ? AND id = ?',
      args: [owner, id],
    });
  }
}
