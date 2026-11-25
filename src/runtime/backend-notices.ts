import type { EventSink } from '../core/events';
import { newId } from '../core/ids';
import { Logger } from '../core/logger';
import type { MessageRepository } from '../store/repositories/messages';
import type { BackendFault } from './backend-faults';
import { emitSafely } from './event-bus';

/** Tell the user, once, that a backend can't be used and what to do. */
export function reportBackendFault(
  messages: Pick<MessageRepository, 'insert'>,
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
  messages
    .insert(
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
        metadata: { backend },
      },
      { deliveredAt: now }
    )
    .catch((error: unknown) => {
      Logger.error('Could not put a backend notice in the inbox', {
        error: error instanceof Error ? error.message : String(error),
      });
    });
}
