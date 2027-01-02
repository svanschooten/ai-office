/**
 * Composition root: the one place that builds the office from its config.
 * Every dependency is created here and passed in; nothing is looked up
 * globally.
 */
import * as path from 'path';
import { AgentMessageType } from '@svanschooten/ai-office-core/types';
import { BenchmarkComparisons } from './runtime/benchmark-comparisons';
import { BenchmarkRunner } from './runtime/benchmark-runner';
import { SharedBenchmarks } from './runtime/shared-benchmarks';
import {
  opensNetwork,
  sandboxOf,
} from '@svanschooten/ai-office-core/config/positions';
import type { TemplateChange } from '@svanschooten/ai-office-core/config/template-registry';
import { Backups } from './runtime/backup/backups';
import { DailyBackups } from './runtime/backup/daily';
import { diagnose } from './doctor';
import { fenced } from '@svanschooten/ai-office-core/checks';
import { resolvePath } from '@svanschooten/ai-office-core/paths';
import {
  saveCEOModel,
  type OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { OfficeDatabase } from './store/office-database';
import type { MessageBus } from '@svanschooten/ai-office-core/message-bus';
import { MessageService } from './runtime/message-service';
import { EmbeddingService, Embedder } from './runtime/embedding-service';
import { DEFAULT_EMBEDDING_MODEL } from './runtime/embedding-model';
import { HashEmbedder, HASH_EMBEDDING_MODEL } from './runtime/hash-embedder';
import {
  BackendService,
  ModelResolver,
} from './runtime/backends/backend-service';
import { checkNamedBackends } from './runtime/backends/missing-backend';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { ENDED_PROJECT_STATES } from '@svanschooten/ai-office-core/lifecycle';
import { Office } from './agents/office';
import { runStopSteps } from './runtime/stop-steps';
import { Scheduler } from './runtime/scheduler';
import { BackendLimiters } from './runtime/backend-limiter';
import { BackendFaults } from './runtime/backend-faults';
import { BackendWaits, type BackendWaitsDeps } from './runtime/backend-waits';
import { backendUsers } from './runtime/backend-users';
import { reportBackendFault, tellOfWait } from './runtime/backend-notices';
import { BudgetService, BudgetSettings } from './runtime/budget-service';
import { TextRules } from './runtime/text-rules';
import { ConfigReloader } from './runtime/config-reload';
import { projectTemplatesDir } from '@svanschooten/ai-office-core/config/template-registry';
import {
  LessonBook,
  LESSONS_PLAYBOOK,
} from '@svanschooten/ai-office-core/config/lessons';
import { projectPlaybooksDir } from '@svanschooten/ai-office-core/config/playbooks';
import type { RefusedSettings } from './runtime/last-settings';
import { StallMonitor } from './runtime/stall-monitor';
import {
  notifyUser,
  notifyUserOnce,
  notifyUserUnlessOpen,
  closedMessage,
  resolveNotices,
  type UserNotice,
} from './runtime/user-notices';
import { findSearchKey } from '@svanschooten/ai-office-core/config/web-search';
import { WebSearch } from './tools/web-search';
import { mcpClient } from './tools/mcp-client';
import { Connections, type McpCaller } from './runtime/connections';
import { Phones, type PushPost } from './runtime/push/phones';
import { pushPost } from './tools/push-post';
import { GoogleApi } from './runtime/google/api';
import { googlePost } from './tools/google-post';
import { SignInKeeper } from './runtime/google/keeper';
import { GoogleSignIn } from './runtime/google/sign-in';
import { CEOWorker } from './agents/ceo/agent';
import { liveSettingsOf } from './agents/worker/spawner';
import type { ExecutionService } from './runtime/execution/service';
import { EGRESS_TOLD, egressNotice } from './runtime/egress-notice';
import { networkUsers } from './runtime/network-users';
import { errorMessage } from '@svanschooten/ai-office-core/errors';
import { officeId } from './runtime/execution/office-id';
import type { RoomLimits } from './runtime/execution/sandbox-room';
import { HttpServer } from './api/http-server';
import { checkServer, serverRisks } from './api/server-settings';
import { Authenticator } from './api/auth/authenticator';
import { DesktopProofs } from './api/auth/desktop-proof';
import { Sessions } from './api/auth/sessions';
import { TokenService } from './api/auth/tokens';
import { credentialsFile } from '@svanschooten/ai-office-core/credentials';
import {
  removeEndpoint,
  writeEndpoint,
} from '@svanschooten/ai-office-core/endpoint';
import { hostHeaderName } from './api/guards';
import { assertSafeBinding } from './api/remote';
import { loadTls } from './api/tls';
import { EventBus, emitSafely } from './runtime/event-bus';
import type { DaemonInterface } from './api/types';
import { ModelCallLimits, ModelCallTimeout } from './runtime/model-http';
import { Desktop } from './runtime/desktop/service';
import type { System } from './runtime/desktop/system';

/** The test only lists the models, so it costs nothing. */
const RECHECK_BACKENDS_MS = 30_000;
/** Which backends are waited for, in the office's state. */
const WAITS_KEY = 'backend_waits';

export interface CreateOfficeOptions {
  /** How long until backends are tested again while none answers. */
  recheckBackendsMs?: number | undefined;
  /** How often a backend that is away is looked at, and when that is told. */
  backendWaits?: Pick<BackendWaitsDeps, 'looksMs' | 'tellAfterMs'> | undefined;
  /** Called by `POST /office/stop`; defaults to the returned `stop`. */
  daemon?: DaemonInterface;
  /** Overrides, mainly for tests. */
  database?: OfficeDatabase;
  embeddings?: Embedder;
  /** The computer files are opened on. */
  desktop?: System;
  execution?: ExecutionService;
  /** Talks to the servers of connections. */
  mcpClient?: McpCaller;
  /** Talks to Google for sign-ins; only for tests, never a setting. */
  google?: GoogleApi;
  /** Talks to the push services of phones; only for tests, never a setting. */
  pushPost?: PushPost;
  messageBus?: MessageBus;
  models?: ModelResolver;
  /**
   * Applies `logging` from config.yaml, at the start and on each reload;
   * the process's logger by default. Tests that build several offices pass
   * their own, so that one office doesn't change another's logging.
   */
  configureLogging?: (settings: LoggingSettings) => void;
  /**
   * The HTTP limits of model calls, given the timeout in milliseconds; by
   * default the process's fetch, put back when the office stops.
   */
  modelCalls?: (timeoutMs: number) => ModelCallLimits;
  /** Called with the settings the office runs with: once started, and on each change. */
  running?: (global: OfficeConfig['global']) => void;
  /** Set when `config` isn't what is saved, as the office can't start with that. */
  refused?: RefusedSettings | undefined;
  /** The office went back from new `server` settings, as nobody kept them. */
  serverUndone?: boolean | undefined;
  /** New `server` settings are on trial from this start. */
  serverOnTrial?: boolean | undefined;
}

/** `logging` in config.yaml. */
export type LoggingSettings = OfficeConfig['global']['logging'];

export interface OfficeApp {
  office: Office;
  events: EventBus;
  ceo: CEOWorker;
  api: HttpServer;
  /** Start the CEO, then the API server. */
  start(): Promise<void>;
  /**
   * Wind down the running turns, close the API server, then flush and close
   * the stores. Workers are rebuilt at the next start.
   */
  stop(): Promise<void>;
  /**
   * Start no new turns and resolve once none runs, or when `hurry` does.
   * For a restart; `stop` then winds down the rest.
   */
  quiesce(hurry?: Promise<unknown>): Promise<void>;
  /**
   * Test every backend. When none answers, ask the user in the inbox to
   * connect a provider and look again every now and then; once one does,
   * that notice is resolved.
   */
  checkBackends(): Promise<void>;
  /** Give out turns again after `quiesce`, when a restart is called off. */
  accept(): void;
}

/**
 * Build the whole office: stores, services, agents and the API server.
 */
export function createOffice(
  config: OfficeConfig,
  options: CreateOfficeOptions = {}
): OfficeApp {
  const { global, paths, server } = config;
  const configureLogging =
    options.configureLogging ??
    ((settings: LoggingSettings) => Logger.configure(settings));
  configureLogging(global.logging);

  const database =
    options.database ??
    new OfficeDatabase(paths.officeDb, { oldDb: paths.oldDb });
  const events = new EventBus(database.events);
  database.messages.onNotice = ({ id, from, projectId, subject }) =>
    emitSafely(events, {
      type: 'inbox.added',
      actor: from,
      projectId,
      data: { messageId: id, subject },
    });
  /** Close the notices whose trouble is over, and have the clients show it. */
  const closeNotices = async (key: string, value?: string) => {
    for (const notice of await resolveNotices(database.messages, key, value)) {
      emitSafely(events, closedMessage(notice, 'completed', 'system'));
    }
  };
  const auth = new Authenticator(
    new TokenService(database.apiTokens),
    new Sessions(database.authSessions)
  );
  /** Start listening, and tell the CLI of this machine where. */
  const serve = async () => {
    const tls =
      server.tls === undefined
        ? undefined
        : await loadTls(server.tls, paths.home, [
            ...(isWildcard(server.host) ? [] : [server.host]),
            ...server.allowedHosts,
          ]);
    const port = await api.listen(tls);
    if (tls !== undefined) {
      Logger.info(
        `API Server: certificate fingerprint (SHA-256) ${tls.fingerprint}: clients pin it with --fingerprint`
      );
    }
    writeEndpoint(paths.home, {
      url: localUrl(server.host, port, tls !== undefined),
      fingerprint: tls?.fingerprint,
      pid: process.pid,
      allowedHosts: server.allowedHosts,
      warning: options.refused?.error,
      trial: options.serverOnTrial === true ? true : undefined,
    });
  };
  // The config folder too: it may be a link to elsewhere
  const deniedRoots = [paths.home, paths.configDir];
  const templates = config.positions;
  const playbooks = config.playbooks;
  const lessons = new LessonBook(
    playbooks,
    () => global.lessons.max_per_position
  );
  const messageBus =
    options.messageBus ??
    new MessageService({
      database: database.db,
      workers: database.workers,
      events,
    });
  // In order: a model that works again closes the notice after it is there
  let modelNotice = Promise.resolve();
  const embeddings: Embedder =
    options.embeddings ??
    (global.embedding_model === HASH_EMBEDDING_MODEL
      ? new HashEmbedder()
      : new EmbeddingService(embeddingModel(global, paths.home), undefined, {
          onUnloadable: error => {
            modelNotice = modelNotice.then(() =>
              notifyUserUnlessOpen(
                database.messages,
                {
                  notify: {
                    kind: 'problems',
                    text: 'Wiki search does not work',
                  },
                  subject: 'Wiki search has no model',
                  markdown: `The embedding model \`${global.embedding_model}\` could not be loaded, so wiki search does not work.\n\nIf this machine had no internet, nothing needs changing: the next search tries again, and documents that were missed are indexed after a restart or when they change. Otherwise choose another model in the web UI under Settings, Office, "Embedding model" (or \`embedding_model\` in config.yaml), then restart the office.\n\n${fenced(error)}`,
                  metadata: { embeddingModel: global.embedding_model },
                },
                'embeddingModel'
              )
            );
          },
          onWorking: () => {
            modelNotice = modelNotice.then(() =>
              closeNotices('embeddingModel')
            );
          },
        }));
  const backends = new BackendService(config.backends);
  const models = options.models ?? backends.resolver();

  const office = new Office({
    database,
    messageBus,
    embeddings,
    events,
    maxConcurrentTeams: global.max_concurrent_teams,
  });
  const messageTemplates = config.messages;
  const budgets: BudgetService = new BudgetService({
    templates: messageTemplates,
    usage: database.usage,
    messages: database.messages,
    events,
    projects: {
      get: id => office.getProject(id),
      save: id => office.saveProject(id),
      pauseForBudget: id => office.pauseForBudget(id),
      spent: (id, cost): Promise<void> => ceo.board.checkpoints.spent(id, cost),
    },
    pricing: (backend, model) =>
      config.backends.get(backend) === undefined
        ? undefined
        : backends.pricing(backend, model),
    workerLimit: async id => {
      const worker = await database.workers.get(id);
      return worker === undefined
        ? undefined
        : templates.get(worker.config.position, worker.config.root_directory)
            ?.limits?.token_budget_per_project;
    },
    settings: budgetSettings(global),
  });
  const modelCalls = (options.modelCalls ?? (ms => new ModelCallTimeout(ms)))(
    global.model_calls.timeout_seconds * 1000
  );
  const waits = new BackendWaits({
    answers: (id, signal) => backends.answers(id, signal),
    load: () => database.state.get(WAITS_KEY),
    save: kept => database.state.set(WAITS_KEY, kept),
    onWait: ({ backend, error }) =>
      emitSafely(events, {
        type: 'backend.unavailable',
        actor: 'system',
        data: { backend, reason: 'network', error },
      }),
    onBack: backend => {
      emitSafely(events, {
        type: 'backend.resumed',
        actor: 'system',
        data: { backend },
      });
      void closeNotices('waitsForBackend', backend);
    },
    tell: wait => tellOfWait(database.messages, wait),
    ...options.backendWaits,
  });
  const scheduler = new Scheduler({
    waits,
    budgets,
    textRules: new TextRules({
      project: id => office.getProject(id),
      backend: id => config.backends.get(id),
      hold: (id): Promise<void> => ceo.projects.holdForText(id),
    }),
    ...schedulerSettings(global),
    limiters: new BackendLimiters(id => backends.limits(id)),
    faults: new BackendFaults(fault =>
      reportBackendFault(database.messages, events, fault)
    ),
    admission: projectId => office.admission(projectId),
  });
  scheduler.listen(events);
  const webSearch = new WebSearch({
    service: () => global.web.search.service,
    key: () =>
      findSearchKey(global.web.search, id => config.secrets.searchKey(id)),
    onProblem: problem =>
      notifyUserUnlessOpen(
        database.messages,
        {
          notify: { kind: 'problems', text: 'Web search does not work' },
          subject: 'Web search does not work',
          markdown:
            problem.reason === 'not_set_up'
              ? `A worker tried to search the web. ${problem.message}, so it goes on without.\n\nSet it up in the web UI under **Settings → Tools**, or with \`ai-office web-search connect tavily --api-key -\` (or \`brave\`).`
              : `${problem.message}. Workers go on without searching.\n\nCheck your plan with the service, or give another key: in the web UI under **Settings → Tools**, or with \`ai-office web-search connect <service> --api-key -\`.`,
          metadata: { webSearch: problem.reason },
        },
        'webSearch'
      ),
    onWorking: () => closeNotices('webSearch'),
  });
  const tellConnection = (
    notice: UserNotice & { metadata: { connection: string } }
  ) => void notifyUserUnlessOpen(database.messages, notice, 'connection');
  const google = options.google ?? new GoogleApi(googlePost);
  const signInKeeper = new SignInKeeper({
    secrets: config.secrets,
    google,
    notify: tellConnection,
  });
  const connections = new Connections({
    signIns: signInKeeper,
    store: database.connections,
    secrets: config.secrets,
    client: options.mcpClient ?? mcpClient,
    events,
    projectFolder: id => office.getProject(id)?.rootDirectory,
    hasPosition: (id, folder) => templates.find(id, folder) !== undefined,
    backends: async (projectId): Promise<string[]> => {
      const team = (await database.workers.list()).filter(
        w => w.currentProject === projectId && w.status !== 'terminated'
      );
      // Its text goes to who makes the summaries as well
      // A local worker's summaries stay local when the CEO isn't
      const local = (backend: string, model: string) =>
        scheduler.textRules.allows('local', backend, model);
      const leader = ceo.getStatus().ceo;
      const toCeo =
        global.kept_models?.positions === undefined &&
        leader.backend !== '' &&
        (local(leader.backend, leader.model) ||
          team.length === 0 ||
          team.some(w => !local(w.config.backend, w.config.model)));
      const summaries: string | undefined =
        global.context.summary_backend ?? (toCeo ? leader.backend : undefined);
      return [
        ...new Set([
          ...team.map(w => w.config.backend),
          ...(summaries === undefined ? [] : [summaries]),
        ]),
      ].sort();
    },
    notify: tellConnection,
    settled: id => void closeNotices('connection', id),
    calls: {
      store: database.connectionCalls,
      worker: async id => {
        const worker = await database.workers.get(id);
        return (
          worker && {
            name: worker.config.name,
            position: worker.config.position,
            projectId: worker.config.current_project,
            terminated: worker.status === 'terminated',
          }
        );
      },
      project: id => office.getProject(id),
      tell: message => messageBus.publish(message),
      asked: message => database.messages.onNotice?.(message),
      questions: async () =>
        (await database.getInbox()).filter(
          m =>
            m.status === 'awaiting_user' &&
            m.metadata?.['connectionCall'] !== undefined
        ),
      answered: async id => {
        const question = await database.messages.get(id);
        if (
          question !== undefined &&
          (await database.messages.setStatus(id, 'completed', [
            'awaiting_user',
          ]))
        ) {
          emitSafely(events, closedMessage(question, 'completed', 'system'));
        }
      },
      notify: notice => notifyUser(database.messages, notice),
    },
  });
  // What can't be sent any more leaves the inbox at once
  events.subscribe(async event => {
    if (event.type === 'worker.terminated') {
      const { workerId } = event;
      await connections.calls.close(
        call => call.workerId === workerId,
        'its worker is gone',
        false
      );
    } else if (
      event.type === 'project.status_changed' &&
      (ENDED_PROJECT_STATES as readonly string[]).includes(event.data.to)
    ) {
      const { projectId } = event;
      await connections.calls.close(
        call => call.projectId === projectId,
        'the project has ended',
        false
      );
    } else if (event.type === 'project.deleted') {
      await connections.calls.sweep();
    }
  });
  const signIns = new GoogleSignIn({
    secrets: config.secrets,
    google,
    keeper: signInKeeper,
    connections,
  });
  const ceo = new CEOWorker({
    office,
    config: config.ceo,
    globalConfig: global,
    positions: templates,
    playbooks,
    lessons,
    messageTemplates,
    messageBus,
    models,
    embeddings,
    events,
    namesFile: paths.namesFile,
    execution: options.execution,
    search: webSearch,
    connections,
    scheduler,
    deniedRoots,
    savePointsDir: path.join(paths.home, 'save-points'),
    uploadsDir: path.join(paths.home, 'uploads'),
  });

  const phones = new Phones({
    store: database.phones,
    secrets: config.secrets,
    sessions: auth.sessions,
    tokens: auth.tokens,
    read: async () => {
      const { settings, items } = await ceo.notifications.read();
      return { kinds: settings.kinds, items };
    },
    post: options.pushPost ?? pushPost,
  });
  events.subscribe(event => phones.happened(event.type));

  // A project's files are saved where its manager agrees with them. Not when
  // a task is done again because the user went back: nothing was made then
  events.subscribe(event => {
    const { projectId } = event;
    if (projectId === undefined) return;
    if (event.type === 'project.completed') {
      return ceo.savePoints?.save(projectId, { reason: 'completed' });
    }
    if (event.type === 'project.checkpoint' && event.data.what === 'reached') {
      const { checkpoint } = event.data;
      return ceo.savePoints?.save(projectId, {
        reason: 'checkpoint',
        checkpoint,
      });
    }
    if (
      event.type === 'task.updated' &&
      event.data.to === 'done' &&
      // A small job is completed with it
      office.getProject(projectId)?.kind !== 'job' &&
      event.actor.startsWith('worker:')
    ) {
      const { taskId } = event.data;
      return ceo.savePoints?.save(projectId, { reason: 'task', taskId });
    }
    return;
  });

  // A worker that gave up on a task: its manager must hear of it, whatever
  // the cause. A backend that can't be used puts messages aside instead, and
  // they go on once it works again.
  events.subscribe(async event => {
    if (
      event.type !== 'message.failed' ||
      event.data.dead !== true ||
      !event.data.to.startsWith('worker:')
    ) {
      return;
    }
    const workerId = event.data.to.slice('worker:'.length);
    await ceo.board.ownerGaveUp(workerId, event.data.messageId);
  });

  // Facts that can't be drafted: what the user typed isn't kept for nothing
  events.subscribe(async event => {
    if (event.type !== 'message.failed' || event.data.dead !== true) return;
    const failed = await database.messages.get(event.data.messageId);
    if (failed?.metadata?.['internal'] !== true) return;
    if (failed.metadata['type'] !== AgentMessageType.DRAFT_FACTS) return;
    const { projectId } = failed.metadata['payload'] as { projectId: string };
    await ceo.memory.forget(projectId);
  });

  // A manager that gave up on its work can't manage: propose a replacement.
  // Not when its model or backend failed: that is no fault of the manager's,
  // and the backend's own notice and pause deal with it. Nor when its turn
  // never finished because the daemon stopped.
  events.subscribe(async event => {
    if (
      event.type !== 'message.failed' ||
      event.data.dead !== true ||
      event.data.cause !== 'agent' ||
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

  // A run of a routine may be done, or have a team or plan to approve
  events.subscribe(event => {
    if (event.type.startsWith('project.') || event.type === 'team.proposed') {
      ceo.routines.projectChanged();
    }
  });

  ceo.limitSandboxes(roomLimits(global));

  const stalls = new StallMonitor({
    database,
    messageBus,
    projects: () => office.listProjects(),
    isBusy: id =>
      office.admission(id) !== 'run' ||
      Array.from(office.getActiveWorkers().values()).some(
        w => w.getConfig().current_project === id && w.isGenerating
      ),
    waitsForBackend: id => scheduler.waitsForBackend(id),
    waitsAtCheckpoint: id => ceo.board.checkpoints.onlyWaits(id),
    unplaced: id => ceo.board.checkpoints.overdue(id),
    minutes: global.stall.minutes,
  });

  // A changed backend takes effect at once
  config.backends.onChange(id => scheduler.backendChanged(id));

  /**
   * An office from before 0.9.0 keeps the shipped positions where they were.
   * Asked once, when the CEO is on something else: whether they follow it.
   */
  const askToFollow = async () => {
    const kept = global.kept_models?.positions;
    const { backend, model } = ceo.getStatus().ceo;
    if (kept === undefined || backend === '') return;
    // With a file of your own for each, nothing runs on the kept model
    const filled = templates.templates().filter(t => t.kept);
    if (filled.length === 0) return;
    if (backend === kept.backend && model === kept.model) return;
    await notifyUserOnce(
      database.messages,
      {
        notify: {
          kind: 'questions',
          text: "Should the positions follow the CEO's model?",
        },
        subject: "Positions and the CEO's model",
        markdown: [
          `${filled.length} of the positions that come with the office still run ${kept.model} on ${kept.backend}, as before 0.9.0: ${filled.map(t => t.config.id).join(', ')}. The CEO runs ${model} on ${backend}.`,
          '',
          `If they follow the CEO, new hires in them run ${model} on ${backend}, and so do lessons and summaries for which \`config.yaml\` names no model. With a cloud service that costs money and sends the text of your projects to it. Your own templates and the workers you have keep theirs.`,
          '',
          'To do that: `ai-office position follow-ceo`, or in the web UI under **Settings → Templates**. To keep things as they are, do nothing: you are not asked again.',
        ].join('\n'),
        metadata: { followCeo: true },
      },
      ''
    );
  };

  const notifyOnce = (notice: Parameters<typeof notifyUserOnce>[1]) =>
    void notifyUserOnce(database.messages, notice, '');
  let askedForProvider = false;
  /** Once per start: a dismissed notice comes back with the next, not before. */
  const askForProvider = async (
    notice: Parameters<typeof notifyUserUnlessOpen>[1]
  ) => {
    if (askedForProvider) return;
    askedForProvider = true;
    await notifyUserUnlessOpen(database.messages, notice, 'connectProvider');
  };
  const reloader = new ConfigReloader({
    configFile: config.paths.configFile,
    backendsFile: config.paths.backendsFile,
    keyVariablesFile: config.paths.keyVariablesFile,
    home: paths.home,
    projectRoots: () => office.listProjects().map(p => p.rootDirectory),
    restricted: () =>
      office
        .listProjects()
        .filter(p => (p.textRule ?? 'anywhere') !== 'anywhere')
        .map(p => ({ name: p.name ?? p.id, rule: p.textRule! })),
    namesFile: paths.namesFile,
    useNames: names => ceo.useNames(names),
    global,
    saved: options.refused?.saved,
    serverTrial: () => options.daemon?.serverTrial?.(),
    checkServer: (was, is) => checkServer(was, is, paths.home),
    serverRisks,
    backends: config.backends,
    secrets: config.secrets,
    events,
    notify: notifyOnce,
    apply: next => {
      options.running?.(next);
      configureLogging(next.logging);
      if (next.kept_models?.positions === undefined)
        void closeNotices('followCeo');
      office.setMaxConcurrentTeams(next.max_concurrent_teams);
      budgets.configure(budgetSettings(next));
      scheduler.configure(schedulerSettings(next));
      ceo.limitSandboxes(roomLimits(next));
      modelCalls.set(next.model_calls.timeout_seconds * 1000);
      stalls.configure(next.stall.minutes);
      // Hired workers and the CEO follow too, not only new hires
      const live = liveSettingsOf(next);
      ceo.configureTurns(live.turns);
      for (const worker of office.getActiveWorkers().values()) {
        worker.applySettings(live);
      }
    },
    backendReloaded: id => {
      if (!scheduler.resumeBackend(id)) return;
      emitSafely(events, {
        type: 'backend.resumed',
        actor: 'system',
        data: { backend: id },
      });
    },
  });

  /** What the saved template opens of the sandbox, for the event log. */
  const sandboxOfChange = (change: TemplateChange) => {
    const found = templates.find(change.id, change.projectRoot);
    return found !== undefined && found.version === change.version
      ? sandboxOf(found.config)
      : {};
  };

  /** Reload templates and config as their files change. */
  const watchFiles = () => {
    templates.onChange(change => {
      // A project's own template can grant other tools, or the network,
      // without anyone having looked at it, as in a cloned repository: say so
      const own =
        change.level === 'project' &&
        change.version !== undefined &&
        change.projectRoot !== undefined
          ? templates.find(change.id, change.projectRoot)?.config
          : undefined;
      const shared = own === undefined ? undefined : templates.find(change.id);
      const online = own === undefined ? undefined : opensNetwork(own);
      if (own !== undefined && (shared !== undefined || online)) {
        const root = change.projectRoot!;
        const network =
          online === undefined
            ? ''
            : online === 'egress'
              ? ', which **opens the network**: code its workers run can reach the internet, but not your own network'
              : `, which **asks for your own network**: code its workers run could reach the internet, your router, other computers and, with bwrap, services on this machine. That waits for you: look at the template, then allow it with \`ai-office position allow-network ${change.id} --project ${office.listProjects().find(p => p.rootDirectory === root)?.id ?? '<project>'}\``;
        const replaces =
          shared === undefined
            ? ''
            : ` It replaces the ${shared.level} one for that project.`;
        notifyOnce({
          notify: {
            kind: 'problems',
            text: "A project's folder changes what its workers may do: look at it",
          },
          subject:
            shared === undefined
              ? 'Project template opens the network'
              : 'Project template overrides a position',
          markdown: `The project at \`${root}\` has its own \`${change.id}\` template${network}.${replaces} Its tools: ${(own.tools?.allowed ?? []).join(', ') || 'none'}. Check \`${projectTemplatesDir(root)}\` if you did not put it there.`,
          metadata: {
            templateOverride: change.id,
            projectRoot: root,
            version: change.version,
          },
        });
      }
      emitSafely(events, {
        type: 'position.updated',
        actor: 'system',
        data: {
          positionId: change.id,
          level: change.level,
          version: change.version,
          ...sandboxOfChange(change),
        },
      });
    });
    templates.onInvalid(invalid => {
      notifyOnce({
        notify: {
          kind: 'problems',
          text: 'A position template has a mistake, so your change is not in use',
        },
        subject: 'Invalid position template',
        markdown: `\`${invalid.file}\` is not valid; a previous version of it, if the office had one, stays in use.\n\n${fenced(invalid.error)}`,
        metadata: { templateFile: invalid.file, hash: invalid.hash },
      });
    });
    playbooks.onChange(change => {
      // Workers follow a playbook: a project's own one silently replacing
      // a shared one would change what they do, so say so. A project's
      // lessons come on top of the office's
      const shared =
        change.id !== LESSONS_PLAYBOOK &&
        change.level === 'project' &&
        change.version !== undefined
          ? playbooks.find(change.id)
          : undefined;
      if (shared !== undefined && change.projectRoot !== undefined) {
        notifyOnce({
          notify: {
            kind: 'problems',
            text: "A project's folder changes what its workers do: look at it",
          },
          subject: 'Project playbook overrides a playbook',
          markdown: `The project at \`${change.projectRoot}\` has its own \`${change.id}\` playbook, which replaces the ${shared.level} one for that project. Check \`${projectPlaybooksDir(change.projectRoot)}\` if you did not put it there.`,
          metadata: {
            playbookOverride: change.id,
            projectRoot: change.projectRoot,
            version: change.version,
          },
        });
      }
    });
    playbooks.onInvalid(invalid => {
      notifyOnce({
        notify: {
          kind: 'problems',
          text: 'A playbook has a mistake, so your change is not in use',
        },
        subject: 'Invalid playbook',
        markdown: `\`${invalid.file}\` is not valid; a previous version of it, if the office had one, stays in use.\n\n${fenced(invalid.error)}`,
        metadata: { playbookFile: invalid.file, hash: invalid.hash },
      });
    });
    messageTemplates.onInvalid(invalid => {
      notifyOnce({
        notify: {
          kind: 'problems',
          text: 'A message template has a mistake, so your change is not in use',
        },
        subject: 'Invalid message template',
        markdown: `\`${invalid.file}\` is not valid; a previous version of it, if the office had one, or the built-in stays in use.\n\n${fenced(invalid.error)}`,
        metadata: { templateFile: invalid.file, hash: invalid.hash },
      });
    });
    messageTemplates.watch();
    for (const project of office.listProjects()) {
      templates.list(project.rootDirectory);
      playbooks.list(project.rootDirectory);
    }
    templates.watch();
    playbooks.watch();
    reloader.watch();
    stalls.start();
    ceo.routines.start();
    // A model of the user's own is tried at once, so they hear that it can't
    // be loaded now rather than at the first search
    if (
      options.embeddings === undefined &&
      global.embedding_model !== HASH_EMBEDDING_MODEL &&
      global.embedding_model !== DEFAULT_EMBEDDING_MODEL
    ) {
      void embeddings.embed('ready').catch(() => undefined);
    }
  };

  const officeBackups = new Backups({
    paths,
    settings: () => global.backups,
    office: () => officeId(database.state, paths.home),
    projects: () => office.listProjects().map(p => p.rootDirectory),
    keys: () => config.secrets.held(),
  });
  const dailyBackups = new DailyBackups({
    backups: officeBackups,
    works: () => closeNotices('backup'),
    failed: why =>
      notifyUserUnlessOpen(
        database.messages,
        {
          notify: { kind: 'problems', text: "Today's backup was not made" },
          subject: "Today's backup was not made",
          markdown: `The office tries again every hour, and this message goes when it works.\n\n${fenced(why)}\n\nTo use another folder: \`ai-office backup folder <folder>\`, or in the web UI under Settings, Office.`,
          metadata: { backup: true },
        },
        'backup'
      ),
  });
  let started = false;
  let stopping: Promise<void> | undefined;
  /** The next look for a backend, while none answers. */
  let recheck: NodeJS.Timeout | undefined;
  /** Ends a look that is under way: closing the model calls waits for it. */
  const looking = new AbortController();
  const shutDown = () =>
    runStopSteps([
      [
        'stop looking for a backend',
        () => {
          clearTimeout(recheck);
          looking.abort();
        },
      ],
      ['stop waiting for backends', () => waits.close()],
      ['stop looking for stalled projects', () => stalls.close()],
      ['stop making backups', () => dailyBackups.close()],
      ['stop starting routines', () => ceo.routines.close()],
      ['stop telling phones', () => phones.close()],
      ['stop clearing uploads', () => ceo.attachments?.close()],
      ['stop watching the settings', () => reloader.close()],
      ['stop watching the positions', () => templates.close()],
      ['stop watching the playbooks', () => playbooks.close()],
      ['stop watching the message templates', () => messageTemplates.close()],
      [
        'stop the CEO',
        () => (started && ceo.getStatus().isActive ? ceo.stop() : undefined),
      ],
      ['say no to what services ask', () => connections.calls.stop()],
      ['close the scheduler', () => scheduler.close()],
      ['remove endpoint.json', () => removeEndpoint(paths.home, process.pid)],
      ['close the API', () => api.close()],
      ['stop waiting for sign-ins', () => signIns.close()],
      ['close the office', () => office.close()],
      ['close the embeddings', () => embeddings.close?.()],
      ['close the model calls', () => modelCalls.close()],
    ]);
  const benchmarks = new SharedBenchmarks({
    home: paths.home,
    enabled: () => global.benchmarks.shared,
  });
  // Stopping through the API stops the app, which is made below
  const api = new HttpServer(
    {
      auth,
      daemon: options.daemon ?? { stop: () => app.stop() },
      office,
      ceo,
      backends: config.backends,
      backendService: backends,
      providerConnected: () => closeNotices('connectProvider'),
      // Saved first: a CEO moved to a model it can't keep across a restart
      // would be worse than one not moved
      moveCeo: change => {
        ceo.checkModel({ backend: change.backend, id: change.model });
        saveCEOModel(paths, change);
        ceo.moveTo(change.backend, change.model);
        void askToFollow();
      },
      backendUsers: id =>
        backendUsers(id, {
          workers: () => database.workers.listActive(),
          teams: async () =>
            [...(await database.teams.list())]
              .filter(
                ([, team]) =>
                  team.status === 'proposed' || team.status === 'approved'
              )
              .map(([teamId, team]) => ({
                id: teamId,
                projectId: team.projectId,
                slots: team.proposal?.slots ?? [],
              })),
          ceoBackend: () => ceo.getStatus().ceo.backend,
          templates: root => templates.templates(root),
          projectRoots: () => office.listProjects().map(p => p.rootDirectory),
          settings: () => global,
        }),
      scheduler,
      templates,
      playbooks,
      benchmarks,
      benchmarkComparisons: new BenchmarkComparisons({
        home: paths.home,
        entries: async () => (await benchmarks.list()).entries,
      }),
      benchmarkRunner: new BenchmarkRunner({ home: paths.home }),
      desktop: new Desktop({
        editor: () => global.desktop.editor,
        folder: path.join(paths.home, 'opened'),
        system: options.desktop,
      }),
      desktopProofs: new DesktopProofs(paths.home),
      lessons,
      lessonProposals: database.lessonProposals,
      messageTemplates,
      settings: reloader,
      phones,
      connections,
      signIns,
      webSearch,
      secrets: config.secrets,
      keyVariablesFile: paths.keyVariablesFile,
      tasks: ceo.board,
      workers: database.workers,
      messages: database.messages,
      messageBus,
      eventLog: database.events,
      changes: events,
      usage: budgets,
      events,
      shutdownSeconds: () => global.shutdown.timeout_seconds,
      backups: officeBackups,
      logsDir: paths.logsDir,
      diagnose: () => diagnose({ home: paths.home, execution: ceo, database }),
    },
    {
      port: server.port,
      host: server.host,
      allowedHosts: server.allowedHosts,
      workspaceRoots: server.workspaceRoots,
      // A project around the log would have its workers read all of it: the
      // one written now, and the one that waits for a restart
      deniedRoots: () => [
        ...deniedRoots,
        paths.logsDir,
        resolvePath(reloader.settings().settings.log_directory, paths.home),
        // Its workers would read every conversation, or change a backup
        ...(global.backups.folder === undefined
          ? []
          : [resolvePath(global.backups.folder, paths.home)]),
      ],
      socketPath: server.socketPath,
      trustedProxy: server.trustedProxy,
      forwardedBy: server.forwardedBy,
      corsOrigins: server.corsOrigins,
      rateLimitPerMinute: server.rateLimitPerMinute,
      requestTimeoutMs: server.requestTimeoutMs,
    }
  );
  /** Once, at the first start of a version where `egress` is the internet only. */
  const tellOfEgress = async () => {
    if ((await database.state.get(EGRESS_TOLD)) !== undefined) return;
    const office = global.execution.network === 'egress';
    const users = await networkUsers(templates, database);
    let notice = egressNotice(office, users, undefined);
    if (notice !== undefined) {
      const problem = await ceo.internetOnlyProblem();
      // Told at the next start, if the office stops meanwhile
      if (stopping !== undefined) return;
      notice = egressNotice(office, users, problem)!;
      await notifyUser(database.messages, notice);
    }
    await database.state.set(EGRESS_TOLD, 'yes');
  };

  const app: OfficeApp = {
    office,
    events,
    ceo,
    api,
    async start() {
      // Refused before anything runs
      await database.initializeSchema();
      await assertSafeBinding(server, () => auth.tokens.hasClientToken());
      // Tests bring models of their own, on backends that aren't set up
      if (options.models === undefined) checkNamedBackends(config);
      // Before the CEO starts workers that run code
      await ceo.ownNetwork.load(database.state);
      ceo.claimSandboxes(await officeId(database.state, paths.home));
      // Before anything embeds: what still fails is told again
      await closeNotices('embeddingModel');
      // Before anything can allow a call: one on its way is not tried again
      await connections.calls.recover();
      // Before anybody makes a call to one of them
      await waits.restore();
      await ceo.start();
      started = true;
      await askToFollow();
      await connections.calls.tidy();
      await ceo.attachments?.start();
      // What runs now is what is saved: a pending restart is done
      await closeNotices('restartSettings');
      await closeNotices('refusedSettings');
      await closeNotices('serverUndone');
      // The CLI's token is there before anything can call
      await auth.tokens.bootstrap(credentialsFile(paths.home));
      watchFiles();
      // What waits from before is not news
      await phones.look();
      await serve();
      dailyBackups.start();
      options.running?.(global);
      if (options.serverUndone === true) {
        await notifyUser(database.messages, {
          notify: {
            kind: 'problems',
            text: 'The new server settings were undone',
          },
          subject: 'New server settings undone',
          markdown:
            'Nobody said that the new `server` settings work, so the previous ones are back, also in `config.yaml`.\n\nTo try again, change them and restart. Then sign in and press **Keep** within two minutes, or run `ai-office office keep`.',
          metadata: { serverUndone: true },
        });
      }
      if (options.refused !== undefined) {
        await notifyUser(
          database.messages,
          refusedNotice(options.refused, paths.configFile)
        );
      }
      void tellOfEgress().catch(error =>
        Logger.warn('Could not look who had the open network', {
          error: errorMessage(error),
        })
      );
    },
    stop() {
      stopping ??= shutDown();
      return stopping;
    },
    quiesce: hurry => scheduler.quiesce(hurry),
    async checkBackends() {
      clearTimeout(recheck);
      const results = await Promise.all(
        config.backends.ids().map(id => backends.test(id, looking.signal))
      );
      // Cut short by the stop: the database may be closed by now
      if (stopping !== undefined) return;
      const unchosen = ceo.getStatus().ceo.backend === '';
      if (results.some(r => r.ok) && !unchosen) {
        await closeNotices('connectProvider');
        return;
      }
      // Work that waits for one has a notice of its own
      if (waits.list().length === 0)
        await askForProvider({
          notify: {
            kind: 'problems',
            text: unchosen
              ? 'No model is connected, so nobody can work'
              : 'No backend answers, so nobody can work',
          },
          subject: 'Connect a provider',
          markdown: [
            config.backends.ids().length === 0
              ? 'No backend is set up, so no agent can work yet.'
              : unchosen
                ? 'The CEO has no model yet, so no agent can work.'
                : `None of the backends answers (${config.backends.ids().join(', ')}), so no agent can work yet.`,
            '',
            'Connect Anthropic or OpenAI with an API key: in the web UI under **Settings → Backends → Connect a provider**, or with `ai-office backend connect anthropic` (or `openai`). Or start the local server a backend points at, or connect one: `ai-office backend connect lmstudio --ceo` (or `ollama`, or `openai-compatible --url …`). The CEO takes the model you connect, and positions that name none follow it.',
          ].join('\n'),
          metadata: { connectProvider: true },
        });
      recheck = setTimeout(
        () => void app.checkBackends(),
        options.recheckBackendsMs ?? RECHECK_BACKENDS_MS
      );
      recheck.unref();
    },
    accept: () => scheduler.accept(),
  };

  return app;
}

/** A model of the user's own is a folder, which may be written with `~`. */
function embeddingModel(global: OfficeConfig['global'], home: string): string {
  const model = global.embedding_model;
  return model.startsWith('~') ? resolvePath(model, home) : model;
}

/** Tells the user which settings are not in use, and what to do. */
function refusedNotice(
  { keys, error }: RefusedSettings,
  file: string
): UserNotice {
  const what =
    keys.length === 0
      ? `\`${file}\` can't be loaded`
      : `The office can't start with what you saved for ${keys.map(k => `\`${k}\``).join(', ')}`;
  return {
    notify: {
      kind: 'problems',
      text: 'The office can not use your new settings',
    },
    subject: 'New settings not in use',
    markdown: `${what}, so it runs with the settings it had before:\n\n${fenced(error)}\n\nYour change is still saved in \`${file}\`. Correct it or change it back, then restart the office.`,
    metadata: { refusedSettings: true },
  };
}

const isWildcard = (host: string) => hostHeaderName(host) === undefined;

/** The address this machine reaches a server bound to `host` at. */
function localUrl(host: string, port: number, secure: boolean): string {
  const local = !isWildcard(host)
    ? hostHeaderName(host)
    : host === '0.0.0.0'
      ? '127.0.0.1'
      : '[::1]';
  return `${secure ? 'https' : 'http'}://${local}:${port}`;
}

function budgetSettings(global: OfficeConfig['global']): BudgetSettings {
  return {
    project: global.budgets.project,
    job: global.budgets.job,
    daily: global.budgets.daily,
    warnAt: global.budgets.warn_at,
    turn: {
      maxSteps: global.budgets.turn.max_steps,
      maxTokens: global.budgets.turn.max_tokens,
    },
  };
}

function roomLimits({
  execution,
  scheduler,
}: OfficeConfig['global']): RoomLimits {
  return {
    maxSandboxes: scheduler.max_sandboxes ?? scheduler.max_parallel_turns,
    minFreeMemoryMb: scheduler.min_free_memory_mb,
    sandboxMemoryMb: execution.memory_mb,
  };
}

function schedulerSettings(global: OfficeConfig['global']) {
  const features = global.features;
  return {
    maxParallelTurns: global.scheduler.max_parallel_turns,
    retry: {
      maxRetries: global.model_calls.max_retries,
      backoffBaseMs: global.model_calls.backoff_base_ms,
      backoffMaxMs: global.model_calls.backoff_max_ms,
      callTimeoutMs: global.model_calls.timeout_seconds * 1000,
    },
    idleTimeoutMs:
      features?.auto_terminate_idle_workers === true
        ? features.idle_timeout_minutes * 60_000
        : undefined,
  };
}
