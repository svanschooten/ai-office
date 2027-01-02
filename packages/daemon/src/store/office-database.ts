import * as fs from 'fs';
import { DatabaseError } from '@svanschooten/ai-office-core/errors';
import type { AgentMessage } from '@svanschooten/ai-office-core/types';
import type {
  InboxMessage,
  MessageStatus,
} from '@svanschooten/ai-office-core/message';
import { Database } from './database';
import { AttachmentRepository } from './repositories/attachments';
import { PhoneRepository } from './repositories/phones';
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
import { PlaybookVersionRepository } from './repositories/playbook-versions';
import { OfficeStateRepository } from './repositories/office-state';
import { TaskRepository } from './repositories/tasks';
import { LessonProposalRepository } from './repositories/lesson-proposals';
import { ApiTokenRepository } from './repositories/api-tokens';
import { AuthSessionRepository } from './repositories/auth-sessions';
import { MemoryRepository } from './repositories/memory';
import { CommitRepository } from './repositories/commits';
import { RoutineRepository } from './repositories/routines';
import { ConnectionRepository } from './repositories/connections';
import { ConnectionCallRepository } from './repositories/connection-calls';
import { CheckpointRepository } from './repositories/checkpoints';
import { SavePointRepository } from './repositories/save-points';

/** What to do about an office that only has the database of 0.1.0. */
export function cannotImport(oldDb: string): string {
  return (
    `This office is still on version 0.1.0 (${oldDb}), which this version can't import. ` +
    'Start version 0.2.1 once, then this one again. ' +
    'To begin with an empty office instead, move that file away.'
  );
}

export interface OfficeDatabaseOptions {
  /**
   * The database of 0.1.0. While it is there no new office.db is made: only
   * 0.2 can import it, and an empty office would look like lost work.
   */
  oldDb?: string | undefined;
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
  readonly playbookVersions: PlaybookVersionRepository;
  readonly state: OfficeStateRepository;
  readonly tasks: TaskRepository;
  readonly lessonProposals: LessonProposalRepository;
  readonly apiTokens: ApiTokenRepository;
  readonly authSessions: AuthSessionRepository;
  readonly attachments: AttachmentRepository;
  readonly phones: PhoneRepository;
  readonly savePoints: SavePointRepository;
  readonly routines: RoutineRepository;
  readonly connections: ConnectionRepository;
  readonly connectionCalls: ConnectionCallRepository;
  readonly memory: MemoryRepository;
  readonly commits: CommitRepository;
  readonly checkpoints: CheckpointRepository;
  private migrated: Promise<void> | null = null;

  /**
   * @param file Path to `office.db`, or ':memory:'
   */
  constructor(
    file: string,
    private readonly options: OfficeDatabaseOptions = {},
    access: { readOnly?: boolean } = {}
  ) {
    this.db = new Database(file, access);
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
    this.playbookVersions = new PlaybookVersionRepository(this.db);
    this.state = new OfficeStateRepository(this.db);
    this.tasks = new TaskRepository(this.db);
    this.lessonProposals = new LessonProposalRepository(this.db);
    this.apiTokens = new ApiTokenRepository(this.db);
    this.authSessions = new AuthSessionRepository(this.db);
    this.attachments = new AttachmentRepository(this.db);
    this.phones = new PhoneRepository(this.db);
    this.savePoints = new SavePointRepository(this.db);
    this.routines = new RoutineRepository(this.db);
    this.connections = new ConnectionRepository(this.db);
    this.connectionCalls = new ConnectionCallRepository(this.db);
    this.memory = new MemoryRepository(this.db);
    this.commits = new CommitRepository(this.db);
    this.checkpoints = new CheckpointRepository(this.db);
  }

  /**
   * Open an existing office.db to read it, without migrating or importing:
   * for tools such as `events verify` that may run next to the daemon.
   */
  static openExisting(
    file: string,
    access: { readOnly?: boolean } = {}
  ): OfficeDatabase {
    if (!fs.existsSync(file)) {
      throw new DatabaseError(`No office database at ${file}`);
    }
    return new OfficeDatabase(file, {}, access);
  }

  /** Bring the schema up to date. Safe to call more than once. */
  initializeSchema(): Promise<void> {
    this.migrated ??= this.db.migrate(undefined, async () => {
      const { oldDb } = this.options;
      if (oldDb === undefined || !fs.existsSync(oldDb)) return;
      throw new DatabaseError(cannotImport(oldDb));
    });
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
