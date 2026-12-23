/**
 * The search services behind `web_search`, and which key goes to the one in
 * use. A key is kept by service, so changing the service never sends the
 * key of one to the other.
 */

export const SEARCH_SERVICE_IDS = ['tavily', 'brave'] as const;
export type SearchServiceId = (typeof SEARCH_SERVICE_IDS)[number];

export interface SearchServicePreset {
  id: SearchServiceId;
  name: string;
  /** The environment variable its own tools read the key from. */
  env: string;
  /** Where to create a key. */
  keysUrl: string;
}

export const SEARCH_SERVICES: Record<SearchServiceId, SearchServicePreset> = {
  tavily: {
    id: 'tavily',
    name: 'Tavily',
    env: 'TAVILY_API_KEY',
    keysUrl: 'https://app.tavily.com',
  },
  brave: {
    id: 'brave',
    name: 'Brave Search',
    env: 'BRAVE_API_KEY',
    keysUrl: 'https://api-dashboard.search.brave.com',
  },
};

/** `web.search` in config.yaml. */
export interface WebSearchSettings {
  service?: SearchServiceId | undefined;
  api_key_env?: string | undefined;
}

/** A key, and where it was found. */
export interface FoundSearchKey {
  key: string;
  source: 'env' | 'secret';
  /** The variable, when it comes from one. */
  env?: string;
}

/**
 * The key for the service in use: from the variable the settings name, else
 * from `secrets.yaml`, else from the service's own variable.
 */
export function findSearchKey(
  settings: WebSearchSettings,
  stored: (service: SearchServiceId) => string | undefined,
  env: NodeJS.ProcessEnv = process.env
): FoundSearchKey | undefined {
  const { service, api_key_env: named } = settings;
  if (service === undefined) return undefined;
  const fromEnv = (name: string | undefined): FoundSearchKey | undefined => {
    const key = name === undefined ? undefined : env[name];
    return name === undefined || key === undefined || key === ''
      ? undefined
      : { key, source: 'env', env: name };
  };
  const secret = stored(service);
  return (
    fromEnv(named) ??
    (secret === undefined ? undefined : { key: secret, source: 'secret' }) ??
    fromEnv(SEARCH_SERVICES[service].env)
  );
}
