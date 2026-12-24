/**
 * How what runs in a turn tells the scheduler that the turn stands still, so
 * that others can work meanwhile. The scheduler sets it for each turn.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/** One wait of a turn, for something other than its model. */
export interface TurnWait {
  /** The wait is over: the turn works again, without its slot for now. */
  over(): void;
  /**
   * Take the slot back before the turn goes on to its model. Waits for a
   * free one, or until `signal` stops the turn; it never throws.
   */
  rejoin(signal: AbortSignal | undefined): Promise<void>;
}

export interface TurnSlot {
  /** Give the turn's slot to others while it waits for another sandbox. */
  waitForSandbox(): TurnWait;
}

/** The slot of the turn this runs in, if any. */
export const turnSlot = new AsyncLocalStorage<TurnSlot>();
