import { Logger } from './logger';

/**
 * Address types for Message Bus participants
 */
export type Address =
  | 'ceo'
  | 'user'
  | `project:${string}`
  | `team:${string}`
  | `worker:${string}`;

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
  | 'pending'
  | 'reserved'
  | 'processing'
  | 'completed'
  | 'cancelled';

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
   */
  unregister(address: Address): void;
}

/**
 * In-memory implementation of the Message Bus
 */
export class DefaultMessageBus implements MessageBus {
  private endpoints: Map<Address, MessageEndpoint> = new Map();

  async publish(message: Message): Promise<void> {
    const endpoint = this.endpoints.get(message.to);

    if (!endpoint) {
      Logger.warn(`MessageBus: No endpoint registered for address: ${message.to}`, {
        messageId: message.id,
        from: message.from,
      });
      return;
    }

    try {
      await endpoint(message);
    } catch (error) {
      Logger.error(`MessageBus: Error delivering message to ${message.to}`, {
        messageId: message.id,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  register(address: Address, endpoint: MessageEndpoint): void {
    if (this.endpoints.has(address)) {
      Logger.warn(`MessageBus: Overwriting existing endpoint for address: ${address}`);
    }
    this.endpoints.set(address, endpoint);
    Logger.debug(`MessageBus: Registered endpoint for ${address}`);
  }

  unregister(address: Address): void {
    if (this.endpoints.delete(address)) {
      Logger.debug(`MessageBus: Unregistered endpoint for ${address}`);
    }
  }
}
