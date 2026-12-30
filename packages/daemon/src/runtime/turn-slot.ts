/**
 * How what runs in a turn tells the scheduler that the turn stands still, so
 * that others can work meanwhile. The scheduler sets it for each turn.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/** For another sandbox of its project, or for `room` on this PC. */
export type SandboxWaitReason = 'sandbox' | 'room';

/** One wait of a turn, for something other than its model. */
export interface TurnWait {
  /** It waits on, for this. */
  on(reason: SandboxWaitReason): void;
  /** The wait is over: the turn works again, without its slot for now. */
  over(): void;
  /**
   * Take the slot back before the turn goes on to its model. Waits for a
   * free one, or until `signal` stops the turn; it never throws.
   */
  rejoin(signal: AbortSignal | undefined): Promise<void>;
}

export interface TurnSlot {
  /** Give the turn's slot to others while a sandbox can't start yet. */
  waitForSandbox(reason?: SandboxWaitReason): TurnWait;
}

/** The slot of the turn this runs in, if any. */
export const turnSlot = new AsyncLocalStorage<TurnSlot>();
