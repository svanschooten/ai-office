import { Logger } from './logger';
import { EventInput, EventSink, MessageEventData, NO_EVENTS } from './events';

/**
 * Address types for Message Bus participants
 */
export type Address = 'ceo' | 'user' | `project:${string}` | `worker:${string}`;

/**
 * Message intents for high-level reasoning
 */
export type MessageIntent =
  | 'inform'
  | 'request'
  | 'delegate'
  | 'response'
  | 'approval'
  | 'escalation'
  | 'notification';

/**
 * Core Message structure
 */
export interface Message {
  id: string;

  from: Address;
  to: Address;

  intent: MessageIntent;

  subject: string;

  markdown: string;

  replyTo?: string | undefined;
  priority?: number | undefined;
  createdAt: string;

  metadata?: Record<string, unknown> | undefined;
}

/**
 * Status of a message in an inbox
 */
export type MessageStatus =
  'pending' | 'reserved' | 'processing' | 'completed' | 'cancelled';

/**
 * Message stored in a participant's inbox
 */
export interface InboxMessage extends Message {
  status: MessageStatus;
  receivedAt: string;
}

/**
 * Callback for receiving messages
 */
export type MessageEndpoint = (message: Message) => Promise<void>;

/**
 * Message Bus interface
 */
export interface MessageBus {
  /**
   * Publish a message to the bus
   */
  publish(message: Message): Promise<void>;

  /**
   * Register a participant address with an endpoint
   */
  register(address: Address, endpoint: MessageEndpoint): void;

  /**
   * Unregister a participant address
   * @param address Address to unregister
   * @param endpoint Optional specific endpoint to unregister. If not provided, all endpoints for the address are removed.
   */
  unregister(address: Address, endpoint?: MessageEndpoint): void;
}

/**
 * In-memory implementation of the Message Bus
 */
export class DefaultMessageBus implements MessageBus {
  private endpoints: Map<Address, Set<MessageEndpoint>> = new Map();

  /** @param events Records message.sent, .delivered and .failed */
  constructor(private readonly events: EventSink = NO_EVENTS) {}

  async publish(message: Message): Promise<void> {
    const endpoints = this.endpoints.get(message.to);
    const data: MessageEventData = {
      messageId: message.id,
      from: message.from,
      to: message.to,
      intent: message.intent,
      subject: message.subject,
    };

    if (!endpoints || endpoints.size === 0) {
      Logger.warn(
        `MessageBus: No endpoint registered for address: ${message.to}`,
        {
          messageId: message.id,
          from: message.from,
        }
      );
      this.record(message, {
        type: 'message.failed',
        actor: message.from,
        data: { ...data, reason: 'no recipient registered' },
      });
      return;
    }

    this.record(message, { type: 'message.sent', actor: message.from, data });
    const onError = (error: unknown): void => {
      const reason = error instanceof Error ? error.message : String(error);
      Logger.error(`MessageBus: Error delivering message to ${message.to}`, {
        messageId: message.id,
        error: reason,
      });
      this.record(message, {
        type: 'message.failed',
        actor: message.from,
        data: { ...data, reason },
      });
    };
    const onDelivered = (): void => {
      this.record(message, {
        type: 'message.delivered',
        actor: message.from,
        data,
      });
    };
    for (const endpoint of Array.from(endpoints)) {
      try {
        Promise.resolve(endpoint(message)).then(onDelivered, onError);
      } catch (error) {
        onError(error);
      }
    }

    // Do not await delivery to avoid deadlocks and coupling sender/receiver processing time.
    // The promises are already running and will catch their own errors.
  }

  /** Record a message event; a failure to record never fails delivery. */
  private record(message: Message, event: EventInput): void {
    const projectId = message.to.startsWith('project:')
      ? message.to.slice('project:'.length)
      : undefined;
    this.events.emit({ ...event, projectId } as EventInput).catch(error => {
      Logger.error('MessageBus: failed to record event', {
        type: event.type,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  register(address: Address, endpoint: MessageEndpoint): void {
    let endpoints = this.endpoints.get(address);

    if (!endpoints) {
      endpoints = new Set();
      this.endpoints.set(address, endpoints);
    }

    // For unique addresses, warn if multiple endpoints are registered
    const isUnique =
      address === 'ceo' || address === 'user' || address.startsWith('worker:');

    if (isUnique && endpoints.size > 0 && !endpoints.has(endpoint)) {
      Logger.warn(
        `MessageBus: Multiple endpoints registered for unique address: ${address}`
      );
    }

    endpoints.add(endpoint);
    Logger.debug(`MessageBus: Registered endpoint for ${address}`);
  }

  unregister(address: Address, endpoint?: MessageEndpoint): void {
    if (!endpoint) {
      if (this.endpoints.delete(address)) {
        Logger.debug(`MessageBus: Unregistered all endpoints for ${address}`);
      }
      return;
    }

    const endpoints = this.endpoints.get(address);
    if (endpoints) {
      if (endpoints.delete(endpoint)) {
        Logger.debug(`MessageBus: Unregistered endpoint for ${address}`);
        if (endpoints.size === 0) {
          this.endpoints.delete(address);
        }
      }
    }
  }
}
