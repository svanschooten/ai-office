import * as fs from 'fs';
import { DatabaseError } from '@ai-office/core/errors';
import type { AgentMessage } from '@ai-office/core/types';
import type { InboxMessage, MessageStatus } from '@ai-office/core/message';
import { Database } from './database';
import { ProjectRepository } from './repositories/projects';
import { TeamRepository } from './repositories/teams';
import { WorkerRepository } from './repositories/workers';
import { ConversationRepository } from './repositories/conversations';
import { AgentQueueRepository } from './repositories/agent-queue';
import { InboxRepository } from './repositories/inbox';
import { MessageRepository } from './repositories/messages';
import { DocRepository } from './repositories/docs';
import { EventRepository } from './repositories/events';
import { UsageRepository } from './repositories/usage';
import { StaffRequestRepository } from './repositories/staff-requests';
import { TemplateVersionRepository } from './repositories/template-versions';
import { OfficeStateRepository } from './repositories/office-state';
import { TaskRepository } from './repositories/tasks';
import { ApiTokenRepository } from './repositories/api-tokens';
import {
  hasLegacyData,
  importLegacyData,
  LegacySources,
} from './legacy-import';

export interface OfficeDatabaseOptions {
  /** Pre-office.db stores to import when office.db is created. */
  legacy?: LegacySources | undefined;
}

/**
 * The office store: one `office.db` and a repository per table. The queue
 * and inbox helpers act on the CEO's queue and the user's inbox, which are
 * views of the one `messages` table.
 */
export class OfficeDatabase {
  readonly db: Database;
  readonly projects: ProjectRepository;
  readonly teams: TeamRepository;
  readonly workers: WorkerRepository;
  readonly conversations: ConversationRepository;
  readonly queue: AgentQueueRepository;
  readonly inbox: InboxRepository;
  readonly messages: MessageRepository;
  readonly docs: DocRepository;
  readonly events: EventRepository;
  readonly usage: UsageRepository;
  readonly staffRequests: StaffRequestRepository;
  readonly templateVersions: TemplateVersionRepository;
  readonly state: OfficeStateRepository;
  readonly tasks: TaskRepository;
  readonly apiTokens: ApiTokenRepository;
  private migrated: Promise<void> | null = null;

  /**
   * @param file Path to `office.db`, or ':memory:'
   */
  constructor(
    file: string,
    private readonly options: OfficeDatabaseOptions = {}
  ) {
    this.db = new Database(file);
    this.projects = new ProjectRepository(this.db);
    this.teams = new TeamRepository(this.db);
    this.workers = new WorkerRepository(this.db);
    this.conversations = new ConversationRepository(this.db);
    this.queue = new AgentQueueRepository(this.db);
    this.inbox = new InboxRepository(this.db);
    this.messages = new MessageRepository(this.db);
    this.docs = new DocRepository(this.db);
    this.events = new EventRepository(this.db);
    this.usage = new UsageRepository(this.db);
    this.staffRequests = new StaffRequestRepository(this.db);
    this.templateVersions = new TemplateVersionRepository(this.db);
    this.state = new OfficeStateRepository(this.db);
    this.tasks = new TaskRepository(this.db);
    this.apiTokens = new ApiTokenRepository(this.db);
  }

  /**
   * Open an existing office.db to read it, without migrating or importing:
   * for tools such as `events verify` that may run next to the daemon.
   */
  static openExisting(file: string): OfficeDatabase {
    if (!fs.existsSync(file)) {
      throw new DatabaseError(`No office database at ${file}`);
    }
    return new OfficeDatabase(file);
  }

  /**
   * Bring the schema up to date. A new database is created and filled from
   * the legacy stores in one transaction. Safe to call more than once.
   */
  initializeSchema(): Promise<void> {
    this.migrated ??= (async () => {
      const legacy = this.options.legacy;
      await this.db.migrate(
        undefined,
        legacy !== undefined && hasLegacyData(legacy)
          ? async tx => {
              await importLegacyData(tx, legacy);
            }
          : undefined
      );
    })();
    return this.migrated;
  }

  async close(): Promise<void> {
    await this.db.close();
  }

  /** Queue an internal task for the CEO. */
  enqueueMessage(message: AgentMessage): Promise<void> {
    return this.queue.enqueue('ceo', message);
  }

  /** The CEO's open queue. */
  getMessages(): Promise<AgentMessage[]> {
    return this.queue.list('ceo');
  }

  addToInbox(message: InboxMessage): Promise<void> {
    return this.inbox.add('user', message);
  }

  getInbox(): Promise<InboxMessage[]> {
    return this.inbox.list('user');
  }

  updateInboxMessageStatus(id: string, status: MessageStatus): Promise<void> {
    return this.inbox.setStatus(id, status);
  }
}
