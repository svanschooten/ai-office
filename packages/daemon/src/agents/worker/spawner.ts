import { turnOptions } from '../../runtime/turn-runner';
import {
  chooseModel,
  positionChoice,
} from '@svanschooten/ai-office-core/config/model-choice';
import { newId } from '@svanschooten/ai-office-core/ids';
import { LiveSettings, WorkerDeps, WorkerInstance } from './instance';
import type { OfficeDatabase } from '../../store/office-database';
import { WorkerStore } from '../../store/worker-store';
import type { WorkerRecord } from '../../store/repositories/workers';
import { z } from 'zod';
import {
  ExecutionConfigSchema,
  GlobalConfigSchema,
  PositionSchema,
  WorkerSchema,
} from '@svanschooten/ai-office-core/config/schemas';
import {
  AIOfficeError,
  NotFoundError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { templateVersion } from '@svanschooten/ai-office-core/config/positions';
import type { PositionCatalog } from '@svanschooten/ai-office-core/config/positions';
import { pinPlaybooks, type PlaybookCatalog } from './playbook-pins';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { PositionRole } from '@svanschooten/ai-office-core/roles';
import { ExecutionService } from '../../runtime/execution/service';

type GlobalConfig = z.infer<typeof GlobalConfigSchema>;
type PositionConfig = z.infer<typeof PositionSchema>;
type WorkerConfig = z.infer<typeof WorkerSchema>;

/** What hired workers follow of the office settings, new hires included. */
export function liveSettingsOf(globalConfig: GlobalConfig): LiveSettings {
  return {
    web: globalConfig.web,
    variableDefaults: globalConfig.default_position_variables,
    turns: turnOptions(globalConfig.turns),
    context: {
      summaryBackend: globalConfig.context?.summary_backend,
      summaryModel: globalConfig.context?.summary_model,
      maxSummaryChars: globalConfig.context?.max_summary_chars,
      maxEntryChars: globalConfig.context?.max_entry_chars,
    },
  };
}

const NONE = { backend: '', model: '' };

export interface SpawnerDeps extends Omit<
  WorkerDeps,
  'web' | 'docs' | 'templates' | 'playbooks' | 'variableDefaults' | 'followsCeo'
> {
  /** The office store; workers keep their state in office.db. */
  store: OfficeDatabase;
  /** The playbooks workers are pinned to when hired (ADR-023). */
  playbooks?: PlaybookCatalog | undefined;
}

/**
 * WorkerSpawner handles the creation and initialization of worker agents.
 *
 * Each worker gets a validated configuration, its rows in office.db and a
 * connection to the system-wide message bus.
 */
export class WorkerSpawner {
  private globalConfig: GlobalConfig;
  private execution: ExecutionService;
  private readonly deps: SpawnerDeps;
  private store: OfficeDatabase;

  constructor(globalConfig: GlobalConfig, deps: SpawnerDeps) {
    this.globalConfig = globalConfig;
    this.store = deps.store;
    this.execution =
      deps.execution ??
      new ExecutionService(
        // Parsed configs always have it; only partial test configs don't.
        globalConfig.execution ?? ExecutionConfigSchema.parse({})
      );
    this.deps = deps;
  }

  /**
   * What new workers are given. Read from the config each time, which may be
   * reloaded.
   */
  private get workerDeps(): WorkerDeps {
    const deps = this.deps;
    const globalConfig = this.globalConfig;
    return {
      messageBus: deps.messageBus,
      models: deps.models,
      embeddings: deps.embeddings,
      docs: deps.store.docs,
      events: deps.events,
      execution: this.execution,
      search: deps.search,
      connections: deps.connections,
      scheduler: deps.scheduler,
      onTerminated: deps.onTerminated,
      oversight: deps.oversight,
      board: deps.board,
      project: id => deps.store.projects.get(id),
      messageTemplates: deps.messageTemplates,
      templates: deps.store.templateVersions,
      playbooks: deps.store.playbookVersions,
      whenIdle: deps.whenIdle,
      onResting: deps.onResting,
      memory: deps.memory,
      ceoModel: deps.ceoModel,
      followsCeo: () => globalConfig.kept_models?.positions === undefined,
      ...liveSettingsOf(globalConfig),
    };
  }

  /** The sandbox shared by all workers' execution tools. */
  getExecutionService(): ExecutionService {
    return this.execution;
  }

  /**
   * Spawn a new worker
   * @param name Name of the worker
   * @param position Position template for the worker
   * @param options Additional options (backend, model, etc.)
   */
  async spawn(
    name: string,
    position: PositionConfig,
    options: {
      backend?: string;
      model?: string;
      team?: string;
      rootDirectory: string;
      projectId?: string | undefined;
      spawnReason?: string;
      variables?: Record<string, string> | undefined;
      /** The slot of the team proposal the worker fills. */
      slotId?: string | undefined;
      /** The template's version, to pin the worker to. */
      version?: string | undefined;
      role?: PositionRole | undefined;
      lead?: boolean | undefined;
      workstream?: string | undefined;
    }
  ): Promise<WorkerInstance> {
    // The name is for people; the id only has to be unique
    const workerId = `worker-${newId()}`;

    /**
     * Create worker configuration
     */
    const workerConfig: WorkerConfig = {
      id: workerId,
      name,
      position: position.id,
      team: options.team,
      root_directory: options.rootDirectory,
      ...chooseModel(
        this.deps.ceoModel?.() ?? NONE,
        [options, positionChoice(position)],
        { asBefore: this.globalConfig.kept_models?.positions !== undefined }
      ),
      brave_mode: position.default_brave_mode || false,
      spawned_by: 'ceo',
      spawned_at: new Date().toISOString(),
      spawn_reason: options.spawnReason,
      variables: options.variables,
      current_project: options.projectId,
      slot_id: options.slotId,
      template_version: options.version ?? templateVersion(position),
      // A position that names a playbook the office lacks is refused
      playbook_versions: await pinPlaybooks(position.playbooks ?? [], {
        catalog: this.deps.playbooks,
        store: this.store.playbookVersions,
        projectRoot: options.rootDirectory,
      }),
      role: options.role,
      lead: options.lead,
      workstream: options.workstream,
    };

    /**
     * Validate worker configuration
     */
    try {
      WorkerSchema.parse(workerConfig);
    } catch (error) {
      if (error instanceof z.ZodError) {
        throw new AIOfficeError(
          `Invalid worker configuration: ${error.message}`
        );
      }
      throw error;
    }

    await this.store.templateVersions.save(
      workerConfig.template_version!,
      position
    );
    const db = new WorkerStore(this.store, workerId, this.workerDeps.events);

    /**
     * Create worker instance
     */
    const instance = new WorkerInstance(
      workerConfig,
      position,
      db,
      this.workerDeps
    );

    await this.workerDeps.events?.emit({
      type: 'worker.hired',
      actor: 'ceo',
      workerId,
      projectId: workerConfig.current_project,
      data: { name, position: position.id, teamId: options.team },
    });

    /**
     * Initialize instance
     */
    await instance.initialize();

    return instance;
  }

  /**
   * The template a stored worker works from: the version it was hired with,
   * or, for one hired before versions were kept, the current one.
   */
  private async pinned(
    record: WorkerRecord,
    positions: PositionCatalog
  ): Promise<{ position: PositionConfig; config: WorkerRecord['config'] }> {
    const version = record.config.template_version;
    const stored =
      version === undefined
        ? undefined
        : await this.store.templateVersions.get(version);
    if (stored !== undefined) {
      return {
        position: stored,
        config: await this.withPlaybooks(stored, record.config),
      };
    }
    const current = positions.find(
      record.config.position,
      record.config.root_directory
    );
    if (current === undefined) {
      throw new NotFoundError('Position', record.config.position);
    }
    await this.store.templateVersions.save(current.version, current.config);
    return {
      position: current.config,
      config: await this.withPlaybooks(current.config, {
        ...record.config,
        template_version: current.version,
      }),
    };
  }

  /**
   * A stored worker's config with its playbooks pinned: those it was hired
   * with, or for one hired before playbooks were, the current ones.
   */
  private async withPlaybooks(
    position: PositionConfig,
    config: WorkerRecord['config']
  ): Promise<WorkerRecord['config']> {
    const listed = position.playbooks ?? [];
    if (config.playbook_versions !== undefined || listed.length === 0) {
      return config;
    }
    return {
      ...config,
      playbook_versions: await pinPlaybooks(
        listed,
        {
          catalog: this.deps.playbooks,
          store: this.store.playbookVersions,
          projectRoot: config.root_directory,
        },
        { lenient: true }
      ),
    };
  }

  /**
   * Recover every worker that isn't terminated
   * @param positions The position templates workers were hired from
   * @param include Which of them to bring back; all by default
   */
  async recoverWorkers(
    positions: PositionCatalog,
    include: (record: WorkerRecord) => boolean = () => true
  ): Promise<WorkerInstance[]> {
    const instances: WorkerInstance[] = [];
    for (const record of await this.store.workers.listActive()) {
      if (!include(record)) continue;
      try {
        const { position, config } = await this.pinned(record, positions);
        const instance = new WorkerInstance(
          config,
          position,
          new WorkerStore(this.store, record.id, this.workerDeps.events),
          this.workerDeps
        );
        // Re-initialize (subscribe to events, etc.)
        await instance.initialize();
        instances.push(instance);
        await this.workerDeps.events?.emit({
          type: 'worker.recovered',
          actor: 'system',
          workerId: record.id,
          projectId: record.config.current_project,
          data: { name: record.config.name, position: record.config.position },
        });
        Logger.info(`Recovered worker ${record.config.name} (${record.id})`);
      } catch (error) {
        Logger.error(`Failed to recover worker ${record.id}`, {
          error: errorMessage(error),
        });
      }
    }
    return instances;
  }
}
