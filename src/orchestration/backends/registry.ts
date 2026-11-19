import { BackendId, ModelInfo } from '../../shared/types';
import { BackendError, NotFoundError } from '../../shared/errors';
import { z } from 'zod';
import { BackendSchema } from '../../data/config/schemas';
import { resolveApiKey } from '../../data/config/secrets';

type BackendConfig = z.infer<typeof BackendSchema>;

/**
 * BackendRegistry manages the available AI backends and provides model discovery.
 */
export class BackendRegistry {
  private backends: Map<BackendId, BackendConfig> = new Map();

  /**
   * Register a backend
   * @param id Backend identifier
   * @param config Backend configuration
   */
  register(id: BackendId, config: BackendConfig): void {
    this.backends.set(id, config);
  }

  /**
   * Get a backend configuration
   * @param id Backend identifier
   */
  getBackend(id: BackendId): BackendConfig {
    const config = this.backends.get(id);
    if (!config) {
      throw new NotFoundError('Backend', id);
    }
    return config;
  }

  /**
   * List all registered backend IDs
   */
  listBackends(): BackendId[] {
    return Array.from(this.backends.keys());
  }

  /**
   * Discover models available in a specific backend
   * @param id Backend identifier
   */
  async discoverModels(id: BackendId): Promise<ModelInfo[]> {
    const config = this.getBackend(id);

    switch (config.type) {
      case 'ollama':
        return this.discoverOllamaModels(id, config);
      case 'openai':
      case 'openai-compatible':
        return this.discoverOpenAICompatibleModels(id, config);
      case 'anthropic':
        return this.discoverAnthropicModels(id, config);
      default:
        throw new BackendError(
          id,
          `Unsupported backend type: ${(config as any).type}`
        );
    }
  }

  private async discoverOllamaModels(
    id: BackendId,
    config: BackendConfig
  ): Promise<ModelInfo[]> {
    const url = config.url || 'http://localhost:11434';
    try {
      const response = await fetch(`${url}/api/tags`, {
        signal: AbortSignal.timeout(config.timeout || 30000),
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch models: ${response.statusText}`);
      }

      const data = (await response.json()) as {
        models: Array<{ name: string; details?: { parameter_size?: string } }>;
      };

      return data.models.map(m => {
        const modelInfo: ModelInfo = {
          id: m.name,
          name: m.name,
          provider: 'ollama',
        };

        if (m.details?.parameter_size) {
          modelInfo.description = `Size: ${m.details.parameter_size}`;
        }

        return modelInfo;
      });
    } catch (error) {
      throw new BackendError(id, this.formatFetchError(error, url, 'Ollama'));
    }
  }

  private async discoverOpenAICompatibleModels(
    id: BackendId,
    config: BackendConfig
  ): Promise<ModelInfo[]> {
    const url = config.url || 'https://api.openai.com/v1';
    const apiKey = resolveApiKey(config);

    if (config.type === 'openai' && !apiKey) {
      throw new BackendError(id, 'API key is required for OpenAI backend');
    }

    try {
      const response = await fetch(`${url}/models`, {
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
        signal: AbortSignal.timeout(config.timeout || 30000),
      });

      if (!response.ok) {
        if (response.status === 401) {
          throw new Error('Authentication failed: Invalid API key');
        }
        throw new Error(`Failed to fetch models: ${response.statusText}`);
      }

      const data = (await response.json()) as { data: Array<{ id: string }> };

      return data.data.map(m => ({
        id: m.id,
        name: m.id,
        provider: config.type,
      }));
    } catch (error) {
      throw new BackendError(
        id,
        this.formatFetchError(error, url, config.type)
      );
    }
  }

  private async discoverAnthropicModels(
    id: BackendId,
    config: BackendConfig
  ): Promise<ModelInfo[]> {
    const url = 'https://api.anthropic.com/v1/models';
    const apiKey = resolveApiKey(config);

    if (!apiKey) {
      throw new BackendError(id, 'API key is required for Anthropic backend');
    }

    try {
      const response = await fetch(url, {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: AbortSignal.timeout(config.timeout || 30000),
      });

      if (!response.ok) {
        if (response.status === 401) {
          throw new Error('Authentication failed: Invalid API key');
        }
        throw new Error(`Failed to fetch models: ${response.statusText}`);
      }

      const data = (await response.json()) as {
        data: Array<{ id: string; display_name: string }>;
      };

      return data.data.map(m => ({
        id: m.id,
        name: m.display_name || m.id,
        provider: 'anthropic',
      }));
    } catch (error) {
      throw new BackendError(
        id,
        this.formatFetchError(error, url, 'Anthropic')
      );
    }
  }

  /**
   * Format a fetch error into a user-friendly message
   */
  private formatFetchError(error: any, url: string, provider: string): string {
    if (error instanceof BackendError) {
      return error.message;
    }

    const message = error instanceof Error ? error.message : String(error);

    // Check for common connection errors
    const cause = error?.cause;
    const code = cause?.code || error?.code;

    if (code === 'ECONNREFUSED') {
      return `Could not connect to ${provider} at ${url}. Please ensure the service is running and accessible.`;
    }

    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
      return `Could not resolve host for ${provider} at ${url}. Please check your internet connection and the URL.`;
    }

    if (
      error.name === 'TimeoutError' ||
      message.includes('timeout') ||
      message.includes('timed out')
    ) {
      return `Request to ${provider} timed out. The service might be overloaded or slow.`;
    }

    if (message === 'fetch failed' && !cause) {
      return `Failed to connect to ${provider} at ${url}.`;
    }

    return message;
  }
}
