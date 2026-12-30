import { fenced } from '@svanschooten/ai-office-core/checks';
import type { EventSink } from '@svanschooten/ai-office-core/events';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { MessageRepository } from '../store/repositories/messages';
import type { BackendFault } from './backend-faults';
import type { BackendWait } from './backend-waits';
import { emitSafely } from './event-bus';
import { notifyUser, notifyUserOnce } from './user-notices';

/** A notice about the same fault is not repeated for this long. */
const REPEAT_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * Tell the user, once, that a backend can't be used and what to do. Faults
 * are only known in memory, so after a restart the same fault is found
 * again: the user is not told twice within a day, unless the backend was
 * resumed in between.
 */
export function reportBackendFault(
  messages: Pick<MessageRepository, 'insert' | 'mailbox'>,
  events: EventSink,
  fault: BackendFault
): void {
  const { backend, model, failure } = fault;
  const what =
    model === undefined
      ? `Backend ${backend}`
      : `Model ${model} on backend ${backend}`;
  Logger.error(`${what} can't be used`, {
    reason: failure.reason,
    error: failure.message,
  });
  emitSafely(events, {
    type: 'backend.unavailable',
    actor: 'system',
    data: { backend, model, reason: failure.reason, error: failure.message },
  });
  // A fault that comes back after the backend was resumed is news
  const dayAgo = new Date(Date.now() - REPEAT_AFTER_MS).toISOString();
  void notifyUserOnce(
    messages,
    {
      notify: {
        kind: 'problems',
        text: `${what} can't be used, and its agents wait`,
      },
      subject: `${what} can't be used`,
      markdown:
        `${what} refused a call (${failure.reason.replace(/_/g, ' ')}):` +
        `\n\n${fenced(failure.message)}\n\nThe agents that use it are paused and their ` +
        'messages wait. Fix the backend, then run ' +
        `\`ai-office backend resume ${backend}\`.`,
      metadata: { backend, model, reason: failure.reason },
    },
    fault.resumedAt !== undefined && fault.resumedAt > dayAgo
      ? fault.resumedAt
      : dayAgo
  );
}

/** Tell the user that work waits for a server that can't be reached. */
export function tellOfWait(
  messages: Pick<MessageRepository, 'insert' | 'onNotice'>,
  { backend, since, error }: BackendWait
): Promise<void> {
  // In the time of this PC, as its owner reads it
  const from = new Date(since).toLocaleString('en-GB', {
    weekday: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });
  return notifyUser(messages, {
    notify: {
      kind: 'problems',
      text: `Backend ${backend} can't be reached, and its agents wait`,
    },
    subject: `Waiting for backend ${backend}`,
    markdown:
      `Backend ${backend} can't be reached since ${from}:` +
      `\n\n${fenced(error)}\n\nThe agents that use it wait, and go on by ` +
      'themselves once it answers. Check that the server runs and that this ' +
      'PC has a network. If its address is wrong, change it: ' +
      `\`ai-office backend update ${backend} --url <address>\`.`,
    metadata: { waitsForBackend: backend },
  });
}
