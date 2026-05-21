import * as path from 'path';
import { BackendId, ModelInfo, Result, success, failure } from '../../shared/types';
import { BackendRegistry } from './registry';
import { loadBackendsConfig } from '../../data/config/loader';
import { BackendError } from '../../shared/errors';

/**
 * ModelService provides a high-level API for model discovery across backends.
 */
export class ModelService {
  private registry: BackendRegistry;

  constructor(registry: BackendRegistry = new BackendRegistry()) {
    this.registry = registry;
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
      backendIds.map(async (id) => {
        try {
          const models = await this.registry.discoverModels(id);
          results.set(id, success(models));
        } catch (error) {
          results.set(id, failure(error instanceof Error ? error : new Error(String(error))));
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

// Export a singleton instance for easy use
export const modelService = new ModelService();
