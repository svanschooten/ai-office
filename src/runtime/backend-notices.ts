import type { EventSink } from '../core/events';
import { newId } from '../core/ids';
import { Logger } from '../core/logger';
import type { MessageRepository } from '../store/repositories/messages';
import type { BackendFault } from './backend-faults';
import { emitSafely } from './event-bus';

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
  const now = new Date().toISOString();
  const told = async (): Promise<boolean> => {
    // A fault that comes back after the backend was resumed is news
    const dayAgo = new Date(Date.now() - REPEAT_AFTER_MS).toISOString();
    const since =
      fault.resumedAt !== undefined && fault.resumedAt > dayAgo
        ? fault.resumedAt
        : dayAgo;
    const inbox = await messages.mailbox('user');
    return inbox.some(
      m =>
        m.createdAt >= since &&
        m.metadata?.['backend'] === backend &&
        m.metadata['model'] === model &&
        m.metadata['reason'] === failure.reason
    );
  };
  told()
    .then(async already => {
      if (already) return;
      await messages.insert(
        {
          id: newId(),
          from: 'ceo',
          to: 'user',
          intent: 'notification',
          subject: `${what} can't be used`,
          markdown:
            `${what} refused a call (${failure.reason.replace(/_/g, ' ')}): ` +
            `${failure.message}\n\nThe agents that use it are paused and their ` +
            'messages wait. Fix the backend, then run ' +
            `\`ai-office backend resume ${backend}\`.`,
          createdAt: now,
          metadata: { backend, model, reason: failure.reason },
        },
        { deliveredAt: now }
      );
    })
    .catch((error: unknown) => {
      Logger.error('Could not put a backend notice in the inbox', {
        error: error instanceof Error ? error.message : String(error),
      });
    });
}
