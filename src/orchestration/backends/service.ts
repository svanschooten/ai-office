import {
  BackendId,
  ModelInfo,
  Result,
  success,
  failure,
} from '../../shared/types';
import { BackendRegistry } from './registry';
import { loadBackendsConfig } from '../../data/config/loader';

import { Logger } from '../../shared/logger';

/**
 * ModelService provides a high-level API for model discovery across backends.
 */
export class ModelService {
  private static instance: ModelService;
  private registry: BackendRegistry;

  /**
   * Private constructor to enforce singleton pattern
   * @param registry Backend registry instance
   */
  private constructor(registry: BackendRegistry = new BackendRegistry()) {
    this.registry = registry;
  }

  /**
   * Get the singleton instance of ModelService
   */
  public static getInstance(): ModelService {
    if (!this.instance) {
      this.instance = new ModelService();
    }
    return this.instance;
  }

  /**
   * Initialize the service by loading backends from configuration
   * @param configPath Path to backends.yaml
   */
  initialize(configPath: string): void {
    const config = loadBackendsConfig(configPath);
    for (const [id, backendConfig] of Object.entries(config.backends)) {
      this.registry.register(id, backendConfig);
    }
  }

  /**
   * List all available backends
   */
  listBackends(): BackendId[] {
    return this.registry.listBackends();
  }

  /**
   * Discover models for all registered backends
   */
  async discoverAllModels(): Promise<Map<BackendId, Result<ModelInfo[]>>> {
    const backendIds = this.registry.listBackends();
    const results = new Map<BackendId, Result<ModelInfo[]>>();

    await Promise.all(
      backendIds.map(async id => {
        try {
          const models = await this.registry.discoverModels(id);
          results.set(id, success(models));
        } catch (error) {
          Logger.error(`Failed to discover models for backend ${id}`, {
            error: error instanceof Error ? error.message : String(error),
          });
          results.set(
            id,
            failure(error instanceof Error ? error : new Error(String(error)))
          );
        }
      })
    );

    return results;
  }

  /**
   * Discover models for a specific backend
   * @param id Backend identifier
   */
  async discoverModels(id: BackendId): Promise<Result<ModelInfo[]>> {
    try {
      const models = await this.registry.discoverModels(id);
      return success(models);
    } catch (error) {
      return failure(error instanceof Error ? error : new Error(String(error)));
    }
  }
}

// Export the singleton getter
export const getModelService = () => ModelService.getInstance();
