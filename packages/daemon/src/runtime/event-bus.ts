import type {
  EventInput,
  EventSink,
  EventType,
  OfficeEvent,
} from '@svanschooten/ai-office-core/events';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { EventRepository } from '../store/repositories/events';
import type { Executor } from '../store/database';
import { errorMessage } from '@svanschooten/ai-office-core/errors';

export type EventListener = (event: OfficeEvent) => void | Promise<void>;

/**
 * Records events and fans them out. An event is committed to the database
 * first; only then are in-process subscribers (scheduler, stream) told.
 */
export class EventBus implements EventSink {
  private readonly listeners = new Set<EventListener>();

  constructor(
    private readonly store: Pick<EventRepository, 'append' | 'appendIn'>
  ) {}

  /** Commit an event, then notify subscribers. Rejects if the commit fails. */
  async emit<T extends EventType>(
    input: EventInput<T>
  ): Promise<OfficeEvent<T>> {
    const event = await this.store.append(input);
    this.notify(event as OfficeEvent);
    return event;
  }

  /**
   * Append an event inside the caller's transaction. Subscribers are not told:
   * call `publish` once the transaction has committed.
   */
  appendIn<T extends EventType>(
    tx: Executor,
    input: EventInput<T>
  ): Promise<OfficeEvent<T>> {
    return this.store.appendIn(tx, input);
  }

  /** Tell subscribers about events committed with `appendIn`. */
  publish(event: OfficeEvent): void {
    this.notify(event);
  }

  private notify(event: OfficeEvent): void {
    for (const listener of Array.from(this.listeners)) {
      try {
        Promise.resolve(listener(event)).catch(error =>
          this.listenerFailed(event, error)
        );
      } catch (error) {
        this.listenerFailed(event, error);
      }
    }
  }

  /** Listen for committed events. Returns a function that unsubscribes. */
  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private listenerFailed(event: OfficeEvent, error: unknown): void {
    Logger.error('EventBus: subscriber failed', {
      seq: event.seq,
      type: event.type,
      error: errorMessage(error),
    });
  }
}

/**
 * Emit without waiting and without failing the caller. For places where the
 * event is a side note to the work, not part of it; the failure is logged.
 */
export function emitSafely(sink: EventSink, input: EventInput): void {
  sink.emit(input).catch(error => {
    Logger.error('Failed to record event', {
      type: input.type,
      error: errorMessage(error),
    });
  });
}
