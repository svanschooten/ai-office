/**
 * Central Event Bus for AI.Office
 *
 * Provides a lightweight pub/sub mechanism for inter-agent communication
 * and system-wide event broadcasting. Built on Node.js EventEmitter.
 */

import { EventEmitter } from 'events';

import { Logger } from './logger';

/**
 * Event type identifier
 */
export type EventType = string;

/**
 * Interface for events within the AI.Office system
 */
export interface OfficeEvent<T = unknown> {
  type: EventType;
  sender: string;
  payload: T;
  timestamp: number;
}

/**
 * Type for event handler functions
 */
export type EventHandler<T = unknown> = (
  event: OfficeEvent<T>
) => void | Promise<void>;

/**
 * Central Event Bus for AI.Office
 *
 * Provides a lightweight pub/sub mechanism for inter-agent communication
 * and system-wide event broadcasting. Built on Node.js EventEmitter.
 */
export class EventBus {
  private static instance: EventBus;
  private emitter: EventEmitter;

  /**
   * Private constructor to enforce singleton pattern
   */
  private constructor() {
    this.emitter = new EventEmitter();

    /**
     * Allow more listeners as we might have many workers subscribing to events
     */
    this.emitter.setMaxListeners(100);
  }

  /**
   * Get the singleton instance of the EventBus
   */
  public static getInstance(): EventBus {
    if (!EventBus.instance) {
      EventBus.instance = new EventBus();
    }
    return EventBus.instance;
  }

  /**
   * Subscribe to an event type
   * @param type Event type to subscribe to
   * @param handler Function to call when event is published
   */
  public subscribe<T = unknown>(
    type: EventType,
    handler: EventHandler<T>
  ): void {
    this.emitter.on(type, handler);
  }

  /**
   * Unsubscribe from an event type
   * @param type Event type to unsubscribe from
   * @param handler Handler to remove
   */
  public unsubscribe<T = unknown>(
    type: EventType,
    handler: EventHandler<T>
  ): void {
    this.emitter.off(type, handler);
  }

  /**
   * Publish an event
   * @param event Event to publish
   * @returns Promise that resolves when all handlers have been triggered.
   * Note: This implementation waits for all handlers to complete if they return Promises.
   */
  public async publish<T = unknown>(
    event: Omit<OfficeEvent<T>, 'timestamp'>
  ): Promise<void> {
    const fullEvent: OfficeEvent<T> = {
      ...event,
      timestamp: Date.now(),
    };

    const listeners = this.emitter.listeners(fullEvent.type);

    if (listeners.length > 0) {
      const promises = listeners.map(async listener => {
        try {
          await (listener as EventHandler<T>)(fullEvent);
        } catch (error) {
          Logger.error(`Error in event handler for ${fullEvent.type}`, {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      });
      await Promise.all(promises);
    }
  }

  /**
   * Clear all subscribers. Primarily used for testing.
   */
  public clearAll(): void {
    this.emitter.removeAllListeners();
  }
}
