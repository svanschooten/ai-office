import * as path from 'path';
import { homedir } from 'os';
import { WorkerInstance } from './instance';
import { WorkerDatabase } from '../data/database/connection';
import { EventBus } from '../shared/event-bus';
import { z } from 'zod';
import { GlobalConfigSchema, PositionSchema, WorkerSchema } from '../data/config/schemas';
import { AIOfficeError } from '../shared/errors';

type GlobalConfig = z.infer<typeof GlobalConfigSchema>;
type PositionConfig = z.infer<typeof PositionSchema>;
type WorkerConfig = z.infer<typeof WorkerSchema>;

/**
 * WorkerSpawner handles the creation and initialization of worker agents.
 * 
 * It ensures that each worker has its own database, proper configuration,
 * and is correctly connected to the system-wide event bus.
 */
export class WorkerSpawner {
  private globalConfig: GlobalConfig;
  private eventBus: EventBus;

  constructor(globalConfig: GlobalConfig) {
    this.globalConfig = globalConfig;
    this.eventBus = EventBus.getInstance();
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
      spawnReason?: string;
      variables?: Record<string, string>;
    } = {}
  ): Promise<WorkerInstance> {
    const workerId = `worker-${name.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}`;
    
    // Determine data directory
    const dataDir = this.resolveDataDir(workerId);
    const dbPath = path.join(dataDir, 'worker.db');

    // Create worker configuration
    const workerConfig: WorkerConfig = {
      id: workerId as any, // Zod regex check might fail if name is weird, but we'll trust it for now
      name,
      position: position.id,
      team: options.team,
      backend: options.backend || position.default_backend || this.globalConfig.default_backend || 'ollama',
      model: options.model || position.default_model || 'llama3',
      brave_mode: position.default_brave_mode || false,
      spawned_by: 'ceo', // Defaulting to CEO for now
      spawned_at: new Date().toISOString(),
      spawn_reason: options.spawnReason,
      status: 'active',
      variables: options.variables
    };

    // Validate worker config
    try {
      WorkerSchema.parse(workerConfig);
    } catch (error) {
      if (error instanceof z.ZodError) {
        throw new AIOfficeError(`Invalid worker configuration: ${error.message}`);
      }
      throw error;
    }

    // Initialize worker database
    const db = new WorkerDatabase(dbPath);

    // Create worker instance
    const instance = new WorkerInstance(
      workerConfig,
      position,
      db,
      this.eventBus
    );

    // Initialize instance
    await instance.initialize();

    return instance;
  }

  /**
   * Resolve the data directory for a worker
   */
  private resolveDataDir(workerId: string): string {
    let root = this.globalConfig.data_directory;
    
    // Handle tilde in path
    if (root.startsWith('~')) {
      root = path.join(homedir(), root.slice(1));
    }

    return path.join(root, 'workers', workerId);
  }
}
