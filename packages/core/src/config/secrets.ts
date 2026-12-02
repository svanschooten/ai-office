/**
 * Backend secrets: resolving keys and keeping them out of API responses.
 */

export interface BackendSecretFields {
  api_key?: string | undefined;
  api_key_env?: string | undefined;
}

export type ApiKeySource = 'env' | 'literal' | 'none';

function envKey(
  config: BackendSecretFields,
  env: NodeJS.ProcessEnv
): string | undefined {
  if (config.api_key_env === undefined || config.api_key_env === '') {
    return undefined;
  }
  const value = env[config.api_key_env];
  return value === undefined || value === '' ? undefined : value;
}

/** The key to use: the environment variable wins over a literal key. */
export function resolveApiKey(
  config: BackendSecretFields,
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  const fromEnv = envKey(config, env);
  if (fromEnv !== undefined) return fromEnv;
  return config.api_key === undefined || config.api_key === ''
    ? undefined
    : config.api_key;
}

export function apiKeySource(
  config: BackendSecretFields,
  env: NodeJS.ProcessEnv = process.env
): ApiKeySource {
  if (envKey(config, env) !== undefined) return 'env';
  return config.api_key === undefined || config.api_key === ''
    ? 'none'
    : 'literal';
}

/** A backend as the API shows it: never contains the key itself. */
export function redactBackend<T extends BackendSecretFields>(
  id: string,
  backend: T,
  env: NodeJS.ProcessEnv = process.env
) {
  const { api_key: _key, ...rest } = backend;
  return {
    id,
    ...rest,
    has_api_key: resolveApiKey(backend, env) !== undefined,
    api_key_source: apiKeySource(backend, env),
    /** A literal key is in backends.yaml, even if api_key_env takes precedence. */
    literal_api_key_stored:
      backend.api_key !== undefined && backend.api_key !== '',
  };
}
