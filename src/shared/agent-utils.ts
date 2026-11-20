import type { BackendConfig } from '../config/backends';
import { resolveApiKey } from '../data/config/secrets';

/** A Mastra model config and the backend type it came from. */
export interface ResolvedModel {
  modelConfig: any;
  type: string;
}

/** Turns a backend and model id into a Mastra model config. */
export type ModelResolver = (
  backendId: string,
  modelId: string
) => ResolvedModel;

/** Where the resolver looks up backends. */
export interface BackendLookup {
  get(id: string): BackendConfig | undefined;
}

/**
 * Create a resolver over the configured backends.
 * @param backends The office's backends (read once at startup)
 */
export function createModelResolver(backends: BackendLookup): ModelResolver {
  return (backendId, modelId) => {
    const backendConfig = backends.get(backendId);
    if (!backendConfig) {
      throw new Error(`Backend configuration not found: ${backendId}`);
    }
    return {
      modelConfig: modelConfigFor(backendConfig, modelId),
      type: backendConfig.type,
    };
  };
}

function modelConfigFor(backendConfig: BackendConfig, modelId: string) {
  if (backendConfig.type === 'ollama') {
    return {
      provider: 'openai',
      id: modelId,
      url: backendConfig.url
        ? `${backendConfig.url}/v1`
        : 'http://localhost:11434/v1',
    };
  }
  if (backendConfig.type === 'openai-compatible') {
    return {
      provider: 'openai',
      id: modelId,
      url: backendConfig.url,
      apiKey: resolveApiKey(backendConfig),
    };
  }
  return {
    provider: backendConfig.type,
    id: modelId,
    apiKey: resolveApiKey(backendConfig),
    url: backendConfig.url,
  };
}
