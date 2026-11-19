import * as fs from 'fs';
import * as path from 'path';
import { resolvePath } from '../shared/paths';
import { WorkerInstance } from './instance';
import { WorkerDatabase } from '../data/database/connection';
import { MessageBus } from '../shared/message-bus';
import { z } from 'zod';
import {
  ExecutionConfigSchema,
  GlobalConfigSchema,
  PositionSchema,
  WorkerSchema,
} from '../data/config/schemas';
import { AIOfficeError } from '../shared/errors';
import { loadPositionConfig } from '../data/config/loader';
import { Logger } from '../shared/logger';
import { ExecutionService } from '../execution/service';

type GlobalConfig = z.infer<typeof GlobalConfigSchema>;
type PositionConfig = z.infer<typeof PositionSchema>;
type WorkerConfig = z.infer<typeof WorkerSchema>;

/**
 * WorkerSpawner handles the creation and initialization of worker agents.
 *
 * It ensures that each worker has its own database, proper configuration,
 * correct configuration, and is correctly connected to the system-wide message bus.
 */
export class WorkerSpawner {
  private globalConfig: GlobalConfig;
  private messageBus: MessageBus;
  private execution: ExecutionService;

  constructor(
    globalConfig: GlobalConfig,
    messageBus: MessageBus,
    execution?: ExecutionService
  ) {
    this.globalConfig = globalConfig;
    this.messageBus = messageBus;
    this.execution =
      execution ??
      new ExecutionService(
        // Parsed configs always have it; only partial test configs don't.
        globalConfig.execution ?? ExecutionConfigSchema.parse({})
      );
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
      spawnReason?: string;
      variables?: Record<string, string>;
    }
  ): Promise<WorkerInstance> {
    const workerId = `worker-${name.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}`;

    /**
     * Determine data directory
     */
    const dataDir = this.resolveDataDir(workerId);
    const dbPath = path.join(dataDir, 'worker.db');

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
      status: 'active',
      variables: options.variables,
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

    /**
     * Initialize worker database
     */
    const db = new WorkerDatabase(dbPath);

    /**
     * Create worker instance
     */
    const instance = new WorkerInstance(
      workerConfig,
      position,
      db,
      this.messageBus,
      this.execution,
      this.globalConfig.web
    );

    /**
     * Initialize instance
     */
    await instance.initialize();

    return instance;
  }

  /**
   * Resolve the data directory for a worker
   */
  private resolveDataDir(workerId: string): string {
    const root = resolvePath(this.globalConfig.data_directory);
    return path.join(root, 'workers', workerId);
  }

  /**
   * Recover all workers from the data directory
   * @param positionsDir Directory containing position templates
   */
  async recoverWorkers(positionsDir: string): Promise<WorkerInstance[]> {
    const workersDir = this.resolveDataDir('');

    if (!fs.existsSync(workersDir)) {
      return [];
    }

    const workerDirs = fs.readdirSync(workersDir);
    const instances: WorkerInstance[] = [];

    for (const workerId of workerDirs) {
      const dbPath = path.join(workersDir, workerId, 'worker.db');
      if (fs.existsSync(dbPath)) {
        try {
          const db = new WorkerDatabase(dbPath);
          const state = await db.getState(workerId);

          if (state?.config) {
            const positionPath = path.join(
              positionsDir,
              `${state.config.position}.yaml`
            );
            const position = loadPositionConfig(positionPath);

            const instance = new WorkerInstance(
              state.config,
              position,
              db,
              this.messageBus,
              this.execution,
              this.globalConfig.web
            );

            // Re-initialize (subscribe to events, etc.)
            await instance.initialize();
            instances.push(instance);

            Logger.info(`Recovered worker ${state.config.name} (${workerId})`);
          } else {
            await db.close();
          }
        } catch (error) {
          Logger.error(`Failed to recover worker ${workerId}`, {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    return instances;
  }
}
