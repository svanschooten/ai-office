import { newId } from '@ai-office/core/ids';
import { Logger } from '@ai-office/core/logger';
import type { MessageRepository } from '../store/repositories/messages';

/** A notification from the office. */
export interface UserNotice {
  subject: string;
  markdown: string;
  projectId?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
}

/** Put a notification from the office in the user's inbox. Never throws. */
export async function notifyUser(
  messages: Pick<MessageRepository, 'insert'>,
  notice: UserNotice
): Promise<void> {
  const now = new Date().toISOString();
  try {
    await messages.insert(
      {
        id: newId(),
        from: 'ceo',
        to: 'user',
        intent: 'notification',
        createdAt: now,
        ...notice,
      },
      { deliveredAt: now }
    );
  } catch (error) {
    Logger.error('Could not put a notice in the inbox', {
      subject: notice.subject,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Like `notifyUser`, unless a notice with the same metadata was put in the
 * user's inbox since `since` (ISO). For conditions the office only knows in
 * memory, so they are found again after a restart.
 */
export async function notifyUserOnce(
  messages: Pick<MessageRepository, 'insert' | 'mailbox'>,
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
      error: error instanceof Error ? error.message : String(error),
    });
  }
  await notifyUser(messages, notice);
}
