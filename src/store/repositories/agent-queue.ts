import type { AgentMessage } from '../../core/types';
import { AgentMessageType, MessagePriority } from '../../core/types';
import type { Address, StoredMessage } from '../../core/message';
import { OPEN_STATUSES } from '../../core/message';
import type { Executor } from '../database';
import { MessageRepository, toMessage } from './messages';
import { ownerAddress } from './inbox';

/**
 * Each agent's work queue, as a view of the `messages` table: the open
 * messages addressed to it that it has taken. A bus message is its own queue
 * entry; an internal task (analyse a project, for example) is stored as a task
 * message from the agent to itself.
 */
export class AgentQueueRepository {
  private readonly messages: MessageRepository;

  constructor(db: Executor) {
    this.messages = new MessageRepository(db);
  }

  async enqueue(owner: string, message: AgentMessage): Promise<void> {
    // A message from the bus is stored already
    const stored = await this.messages.insert(
      {
        id: message.id,
        from: message.sender as Address,
        to: ownerAddress(owner) as Address,
        lane: 'task',
        intent: 'request',
        subject: message.type,
        markdown: '',
        priority: message.priority,
        createdAt: message.createdAt,
        metadata: {
          internal: true,
          type: message.type,
          payload: message.payload ?? null,
        },
      },
      { deliveredAt: message.createdAt }
    );
    if (!stored) await this.messages.markDelivered(message.id);
  }

  /** Highest priority first; the order sent within a priority. */
  async list(owner: string): Promise<AgentMessage[]> {
    const queued = await this.messages.queue(ownerAddress(owner));
    return queued.map(toAgentMessage);
  }

  /** The agent is done with this entry. */
  async remove(_owner: string, id: string): Promise<void> {
    await this.messages.setStatus(id, 'completed', OPEN_STATUSES);
  }
}

function toAgentMessage(stored: StoredMessage): AgentMessage {
  if (stored.metadata?.['internal'] === true) {
    return {
      id: stored.id,
      type: String(stored.metadata['type']),
      sender: stored.from,
      payload: stored.metadata['payload'],
      priority: stored.priority ?? MessagePriority.NORMAL,
      createdAt: stored.createdAt,
    };
  }
  return {
    id: stored.id,
    type:
      stored.lane === 'task'
        ? AgentMessageType.EXECUTE_TASK
        : AgentMessageType.PEER_MESSAGE,
    sender: stored.from,
    payload: toMessage(stored),
    priority: stored.priority ?? MessagePriority.NORMAL,
    createdAt: stored.createdAt,
  };
}
