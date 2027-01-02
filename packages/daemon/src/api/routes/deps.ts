import type { OwnGitService } from '@svanschooten/ai-office-core/own-git';
import type { Check } from '@svanschooten/ai-office-core/diagnosis';
import type { BackendsStore } from '@svanschooten/ai-office-core/config/backends';
import type { SecretStore } from '@svanschooten/ai-office-core/config/secret-store';
import type { LessonBook } from '@svanschooten/ai-office-core/config/lessons';
import type { PlaybookRegistry } from '@svanschooten/ai-office-core/config/playbooks';
import type { TemplateRegistry } from '@svanschooten/ai-office-core/config/template-registry';
import type { EventSink } from '@svanschooten/ai-office-core/events';
import type { LessonProposalRepository } from '../../store/repositories/lesson-proposals';
import type { MessageBus } from '@svanschooten/ai-office-core/message-bus';
import type {
  HiringService,
  InboxService,
  JobService,
  ProjectService,
} from '@svanschooten/ai-office-core/services';
import type { Task, TaskBoard } from '@svanschooten/ai-office-core/tasks';
import type {
  ConnectionService,
  SignInService,
} from '@svanschooten/ai-office-core/connections';
import type { MemoryService } from '@svanschooten/ai-office-core/memory';
import type { RoutineService } from '@svanschooten/ai-office-core/routines';
import type { CheckpointService } from '@svanschooten/ai-office-core/checkpoints';
import type { SavePointService } from '@svanschooten/ai-office-core/save-points';
import type { ProposalService } from '@svanschooten/ai-office-core/team-proposal';
import type { AgentMessage } from '@svanschooten/ai-office-core/types';
import type { CEOState } from '../../agents/ceo/agent';
import type { Reloaded } from '../../agents/ceo/reload-worker';
import type { Backups } from '../../runtime/backup/backups';
import type { Office } from '../../agents/office';
import type { Attachment } from '@svanschooten/ai-office-core/attachments';
import type { Attachments } from '../../runtime/attachments';
import type { SentWith, Viewer } from '../../agents/ceo/file-warnings';
import type { BackendService } from '../../runtime/backends/backend-service';
import type { BackendUse } from '../../runtime/backend-users';
import type { BudgetService } from '../../runtime/budget-service';
import type { Phones } from '../../runtime/push/phones';
import type { ConfigReloader } from '../../runtime/config-reload';
import type { OwnNetwork } from '../../runtime/execution/own-network';
import type { ExecutionStatus } from '../../runtime/execution/service';
import type { WebSearcher } from '../../tools/web-search';
import type { Desktop } from '../../runtime/desktop/service';
import type { Scheduler } from '../../runtime/scheduler';
import type { EventRepository } from '../../store/repositories/events';
import type { MessageTemplates } from '@svanschooten/ai-office-core/config/message-templates';
import type { BenchmarkComparisons } from '../../runtime/benchmark-comparisons';
import type { BenchmarkRunner } from '../../runtime/benchmark-runner';
import type { SharedBenchmarks } from '../../runtime/shared-benchmarks';
import type { OfficeNotifications } from '../../agents/ceo/notifications';
import type { MessageRepository } from '../../store/repositories/messages';
import type { WorkerRepository } from '../../store/repositories/workers';
import type { Authenticator } from '../auth/authenticator';
import type { DesktopProofs } from '../auth/desktop-proof';
import type { DaemonInterface } from '../types';
import type { WorkspaceRoots } from '../guards';
import type { EventStreams } from '../stream/hub';

/** What the API asks of the CEO. */
export interface CeoApi {
  projects: ProjectService;
  /** Behind `/uploads` and `files`. */
  attachments?: Attachments | undefined;
  /** What to know of an uploaded file before it is sent. */
  fileWarnings?(file: Attachment, sent: SentWith): Promise<string[]>;
  /** The models that get what is sent, and whether they can see images. */
  fileViewers?(sent: SentWith): Promise<Viewer[]>;
  /** Behind `/jobs`. */
  jobs: JobService;
  /** Behind `/routines`. */
  routines: RoutineService;
  /** Behind `/memory`. */
  memory: MemoryService;
  inbox: InboxService;
  notifications: Pick<OfficeNotifications, 'read'>;
  hiring: HiringService;
  proposals: ProposalService;
  /** Behind `/projects/:id/save-points`. */
  savePoints: SavePointService | undefined;
  /** Behind `/projects/:id/commits`. */
  git: OwnGitService;
  /** Behind `/projects/:id/checkpoints`. */
  checkpoints: CheckpointService;
  getStatus(): { ceo: CEOState };
  getExecutionStatus(): Promise<ExecutionStatus>;
  /** Behind `/positions/:id/own-network`. */
  ownNetwork: OwnNetwork;
  getMessageQueue(): Promise<AgentMessage[]>;
  reloadWorker(target: string): Promise<Reloaded>;
}

/** The services the API is built on. */
export interface ApiDeps {
  daemon: DaemonInterface;
  office: Office;
  ceo: CeoApi;
  backends: BackendsStore;
  backendService: BackendService;
  /** Records api.mutation and config.updated. */
  events: EventSink;
  /** Save the CEO's backend and model in `ceo.yaml` and call them next. */
  moveCeo: (change: { backend: string; model: string }) => void;
  /** What still names a backend; it can be removed when nothing does. */
  backendUsers: (id: string) => Promise<BackendUse[]>;
  /** A provider was connected and answers: the first-run notice is done. */
  providerConnected: () => Promise<void>;
  /** Resumes agents once a backend is fixed. */
  scheduler: Pick<Scheduler, 'resumeBackend'>;
  /** Behind `/positions`. */
  templates: TemplateRegistry;
  /** Behind `/playbooks`. */
  playbooks: PlaybookRegistry;
  /** Behind `/benchmarks`: the published and shared results and the office's own. */
  benchmarks: Pick<SharedBenchmarks, 'list' | 'share'>;
  /** Behind `/benchmark-comparisons`. */
  benchmarkComparisons: Pick<
    BenchmarkComparisons,
    'list' | 'next' | 'file' | 'judge'
  >;
  /** Behind `/benchmark-runs`. */
  benchmarkRunner: Pick<BenchmarkRunner, 'list' | 'preview' | 'start' | 'stop'>;
  /** Behind `/lessons`. */
  lessons: LessonBook;
  /** Behind `/lessons/proposals`. */
  lessonProposals: LessonProposalRepository;
  /** Behind `/message-templates`. */
  messageTemplates: MessageTemplates;
  /** Behind `/settings`. */
  settings: Pick<ConfigReloader, 'settings' | 'update' | 'names' | 'setNames'>;
  /** Behind `/notifications/phones`. */
  phones: Pick<Phones, 'publicKey' | 'list' | 'add' | 'remove' | 'test'>;
  /** Opens files on the office's own computer. */
  desktop: Pick<Desktop, 'state' | 'show' | 'edit' | 'editText'>;
  /** Shows that a caller is on that computer. */
  desktopProofs: Pick<DesktopProofs, 'issue' | 'require'>;
  /** Behind `/connections`. */
  connections: ConnectionService;
  signIns: SignInService;
  /** Behind `/web-search`: tests a key. */
  webSearch: WebSearcher;
  /** Keeps the keys given to `/web-search`. */
  secrets: Pick<SecretStore, 'searchKey' | 'setSearchKey' | 'removeSearchKey'>;
  /** The variables a client may name for a key. */
  keyVariablesFile: string;
  /** How long stopping may wind down running turns, in seconds. */
  shutdownSeconds: () => number;
  /** Behind `/projects/:id/tasks`. */
  tasks: Pick<TaskBoard, 'list'> & {
    cancel(projectId: string, taskId: string): Promise<Task>;
    acceptScripts(projectId: string, checkId: string): Promise<string[]>;
  };
  /** Behind `/projects/:id/notes`: who wrote them, also who left. */
  workers: Pick<WorkerRepository, 'list'>;
  /** Behind `/messages` and `/projects/:id/messages`. */
  messages: Pick<
    MessageRepository,
    | 'templated'
    | 'search'
    | 'get'
    | 'forProject'
    | 'depths'
    // To resolve the notices of what was decided
    | 'mailbox'
    | 'setStatus'
  >;
  /** Behind `/messages`. */
  messageBus: Pick<MessageBus, 'publish'>;
  /** Behind `/events`. */
  eventLog: Pick<EventRepository, 'list' | 'head' | 'verify'>;
  /** Behind the live streams; made from `eventLog`. */
  streams: EventStreams;
  /** Origins whose pages may open a stream. */
  corsOrigins: readonly string[];
  /** Behind `/usage`. */
  usage: Pick<BudgetService, 'report'>;
  /** Behind `/backups`. */
  backups: Pick<Backups, 'list' | 'make' | 'check'>;
  /** Where the daemon's log files are, behind `/office/logs`. */
  logsDir: string;
  /** Behind `/office/doctor`. */
  diagnose: () => Promise<Check[]>;
  /** Who may call. */
  auth: Authenticator;
  /** Where projects may be. */
  workspace: WorkspaceRoots;
}
