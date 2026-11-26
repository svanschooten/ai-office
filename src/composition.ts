/**
 * Composition root: the one place that builds the office from its config.
 * Every dependency is created here and passed in; nothing is looked up
 * globally.
 */
import type { OfficeConfig } from './config';
import { OfficeDatabase } from './store/office-database';
import type { MessageBus } from './core/message-bus';
import { MessageService } from './runtime/message-service';
import { EmbeddingService, Embedder } from './runtime/embedding-service';
import {
  BackendService,
  ModelResolver,
} from './runtime/backends/backend-service';
import { Logger } from './core/logger';
import { Office } from './agents/office';
import { Scheduler } from './runtime/scheduler';
import { BackendLimiters } from './runtime/backend-limiter';
import { BackendFaults } from './runtime/backend-faults';
import { reportBackendFault } from './runtime/backend-notices';
import { BudgetService } from './runtime/budget-service';
import { CEOWorker } from './agents/ceo/agent';
import type { ExecutionService } from './runtime/execution/service';
import { HttpServer } from './api/http-server';
import { EventBus } from './runtime/event-bus';
import type { DaemonInterface } from './api/types';

/** The reason of a message that died because its model call failed. */
const MODEL_FAILURE = /: Model \S+ on \S+: /;

export interface CreateOfficeOptions {
  /** Called by `POST /office/stop`; defaults to the returned `stop`. */
  daemon?: DaemonInterface;
  /** Overrides, mainly for tests. */
  database?: OfficeDatabase;
  embeddings?: Embedder;
  execution?: ExecutionService;
  messageBus?: MessageBus;
  models?: ModelResolver;
}

export interface OfficeApp {
  office: Office;
  events: EventBus;
  ceo: CEOWorker;
  api: HttpServer;
  /** Start the CEO, then the API server. */
  start(): Promise<void>;
  /** Stop the API server, the CEO and its workers, then close the stores. */
  stop(): Promise<void>;
}

/**
 * Build the whole office: stores, services, agents and the API server.
 */
export function createOffice(
  config: OfficeConfig,
  options: CreateOfficeOptions = {}
): OfficeApp {
  const { global, paths, server } = config;
  Logger.configure(global.logging);

  const database =
    options.database ??
    new OfficeDatabase(paths.officeDb, {
      legacy: {
        ceoDb: paths.legacyCeoDb,
        workersDir: paths.legacyWorkersDir,
      },
    });
  const events = new EventBus(database.events);
  const messageBus =
    options.messageBus ??
    new MessageService({
      database: database.db,
      workers: database.workers,
      events,
    });
  const embeddings =
    options.embeddings ?? new EmbeddingService(global.embedding_model);
  const backends = new BackendService(config.backends);
  const models = options.models ?? backends.resolver();

  const office = new Office({
    database,
    messageBus,
    embeddings,
    events,
    maxConcurrentTeams: global.max_concurrent_teams,
  });
  const features = global.features;
  const budgets = new BudgetService({
    usage: database.usage,
    messages: database.messages,
    events,
    projects: {
      get: id => office.getProject(id),
      save: id => office.saveProject(id),
      pauseForBudget: id => office.pauseForBudget(id),
    },
    pricing: (backend, model) =>
      config.backends.get(backend) === undefined
        ? undefined
        : backends.pricing(backend, model),
    workerLimit: async id => {
      const worker = await database.workers.get(id);
      return worker === undefined
        ? undefined
        : config.positions.get(worker.config.position)?.limits
            ?.token_budget_per_project;
    },
    settings: {
      project: global.budgets.project,
      daily: global.budgets.daily,
      warnAt: global.budgets.warn_at,
      turn: {
        maxSteps: global.budgets.turn.max_steps,
        maxTokens: global.budgets.turn.max_tokens,
      },
    },
  });
  const scheduler = new Scheduler({
    budgets,
    maxParallelTurns: global.scheduler.max_parallel_turns,
    limiters: new BackendLimiters(id => backends.limits(id)),
    faults: new BackendFaults(fault =>
      reportBackendFault(database.messages, events, fault)
    ),
    retry: {
      maxRetries: global.model_calls.max_retries,
      backoffBaseMs: global.model_calls.backoff_base_ms,
      backoffMaxMs: global.model_calls.backoff_max_ms,
    },
    admission: projectId => office.admission(projectId),
    idleTimeoutMs:
      features?.auto_terminate_idle_workers === true
        ? features.idle_timeout_minutes * 60_000
        : undefined,
  });
  scheduler.listen(events);
  const ceo = new CEOWorker({
    office,
    config: config.ceo,
    globalConfig: global,
    positions: config.positions,
    messageBus,
    models,
    embeddings,
    events,
    namesFile: paths.namesFile,
    execution: options.execution,
    scheduler,
  });

  // A manager that gave up on its work can't manage: propose a replacement.
  // Not when its model or backend failed: that is no fault of the manager's,
  // and the backend's own notice and pause deal with it.
  events.subscribe(async event => {
    if (
      event.type !== 'message.failed' ||
      !event.data.reason.startsWith('dead after') ||
      MODEL_FAILURE.test(event.data.reason) ||
      (event.data.intent !== 'delegate' && event.data.intent !== 'request') ||
      !event.data.to.startsWith('worker:')
    ) {
      return;
    }
    const workerId = event.data.to.slice('worker:'.length);
    const worker = await database.workers.get(workerId);
    if (
      worker !== undefined &&
      scheduler.faults.blocks(worker.config.backend, worker.config.model)
    ) {
      return;
    }
    return ceo.managerLost(workerId, `it gave up on "${event.data.subject}"`);
  });

  // The message service stores messages to the user; a bus that keeps
  // nothing needs a handler to put them in the office inbox
  if (options.messageBus !== undefined) {
    messageBus.register('user', async message => {
      await database.addToInbox({
        ...message,
        status: 'pending',
        receivedAt: new Date().toISOString(),
      });
      Logger.info('Message delivered to user inbox', {
        from: message.from,
        subject: message.subject,
      });
    });
  }

  let started = false;
  const app: OfficeApp = {
    office,
    events,
    ceo,
    api: undefined as unknown as HttpServer,
    async start() {
      await ceo.start();
      started = true;
      app.api.listen();
    },
    async stop() {
      app.api.close();
      if (started && ceo.getStatus().isActive) {
        await ceo.stop();
      }
      scheduler.close();
      await office.close();
    },
  };

  app.api = new HttpServer(
    {
      daemon: options.daemon ?? { stop: () => app.stop() },
      office,
      ceo,
      backends: config.backends,
      backendService: backends,
      scheduler,
      usage: budgets,
      events,
    },
    {
      port: server.port,
      host: server.host,
      allowedHosts: server.allowedHosts,
      workspaceRoots: server.workspaceRoots,
      deniedRoots: [paths.home],
    }
  );

  return app;
}
