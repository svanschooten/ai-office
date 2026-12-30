import { Database } from '../store/database';
import { MessageRepository, toMessage } from '../store/repositories/messages';
import type { WorkerRepository } from '../store/repositories/workers';
import type {
  Address,
  Message,
  StoredMessage,
} from '@svanschooten/ai-office-core/message';
import type {
  MessageBus,
  MessageEndpoint,
} from '@svanschooten/ai-office-core/message-bus';
import { defaultLane } from '@svanschooten/ai-office-core/message';
import { EventSink, NO_EVENTS } from '@svanschooten/ai-office-core/events';
import {
  UnknownAddressError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { newId } from '@svanschooten/ai-office-core/ids';
import { isProjectManager } from '@svanschooten/ai-office-core/roles';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { emitSafely } from './event-bus';

export interface MessageServiceDeps {
  database: Database;
  workers: Pick<WorkerRepository, 'listActive' | 'get'>;
  events?: EventSink | undefined;
}

/**
 * The message bus backed by the `messages` table. `send` stores a message
 * for each recipient in one transaction before anything is delivered, so a
 * message to a recipient that is offline, or lost in a crash, is still there
 * and is delivered when the recipient registers again (`deliverPending`).
 *
 * Nothing here calls into a recipient's handler on the sender's stack:
 * handlers are started, not awaited. Subscribers to the `message.sent` event
 * (the scheduler) are woken once the rows are committed.
 */
export class MessageService implements MessageBus {
  private readonly endpoints = new Map<Address, Set<MessageEndpoint>>();
  /** Messages being handed to an endpoint right now. */
  private readonly inFlight = new Set<string>();
  private readonly events: EventSink;

  constructor(private readonly deps: MessageServiceDeps) {
    this.events = deps.events ?? NO_EVENTS;
  }

  async publish(message: Message): Promise<void> {
    await this.send(message);
  }

  /**
   * Validate the address, store one row per recipient and start delivery.
   * Rejects if the address does not resolve to anyone.
   */
  async send(message: Message): Promise<StoredMessage[]> {
    let recipients: Address[];
    try {
      recipients = await this.resolve(message.to, message.from);
    } catch (error) {
      emitSafely(this.events, {
        type: 'message.failed',
        actor: message.from,
        projectId: message.projectId,
        data: {
          ...eventData(message),
          reason: errorMessage(error),
        },
      });
      throw error;
    }

    if (recipients.length === 0) {
      // A project with nobody in it but the sender: nothing to store
      Logger.warn(`MessageService: nobody to deliver to at ${message.to}`, {
        messageId: message.id,
      });
      emitSafely(this.events, {
        type: 'message.failed',
        actor: message.from,
        projectId: message.projectId,
        data: { ...eventData(message), reason: 'no recipients' },
      });
      return [];
    }

    const fanOut = recipients.length > 1;
    const stored = await this.deps.database.transaction(async tx => {
      const repo = new MessageRepository(tx);
      const rows: StoredMessage[] = [];
      for (const to of recipients) {
        const id = fanOut ? newId() : message.id;
        await repo.insert(
          {
            ...message,
            id,
            to,
            lane: message.lane ?? defaultLane(message.intent),
            threadId: message.threadId ?? message.replyTo ?? message.id,
            metadata: fanOut
              ? { ...message.metadata, sentTo: message.to }
              : message.metadata,
          },
          // The user's inbox is the table itself: nothing to hand over
          { deliveredAt: to === 'user' ? message.createdAt : undefined }
        );
        const row = await repo.get(id);
        if (row !== undefined) rows.push(row);
      }
      return rows;
    });

    for (const row of stored) {
      emitSafely(this.events, {
        type: 'message.sent',
        actor: row.from,
        projectId: row.projectId,
        data: eventData(row),
      });
    }
    for (const row of stored) this.dispatch(row);
    return stored;
  }

  register(address: Address, endpoint: MessageEndpoint): void {
    let endpoints = this.endpoints.get(address);
    if (endpoints === undefined) {
      endpoints = new Set();
      this.endpoints.set(address, endpoints);
    }
    endpoints.add(endpoint);
    Logger.debug(`MessageService: registered endpoint for ${address}`);
  }

  unregister(address: Address, endpoint?: MessageEndpoint): void {
    if (endpoint === undefined) {
      this.endpoints.delete(address);
      return;
    }
    const endpoints = this.endpoints.get(address);
    if (endpoints?.delete(endpoint) === true && endpoints.size === 0) {
      this.endpoints.delete(address);
    }
  }

  /**
   * Hand `address` the messages sent to it while nobody was registered, or
   * that were lost in a crash. Call it once the recipient is ready for them.
   */
  async deliverPending(address: Address): Promise<void> {
    const rows = await new MessageRepository(this.deps.database).undelivered(
      address
    );
    for (const row of rows) this.dispatch(row);
  }

  /**
   * The concrete recipients of an address, resolved now: a name or a
   * position becomes worker ids, so a later rename or hire changes nothing
   * about messages already sent. A worker reaches its own project, the CEO
   * and the user, and nobody else, whatever address it uses.
   */
  async resolve(to: Address, from?: Address): Promise<Address[]> {
    if (to === 'ceo' || to === 'user') return [to];
    const everyone = (await this.deps.workers.listActive()).map(w => ({
      id: w.config.id,
      name: w.config.name,
      position: w.config.position,
      project: w.currentProject ?? w.config.current_project ?? undefined,
      manager: isProjectManager(w.config),
      lead: w.config.lead === true,
      workstream: w.config.workstream,
    }));
    const byWorker = from?.startsWith('worker:') === true;
    // One that left is still the sender of news about its tasks
    const sender = byWorker
      ? await this.deps.workers.get(from!.slice('worker:'.length))
      : undefined;
    const home =
      sender?.currentProject ?? sender?.config.current_project ?? undefined;
    const workers = !byWorker
      ? everyone
      : everyone.filter(
          w =>
            `worker:${w.id}` === from ||
            (home !== undefined && w.project === home)
        );
    const unknown = (reason: string) =>
      new UnknownAddressError(
        to,
        byWorker
          ? `${reason} in your project. ${whomToWrite(
              workers.filter(w => `worker:${w.id}` !== from)
            )}`
          : reason
      );
    const ids = (list: typeof everyone): Address[] =>
      list.map(w => `worker:${w.id}` as const);

    const [kind, ...rest] = to.split(':');
    const target = rest.join(':');
    if (target === '') throw new UnknownAddressError(to, 'malformed address');

    switch (kind) {
      case 'worker': {
        const found =
          workers.find(w => w.id === target) ??
          workers.find(w => w.name.toLowerCase() === target.toLowerCase());
        if (found !== undefined) return ids([found]);
        // `worker:<position>` addresses everyone in that role. A worker
        // means its own project's; the CEO or the user, every project's.
        const holders = workers.filter(
          w => w.position === target && `worker:${w.id}` !== from
        );
        if (holders.length > 0) return ids(holders);
        throw unknown('no such worker or position');
      }
      case 'position': {
        const [position, project] = target.split('@');
        const found = workers.filter(
          w => w.position === position && w.project === project
        );
        if (found.length === 0) {
          throw unknown('nobody holds that position');
        }
        return ids(found);
      }
      case 'pm': {
        // One manager: the sender's workstream's, else the lead
        const managers = workers.filter(
          w => w.project === target && w.manager && `worker:${w.id}` !== from
        );
        const asker = workers.find(w => `worker:${w.id}` === from);
        const own =
          asker === undefined || asker.manager
            ? undefined
            : managers.find(
                w =>
                  w.workstream !== undefined &&
                  w.workstream === asker.workstream
              );
        const found = own ?? managers.find(w => w.lead) ?? managers[0];
        if (found === undefined) {
          throw byWorker
            ? unknown('no such project manager')
            : new UnknownAddressError(to, 'the project has no project manager');
        }
        return ids([found]);
      }
      case 'project': {
        if (byWorker && target !== home) throw unknown('no such project');
        const members = ids(workers.filter(w => w.project === target));
        return ['ceo' as Address, ...members].filter(a => a !== from);
      }
      default:
        throw new UnknownAddressError(to, 'unknown kind of address');
    }
  }

  /** Start handing a stored message to the endpoints registered for it. */
  private dispatch(row: StoredMessage): void {
    if (row.deliveredAt !== undefined || this.inFlight.has(row.id)) return;
    const endpoints = this.endpoints.get(row.to);
    if (endpoints === undefined || endpoints.size === 0) return;

    this.inFlight.add(row.id);
    const message = toMessage(row);
    const results = Array.from(endpoints).map(endpoint => {
      try {
        return Promise.resolve(endpoint(message));
      } catch (error) {
        return Promise.reject(error);
      }
    });
    void Promise.all(results).then(
      async () => {
        this.inFlight.delete(row.id);
        await this.finish(row, undefined);
      },
      async (error: unknown) => {
        this.inFlight.delete(row.id);
        await this.finish(row, error);
      }
    );
  }

  private async finish(row: StoredMessage, error: unknown): Promise<void> {
    try {
      const repo = new MessageRepository(this.deps.database);
      if (error === undefined) {
        await repo.markDelivered(row.id);
        emitSafely(this.events, {
          type: 'message.delivered',
          actor: row.from,
          projectId: row.projectId,
          data: eventData(row),
        });
        return;
      }
      const reason = errorMessage(error);
      Logger.error(`MessageService: error delivering message to ${row.to}`, {
        messageId: row.id,
        error: reason,
      });
      await repo.recordAttempt(row.id);
      emitSafely(this.events, {
        type: 'message.failed',
        actor: row.from,
        projectId: row.projectId,
        data: { ...eventData(row), reason },
      });
    } catch (storeError) {
      // The store is closed or failing: the row stays undelivered
      Logger.error('MessageService: could not record delivery', {
        messageId: row.id,
        error: errorMessage(storeError),
      });
    }
  }
}

/** Told to a model whose message can't go where it wanted. */
function whomToWrite(
  team: readonly { id: string; name: string; position: string }[]
): string {
  const names = team.map(w => `${w.name} (${w.position}, '${w.id}')`);
  return `You can write only to ${
    names.length === 0
      ? 'the CEO'
      : `the workers of your own project: ${names.join(', ')}; and to the CEO`
  } ('ceo'). Ask the user with ask_user.`;
}

function eventData(message: Message) {
  return {
    messageId: message.id,
    from: message.from,
    to: message.to,
    intent: message.intent,
    subject: message.subject,
  };
}
