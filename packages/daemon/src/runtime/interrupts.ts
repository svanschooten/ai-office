/**
 * Control commands and urgent input for working agents.
 */
import { MessagePriority } from '@svanschooten/ai-office-core/types';
import type { StoredMessage } from '@svanschooten/ai-office-core/message';

/** Why a running turn was told to stop. */
export class TurnInterrupted extends Error {
  constructor(readonly reason: string) {
    super(`Turn interrupted: ${reason}`);
    this.name = 'TurnInterrupted';
  }
}

/** `lastError` of a message whose turn was interrupted. */
export const INTERRUPTED = 'interrupted';

/**
 * Whether a message should reach a working agent at its next step, not wait
 * for its next turn: anything from the user, an answer from the CEO (the
 * user's replies come that way) and high-priority notes from the CEO.
 */
export function isUrgent(message: StoredMessage): boolean {
  if (message.lane !== 'mail') return false;
  if (message.from === 'user') return true;
  if (message.from !== 'ceo') return false;
  return (
    message.intent === 'response' ||
    (message.priority ?? MessagePriority.NORMAL) >= MessagePriority.HIGH
  );
}
