import { turnOptions } from '../../runtime/turn-runner';
import { newId } from '../../core/ids';
import { WorkerDeps, WorkerInstance } from './instance';
import type { OfficeDatabase } from '../../store/office-database';
import { WorkerStore } from '../../store/worker-store';
import type { WorkerRecord } from '../../store/repositories/workers';
import { z } from 'zod';
import {
  ExecutionConfigSchema,
  GlobalConfigSchema,
  PositionSchema,
  WorkerSchema,
} from '../../config/schemas';
import { AIOfficeError } from '../../core/errors';
import type { PositionCatalog } from '../../config/positions';
import { Logger } from '../../core/logger';
import type { PositionRole } from '../../core/roles';
import { ExecutionService } from '../../runtime/execution/service';

type GlobalConfig = z.infer<typeof GlobalConfigSchema>;
type PositionConfig = z.infer<typeof PositionSchema>;
type WorkerConfig = z.infer<typeof WorkerSchema>;

export interface SpawnerDeps extends Omit<WorkerDeps, 'web' | 'docs'> {
  /** The office store; workers keep their state in office.db. */
  store: OfficeDatabase;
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
  private workerDeps: WorkerDeps;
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
    this.workerDeps = {
      messageBus: deps.messageBus,
      models: deps.models,
      embeddings: deps.embeddings,
      docs: deps.store.docs,
      events: deps.events,
      execution: this.execution,
      web: globalConfig.web,
      scheduler: deps.scheduler,
      onTerminated: deps.onTerminated,
      oversight: deps.oversight,
      mayRetire: deps.mayRetire,
      turns: turnOptions(globalConfig.turns),
      context: {
        summaryBackend: globalConfig.context?.summary_backend,
        summaryModel: globalConfig.context?.summary_model,
        maxSummaryChars: globalConfig.context?.max_summary_chars,
        maxEntryChars: globalConfig.context?.max_entry_chars,
      },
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
      id: workerId as any, // TODO: Ensure worker ID matches Zod schema regex
      name,
      position: position.id,
      team: options.team,
      root_directory: options.rootDirectory,
      backend:
        options.backend ||
        position.default_backend ||
        this.globalConfig.default_backend ||
        'ollama',
      model: options.model || position.default_model || 'llama3',
      brave_mode: position.default_brave_mode || false,
      spawned_by: 'ceo',
      spawned_at: new Date().toISOString(),
      spawn_reason: options.spawnReason,
      variables: options.variables,
      current_project: options.projectId,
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
        const position = positions.require(record.config.position);
        const instance = new WorkerInstance(
          record.config,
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
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return instances;
  }
}
