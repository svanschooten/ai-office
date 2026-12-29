/**
 * Providers a user can connect in one step, and what a backend for each
 * needs: hosted ones with an API key, local servers with their address.
 * One table, for the API, the CLI and the web UI.
 */
import { isIP } from 'node:net';
import { isPrivateAddress } from '../addresses';

export interface ProviderModel {
  id: string;
  name: string;
  /** US dollars per million tokens, as published when this was written. */
  pricing?: { input_per_mtok: number; output_per_mtok: number } | undefined;
}

export interface Provider {
  /** Also the id the backend gets unless another is given. */
  id: 'anthropic' | 'openai' | 'lmstudio' | 'ollama' | 'openai-compatible';
  name: string;
  /** One line on what it is. */
  description: string;
  /** The backend type. */
  type: 'anthropic' | 'openai' | 'ollama' | 'openai-compatible';
  /**
   * `hosted` needs an API key; `local` is a server on your machine or
   * network, which needs its address and seldom a key.
   */
  kind: 'hosted' | 'local';
  /** The environment variable its own tools read the key from. */
  env?: string | undefined;
  /** Where to create a key. */
  keys_url?: string | undefined;
  /** The address it listens on by default; without one it must be given. */
  url?: string | undefined;
  /** Models known to work well, best first; the backend lists all it has. */
  models: ProviderModel[];
}

export const PROVIDERS: readonly Provider[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    description: 'Claude models, with an API key',
    type: 'anthropic',
    kind: 'hosted',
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
    description: 'GPT models, with an API key',
    type: 'openai',
    kind: 'hosted',
    env: 'OPENAI_API_KEY',
    keys_url: 'https://platform.openai.com/api-keys',
    // Picked from what the account lists; prices are not filled in
    models: [],
  },
  {
    id: 'lmstudio',
    name: 'LM Studio',
    description: 'Models you load in LM Studio, with its server started',
    type: 'openai-compatible',
    kind: 'local',
    url: 'http://localhost:1234/v1',
    models: [],
  },
  {
    id: 'ollama',
    name: 'Ollama',
    description: 'Models you pulled with Ollama',
    type: 'ollama',
    kind: 'local',
    url: 'http://localhost:11434',
    models: [],
  },
  {
    id: 'openai-compatible',
    name: 'OpenAI-compatible server',
    description:
      'vLLM, llama.cpp, LocalAI or another server with /v1/chat/completions',
    type: 'openai-compatible',
    kind: 'local',
    models: [],
  },
];

/** Where a backend of a type is reached when it has no `url`. */
export const DEFAULT_URLS: Readonly<Record<Provider['type'], string>> = {
  anthropic: 'https://api.anthropic.com/v1',
  openai: 'https://api.openai.com/v1',
  'openai-compatible': 'https://api.openai.com/v1',
  ollama: 'http://localhost:11434',
};

/**
 * Whether a backend is a server on this machine or network. A name that is
 * not an address is taken for one when it has no dot, or an ending that is
 * for that.
 */
export function isLocalServer({
  type,
  url = DEFAULT_URLS[type as keyof typeof DEFAULT_URLS],
}: {
  type: string;
  url?: string | undefined;
}): boolean {
  if (url === undefined) return true;
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isIP(host) !== 0) return isPrivateAddress(host);
  return (
    !host.includes('.') ||
    /\.(local|localhost|lan|home|internal|home\.arpa)$/.test(host)
  );
}

export function findProvider(id: string): Provider | undefined {
  return PROVIDERS.find(p => p.id === id);
}

/**
 * The preset a backend belongs to. LM Studio and other OpenAI-compatible
 * servers share a type, so a backend named after a preset, or on its
 * default port, is that one's; the rest are the preset without an address.
 */
export function providerOf(
  id: string,
  backend: { type: string; url?: string | undefined }
): Provider | undefined {
  const candidates = PROVIDERS.filter(p => p.type === backend.type);
  return (
    candidates.find(p => p.id === id) ??
    candidates.find(
      p => p.url !== undefined && port(p.url) === port(backend.url)
    ) ??
    candidates.find(p => p.url === undefined) ??
    candidates[0]
  );
}

function port(url: string | undefined): string | undefined {
  return url !== undefined && URL.canParse(url) ? new URL(url).port : undefined;
}

/**
 * Whether a model only makes embeddings, going by its name: servers list
 * them among the others, but an agent can't run on one.
 */
export function isEmbeddingModel(id: string): boolean {
  return /embed|(^|\/)(bge|gte|e5|all-minilm)-/i.test(id);
}

/**
 * What cached input costs, as a share of a model's input price: Anthropic's
 * published rates (writes that last 5 minutes, as the office asks for).
 * Undefined for other providers, whose rates differ per model: there it is
 * the full price, unless the backend's `pricing` says otherwise.
 */
export function cacheRates(
  type: string,
  model: string
): { read: number; write: number } | undefined {
  if (type !== 'anthropic') return undefined;
  let read = 0.1;
  if (/(fable|mythos)-5-[12]\b/.test(model)) read = 0.025;
  else if (/(opus|sonnet)-5-[56]\b/.test(model)) read = 0.05;
  return { read, write: 1.25 };
}

/**
 * From how much input a request costs more, and how many times as much:
 * Anthropic's published prices for Claude Haiku 5.5. All its prices go up
 * alike. Undefined where there is one price, or it isn't known.
 */
export function longPromptRates(
  type: string,
  model: string
): { overTokens: number; factor: number } | undefined {
  return type === 'anthropic' && /haiku-5-5\b/.test(model)
    ? { overTokens: 100_000, factor: 5 }
    : undefined;
}

/**
 * Whether a model can see images: as the backend's `vision_models` says, else
 * those on Anthropic's and OpenAI's own servers can. Another server doesn't
 * tell, and most local models can't.
 */
export function seesImages(
  backend: {
    type: string;
    url?: string | undefined;
    vision_models?: readonly string[] | undefined;
  },
  model: string
): boolean {
  const { type, url, vision_models: named } = backend;
  if (named !== undefined) return named.includes('*') || named.includes(model);
  if (type !== 'anthropic' && type !== 'openai') return false;
  if (url === undefined || url === '') return true;
  return (
    URL.canParse(url) &&
    new URL(url).origin === new URL(DEFAULT_URLS[type]).origin
  );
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
