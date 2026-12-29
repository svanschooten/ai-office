import { newId } from '@svanschooten/ai-office-core/ids';
import type { EventInput } from '@svanschooten/ai-office-core/events';
import type { Message } from '@svanschooten/ai-office-core/message';
import type { NotificationText } from '@svanschooten/ai-office-core/notifications';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { MessageRepository } from '../store/repositories/messages';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

/** A notification from the office. */
export interface UserNotice {
  subject: string;
  markdown: string;
  projectId?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
  /** What it is told as, to a user who isn't looking. */
  notify: NotificationText;
}

type Notices = Pick<MessageRepository, 'insert' | 'onNotice'>;

/** Put a notification from the office in the user's inbox. Never throws. */
export async function notifyUser(
  messages: Notices,
  { notify, metadata, ...notice }: UserNotice
): Promise<void> {
  const now = new Date().toISOString();
  try {
    const message: Message = {
      id: newId(),
      from: 'ceo',
      to: 'user',
      intent: 'notification',
      createdAt: now,
      ...notice,
      metadata: { ...metadata, notify },
    };
    await messages.insert(message, { deliveredAt: now });
    messages.onNotice?.(message);
  } catch (error) {
    Logger.error('Could not put a notice in the inbox', {
      subject: notice.subject,
      error: errorMessage(error),
    });
  }
}

/**
 * Like `notifyUser`, unless a notice with the same metadata was put in the
 * user's inbox since `since` (ISO). For conditions the office only knows in
 * memory, so they are found again after a restart.
 */
export async function notifyUserOnce(
  messages: Notices & Pick<MessageRepository, 'mailbox'>,
  notice: UserNotice & {
    metadata: Record<string, unknown>;
  },
  since: string
): Promise<void> {
  try {
    const inbox = await messages.mailbox('user');
    const same = (m: (typeof inbox)[number]) =>
      Object.entries(notice.metadata).every(
        ([key, value]) => m.metadata?.[key] === value
      );
    if (inbox.some(m => m.createdAt >= since && same(m))) return;
  } catch (error) {
    Logger.warn('Could not check the inbox for an earlier notice', {
      subject: notice.subject,
      error: errorMessage(error),
    });
  }
  await notifyUser(messages, notice);
}

/**
 * Like `notifyUser`, unless a notice with the same value for `key` in its
 * metadata is still open in the user's inbox.
 */
export async function notifyUserUnlessOpen(
  messages: Notices & Pick<MessageRepository, 'mailbox'>,
  notice: UserNotice & { metadata: Record<string, unknown> },
  key: string
): Promise<void> {
  const open = await messages.mailbox('user').catch(() => []);
  const same = open.some(
    m =>
      (m.status === 'pending' || m.status === 'waiting') &&
      m.metadata?.[key] === notice.metadata[key]
  );
  if (!same) await notifyUser(messages, notice);
}

/** The event that says a message to the user was settled. */
export function closedMessage(
  message: Message,
  status: 'completed' | 'cancelled',
  actor: string
): EventInput<'message.closed'> {
  const { id, from, to, intent, subject, projectId } = message;
  return {
    type: 'message.closed',
    actor,
    projectId,
    data: { messageId: id, from, to, intent, subject, status },
  };
}

/**
 * Mark the notices in the user's inbox with `key` in their metadata done, or
 * only those where it has `value`: what they tell is over. Never throws.
 * Returns those it closed.
 */
export async function resolveNotices(
  messages: Pick<MessageRepository, 'mailbox' | 'setStatus'>,
  key: string,
  value?: string
): Promise<Message[]> {
  const closed: Message[] = [];
  try {
    for (const notice of await messages.mailbox('user')) {
      const found = notice.metadata?.[key];
      if (found === undefined) continue;
      if (value !== undefined && found !== value) continue;
      if (
        await messages.setStatus(notice.id, 'completed', ['pending', 'waiting'])
      ) {
        closed.push(notice);
      }
    }
  } catch (error) {
    Logger.warn('Could not resolve inbox notices', {
      key,
      error: errorMessage(error),
    });
  }
  return closed;
}
