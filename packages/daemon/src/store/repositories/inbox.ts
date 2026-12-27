import type {
  InboxMessage,
  MessageStatus,
} from '@svanschooten/ai-office-core/message';
import type { Executor } from '../database';
import { MessageRepository, toInboxMessage } from './messages';

/** The address an inbox owner (`user`, `ceo` or a worker id) is known by. */
export function ownerAddress(owner: string): string {
  return owner === 'user' || owner === 'ceo' || owner.includes(':')
    ? owner
    : `worker:${owner}`;
}

/**
 * Inboxes as a view of the `messages` table. A message already stored (it was
 * sent through the message service) keeps its row; only its status is set.
 */
export class InboxRepository {
  private readonly messages: MessageRepository;

  constructor(db: Executor) {
    this.messages = new MessageRepository(db);
  }

  async add(owner: string, message: InboxMessage): Promise<void> {
    // A question for the user waits for the user, not for the CEO
    const isQuestion =
      message.to === 'ceo' &&
      message.intent === 'request' &&
      message.subject === 'Question';
    const status: MessageStatus =
      owner === 'user' && isQuestion && message.status === 'pending'
        ? 'awaiting_user'
        : message.status;
    // An agent's copy is addressed to the agent, whatever address it was
    // sent to (a project or a role), so it is in that agent's queue
    const to = owner === 'user' ? message.to : ownerAddress(owner);
    const inserted = await this.messages.insert(
      { ...message, to: to as InboxMessage['to'] },
      { status, deliveredAt: message.receivedAt }
    );
    if (!inserted) await this.messages.setStatus(message.id, status);
  }

  /** Newest first. */
  async list(owner: string): Promise<InboxMessage[]> {
    const rows =
      owner === 'user'
        ? await this.messages.userInbox()
        : await this.messages.mailbox(ownerAddress(owner));
    // An agent's own tasks are queue entries, not mail
    return rows
      .filter(row => row.metadata?.['internal'] !== true)
      .map(toInboxMessage);
  }

  async setStatus(id: string, status: MessageStatus): Promise<void> {
    await this.messages.setStatus(id, status);
  }
}
