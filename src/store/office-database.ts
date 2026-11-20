import * as fs from 'fs';
import { DatabaseError } from '../core/errors';
import type { AgentMessage } from '../core/types';
import type { InboxMessage, MessageStatus } from '../core/message-bus';
import { Database } from './database';
import { ProjectRepository } from './repositories/projects';
import { TeamRepository } from './repositories/teams';
import { WorkerRepository } from './repositories/workers';
import { ConversationRepository } from './repositories/conversations';
import { AgentQueueRepository } from './repositories/agent-queue';
import { InboxRepository } from './repositories/inbox';
import { QuestionRepository, QuestionRecord } from './repositories/questions';
import { DocRepository } from './repositories/docs';
import { EventRepository } from './repositories/events';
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
 * and inbox helpers act on the CEO's queue and the user's inbox.
 */
export class OfficeDatabase {
  readonly db: Database;
  readonly projects: ProjectRepository;
  readonly teams: TeamRepository;
  readonly workers: WorkerRepository;
  readonly conversations: ConversationRepository;
  readonly queue: AgentQueueRepository;
  readonly inbox: InboxRepository;
  readonly questions: QuestionRepository;
  readonly docs: DocRepository;
  readonly events: EventRepository;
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
    this.questions = new QuestionRepository(this.db);
    this.docs = new DocRepository(this.db);
    this.events = new EventRepository(this.db);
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

  enqueueMessage(message: AgentMessage): Promise<void> {
    return this.queue.enqueue('ceo', message);
  }

  getMessages(): Promise<AgentMessage[]> {
    return this.queue.list('ceo');
  }

  dequeueMessage(id: string): Promise<void> {
    return this.queue.remove('ceo', id);
  }

  addToInbox(message: InboxMessage): Promise<void> {
    return this.inbox.add('user', message);
  }

  getInbox(): Promise<InboxMessage[]> {
    return this.inbox.list('user');
  }

  updateInboxMessageStatus(id: string, status: MessageStatus): Promise<void> {
    return this.inbox.setStatus('user', id, status);
  }

  addQuestion(question: Omit<QuestionRecord, 'createdAt'>): Promise<void> {
    return this.questions.add(question);
  }

  getQuestions(): Promise<QuestionRecord[]> {
    return this.questions.list();
  }

  deleteQuestion(id: string): Promise<void> {
    return this.questions.delete(id);
  }
}
