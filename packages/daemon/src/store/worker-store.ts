import type {
  AgentMessage,
  WorkerState,
} from '@svanschooten/ai-office-core/types';
import type {
  WorkerEvent,
  WorkerState as WorkerStatus,
} from '@svanschooten/ai-office-core/lifecycle';
import { LifecycleService } from './lifecycle-service';
import type {
  Address,
  InboxMessage,
  Message,
  MessageStatus,
  StoredMessage,
} from '@svanschooten/ai-office-core/message';
import { Wait, WaitRepository } from './repositories/waits';
import { MessageLeases } from './repositories/message-leases';
import type { ConversationRepository } from './repositories/conversations';
import type { Database } from './database';
import type { OfficeDatabase } from './office-database';
import { EventSink, NO_EVENTS } from '@svanschooten/ai-office-core/events';
import {
  type WorkerConfig,
  type WorkerRecord,
  WorkerRepository,
} from './repositories/workers';

/**
 * One worker's view of the office store: its state, conversation, queue and
 * inbox. All rows live in office.db, keyed by the worker id.
 */
export class WorkerStore {
  private readonly lifecycle: LifecycleService;

  constructor(
    private readonly store: OfficeDatabase,
    readonly workerId: string,
    events: EventSink = NO_EVENTS
  ) {
    this.lifecycle = new LifecycleService({ database: store, events });
  }

  /** The schema is migrated by the office; nothing to do per worker. */
  async initializeSchema(): Promise<void> {
    await this.store.initializeSchema();
  }

  /** The office owns the connection; nothing to close per worker. */
  async close(): Promise<void> {}

  /**
   * Save a worker's config (a new worker starts `hired`) and the parts of its
   * state other than its status, which only `transition` changes.
   */
  async updateState(
    id: string,
    state: Partial<Omit<WorkerState, 'id' | 'updatedAt' | 'status'>>,
    config?: WorkerConfig
  ): Promise<void> {
    if (config !== undefined) await this.store.workers.saveConfig(config);
    await this.store.workers.updateState(id, state);
  }

  /** Apply a lifecycle event to this worker; returns its new status. */
  transition(event: WorkerEvent): Promise<WorkerStatus> {
    return this.lifecycle.worker(this.workerId, event);
  }

  /** The worker's status, as stored. */
  async status(): Promise<WorkerStatus | undefined> {
    return (await this.store.workers.get(this.workerId))?.status;
  }

  /** The same, as last committed: a look that waits for no transaction. */
  async lastStatus(): Promise<WorkerStatus | undefined> {
    const workers = new WorkerRepository(this.store.db.reads);
    return (await workers.get(this.workerId))?.status;
  }

  getState(id: string): Promise<WorkerRecord | undefined> {
    return this.store.workers.get(id);
  }

  addConversationMessage(
    role: string,
    content: string,
    metadata?: unknown
  ): Promise<void> {
    return this.store.conversations.append(
      this.workerId,
      role,
      content,
      metadata
    );
  }

  /** The conversation store, for the worker's prompt context. */
  get conversations(): ConversationRepository {
    return this.store.conversations;
  }

  async getConversationHistory() {
    return this.store.conversations.list(this.workerId);
  }

  /** The office database, for the turn runner. */
  get database(): Database {
    return this.store.db;
  }

  /** The worker's open queue. */
  getMessages(): Promise<AgentMessage[]> {
    return this.store.queue.list(this.workerId);
  }

  /** A message this worker received, by id or its short form. */
  received(ref: string): Promise<StoredMessage | undefined> {
    return this.store.messages.findFor(`worker:${this.workerId}`, ref);
  }

  /** Store a message the worker received; see `MessageRepository.receive`. */
  receive(message: Message, status?: MessageStatus): Promise<string> {
    return this.store.messages.receive(
      `worker:${this.workerId}`,
      message,
      status
    );
  }

  /** This worker's questions for the user that are not answered yet. */
  openQuestions(): Promise<StoredMessage[]> {
    return this.store.messages.openQuestions(`worker:${this.workerId}`);
  }

  /** The replies this worker waits for. */
  waits(): Promise<Wait[]> {
    return new WaitRepository(this.store.db).list(`worker:${this.workerId}`);
  }

  /** Drop the worker's waits (it is terminated). */
  clearWaits(): Promise<void> {
    return new WaitRepository(this.store.db).clear(`worker:${this.workerId}`);
  }

  /** How many open messages `address` has: how busy it is. */
  async openCount(address: Address): Promise<number> {
    return (await new MessageLeases(this.store.db).open(address)).length;
  }

  addToInbox(message: InboxMessage): Promise<void> {
    return this.store.inbox.add(this.workerId, message);
  }

  getInbox(): Promise<InboxMessage[]> {
    return this.store.inbox.list(this.workerId);
  }

  updateInboxMessageStatus(id: string, status: MessageStatus): Promise<void> {
    return this.store.inbox.setStatus(id, status);
  }
}
