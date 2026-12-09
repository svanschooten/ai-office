import type { Check } from '@ai-office/core/diagnosis';
import type { BackendsStore } from '@ai-office/core/config/backends';
import type { TemplateRegistry } from '@ai-office/core/config/template-registry';
import type { EventSink } from '@ai-office/core/events';
import type { MessageBus } from '@ai-office/core/message-bus';
import type {
  HiringService,
  InboxService,
  ProjectService,
} from '@ai-office/core/services';
import type { Task, TaskBoard } from '@ai-office/core/tasks';
import type { ProposalService } from '@ai-office/core/team-proposal';
import type { AgentMessage } from '@ai-office/core/types';
import type { CEOState } from '../../agents/ceo/agent';
import type { Office } from '../../agents/office';
import type { BackendService } from '../../runtime/backends/backend-service';
import type { BudgetService } from '../../runtime/budget-service';
import type { ExecutionStatus } from '../../runtime/execution/service';
import type { Scheduler } from '../../runtime/scheduler';
import type { EventRepository } from '../../store/repositories/events';
import type { MessageRepository } from '../../store/repositories/messages';
import type { Authenticator } from '../auth/authenticator';
import { ApiError } from '../errors';
import type { DaemonInterface } from '../types';
import type { WorkspaceRoots } from '../guards';
import type { EventStreams } from '../stream/hub';

/** What the API asks of the CEO. */
export interface CeoApi
  extends ProjectService, InboxService, HiringService, ProposalService {
  getStatus(): { ceo: CEOState };
  getExecutionStatus(): Promise<ExecutionStatus>;
  getMessageQueue(): Promise<AgentMessage[]>;
  reloadWorker(
    target: string
  ): Promise<{ id: string; from: string | undefined; to: string }>;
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
  /** Resumes agents once a backend is fixed. */
  scheduler?: Pick<Scheduler, 'resumeBackend'> | undefined;
  /** Behind `/positions`. */
  templates?: TemplateRegistry | undefined;
  /** How long stopping may wind down running turns, in seconds. */
  shutdownSeconds?: (() => number) | undefined;
  /** Behind `/projects/:id/tasks`. */
  tasks?:
    | (Pick<TaskBoard, 'list'> & {
        cancel(projectId: string, taskId: string): Promise<Task>;
      })
    | undefined;
  /** Behind `/messages` and `/projects/:id/messages`. */
  messages?:
    | Pick<
        MessageRepository,
        'templated' | 'search' | 'get' | 'forProject' | 'depths'
      >
    | undefined;
  /** Behind `/messages`; defaults to the office's bus. */
  messageBus?: Pick<MessageBus, 'publish'> | undefined;
  /** Behind `/events`. */
  eventLog?: Pick<EventRepository, 'list' | 'head' | 'verify'> | undefined;
  /** Behind the live streams; made from `eventLog`. */
  streams?: EventStreams | undefined;
  /** Origins whose pages may open a stream. */
  corsOrigins?: readonly string[] | undefined;
  /** Behind `/usage`. */
  usage?: Pick<BudgetService, 'report'> | undefined;
  /** Where the daemon's log files are, behind `/office/logs`. */
  logsDir?: string | undefined;
  /** Behind `/office/doctor`. */
  diagnose?: (() => Promise<Check[]>) | undefined;
  /** Who may call. */
  auth: Authenticator;
  /** Where projects may be. */
  workspace: WorkspaceRoots;
}

/** A service this office runs without: its routes don't exist. */
export function available<T>(service: T | undefined): T {
  if (service === undefined) {
    throw new ApiError('not_found', 'This office does not offer that');
  }
  return service;
}
