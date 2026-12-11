/**
 * Hosted providers a user can connect with an API key, and what a backend
 * for each needs. One table, for the API, the CLI and the web UI.
 */

export interface ProviderModel {
  id: string;
  name: string;
  /** US dollars per million tokens, as published when this was written. */
  pricing?: { input_per_mtok: number; output_per_mtok: number } | undefined;
}

export interface Provider {
  /** Also the id the backend gets unless another is given. */
  id: 'anthropic' | 'openai';
  name: string;
  /** The backend type. */
  type: 'anthropic' | 'openai';
  /** The environment variable its own tools read the key from. */
  env: string;
  /** Where to create a key. */
  keys_url: string;
  /** Models known to work well, best first; the backend lists all it has. */
  models: ProviderModel[];
}

export const PROVIDERS: readonly Provider[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    type: 'anthropic',
    env: 'ANTHROPIC_API_KEY',
    // An API key from the Claude Console; a Claude.ai subscription does not
    // sign in other applications
    keys_url: 'https://platform.claude.com/settings/keys',
    models: [
      {
        id: 'claude-opus-5-5',
        name: 'Claude Opus 5.5',
        pricing: { input_per_mtok: 4, output_per_mtok: 20 },
      },
      {
        id: 'claude-sonnet-5-5',
        name: 'Claude Sonnet 5.5',
        pricing: { input_per_mtok: 2, output_per_mtok: 10 },
      },
      {
        id: 'claude-haiku-5-5',
        name: 'Claude Haiku 5.5',
        pricing: { input_per_mtok: 0.1, output_per_mtok: 0.5 },
      },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    type: 'openai',
    env: 'OPENAI_API_KEY',
    keys_url: 'https://platform.openai.com/api-keys',
    // Picked from what the account lists; prices are not filled in
    models: [],
  },
];

export function findProvider(id: string): Provider | undefined {
  return PROVIDERS.find(p => p.id === id);
}

/** Known prices of a provider's models, as a backend's `pricing`. */
export function providerPricing(
  provider: Provider
): Record<string, { input_per_mtok: number; output_per_mtok: number }> {
  return Object.fromEntries(
    provider.models.flatMap(m =>
      m.pricing === undefined ? [] : [[m.id, m.pricing]]
    )
  );
}
