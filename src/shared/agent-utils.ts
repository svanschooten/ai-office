import * as path from 'path';
import { loadBackendsConfig } from '../data/config/loader';
import { resolveApiKey } from '../data/config/secrets';
import { getConfigDir } from './paths';

/**
 * Resolves the model configuration for a Mastra agent based on the provided backend and model.
 *
 * @param backendId ID of the backend from backends.yaml
 * @param modelId ID of the model
 * @param projectRoot Root directory of the project to find configuration
 * @returns Mastra model configuration
 */
export function resolveModelConfig(
  backendId: string,
  modelId: string,
  projectRoot: string
) {
  const backendsConfigPath = path.join(
    getConfigDir(projectRoot),
    'backends.yaml'
  );
  const backendsConfig = loadBackendsConfig(backendsConfigPath);
  const backendConfig = backendsConfig.backends[backendId];

  if (!backendConfig) {
    throw new Error(`Backend configuration not found: ${backendId}`);
  }

  let modelConfig: any;

  if (backendConfig.type === 'ollama') {
    modelConfig = {
      provider: 'openai',
      id: modelId,
      url: backendConfig.url
        ? `${backendConfig.url}/v1`
        : 'http://localhost:11434/v1',
    };
  } else if (backendConfig.type === 'openai-compatible') {
    modelConfig = {
      provider: 'openai',
      id: modelId,
      url: backendConfig.url,
      apiKey: resolveApiKey(backendConfig),
    };
  } else {
    modelConfig = {
      provider: backendConfig.type,
      id: modelId,
      apiKey: resolveApiKey(backendConfig),
      url: backendConfig.url,
    };
  }

  return {
    modelConfig,
    type: backendConfig.type,
  };
}
