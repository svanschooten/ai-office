import { AgentMessage } from '../core/types';

export interface MessageQueuePersistence {
  enqueueMessage(message: AgentMessage): Promise<void>;
  dequeueMessage(id: string): Promise<void>;
  getMessages(): Promise<AgentMessage[]>;
}

export class MessageQueue {
  private messages: AgentMessage[] = [];
  private persistence: MessageQueuePersistence | undefined;

  constructor(persistence?: MessageQueuePersistence) {
    this.persistence = persistence;
  }

  async initialize(): Promise<void> {
    if (this.persistence) {
      this.messages = await this.persistence.getMessages();
      this.sort();
    }
  }

  async enqueue(message: AgentMessage): Promise<void> {
    this.messages.push(message);
    this.sort();
    if (this.persistence) {
      await this.persistence.enqueueMessage(message);
    }
  }

  async dequeue(): Promise<AgentMessage | undefined> {
    const message = this.messages.shift();
    if (message && this.persistence) {
      await this.persistence.dequeueMessage(message.id);
    }
    return message;
  }

  peek(): AgentMessage | undefined {
    return this.messages[0];
  }

  getAll(): AgentMessage[] {
    return [...this.messages];
  }

  isEmpty(): boolean {
    return this.messages.length === 0;
  }

  private sort(): void {
    this.messages.sort((a, b) => {
      if (b.priority !== a.priority) {
        return b.priority - a.priority;
      }
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });
  }
}
