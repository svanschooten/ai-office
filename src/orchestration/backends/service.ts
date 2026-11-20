import {
  BackendId,
  ModelInfo,
  Result,
  success,
  failure,
} from '../../shared/types';
import { BackendRegistry } from './registry';
import type { BackendsConfig } from '../../config/backends';

import { Logger } from '../../shared/logger';

/**
 * ModelService provides a high-level API for model discovery across backends.
 */
export class ModelService {
  private registry: BackendRegistry;

  /**
   * @param registry Backend registry instance
   */
  constructor(registry: BackendRegistry = new BackendRegistry()) {
    this.registry = registry;
  }

  /**
   * Create a service over the given backends
   * @param config Parsed backends.yaml
   */
  static fromConfig(config: BackendsConfig): ModelService {
    const registry = new BackendRegistry();
    for (const [id, backendConfig] of Object.entries(config.backends)) {
      registry.register(id, backendConfig);
    }
    return new ModelService(registry);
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
