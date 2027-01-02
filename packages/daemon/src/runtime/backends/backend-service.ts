import { BackendId, ModelInfo } from '@svanschooten/ai-office-core/types';
import { UnprocessableError } from '@svanschooten/ai-office-core/errors';
import { NO_MODEL } from '@svanschooten/ai-office-core/config/model-choice';
import {
  BackendError,
  NotFoundError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import type { BackendConfig } from '@svanschooten/ai-office-core/config/backends';
import {
  cacheRates,
  isLocalServer,
  longPromptRates,
  DEFAULT_URLS,
  seesImages,
} from '@svanschooten/ai-office-core/config/providers';
import { resolveApiKey } from '@svanschooten/ai-office-core/config/secrets';
import { nonEmpty } from '@svanschooten/ai-office-core/text';
import { fakeModel, FakeProvider } from './fake/model';
import { loadFakeScript, ScriptPlayer } from './fake/script';
import {
  BackendModel,
  fetchWithoutRedirects,
  REDIRECT_CODE,
} from './no-redirects';

/** A Mastra model config and the backend type it came from. */
export interface ResolvedModel {
  modelConfig:
    BackendModel | ReturnType<typeof modelConfigFor | typeof fakeModel>;
  type: string;
  /** Whether the model can be shown images; not when left out. */
  seesImages?: boolean | undefined;
}

/** How long a look at a server may take. */
const ANSWER_MS = 10_000;

const INVALID_KEY = 'Authentication failed: Invalid API key';
const NO_KEY = 'Authentication failed: it wants an API key, and has none';
/** What a server answers without one; 402 where a call can be paid apart. */
const WANTS_KEY = [401, 402, 403];

/** Ends a request at the backend's timeout, or when the caller gives up. */
function requestSignal(
  config: BackendConfig,
  signal: AbortSignal | undefined
): AbortSignal {
  const timeout = AbortSignal.timeout(config.timeout || 30000);
  return signal === undefined ? timeout : AbortSignal.any([timeout, signal]);
}

/** Turns a backend and model id into a Mastra model config. */
export type ModelResolver = (
  backendId: string,
  modelId: string
) => ResolvedModel;

/** Where the service looks up backends: the office's `backends.yaml`, read once. */
export interface BackendLookup {
  get(id: string): BackendConfig | undefined;
  ids(): string[];
}

/** What a backend allows. A missing limit means no limit. */
export interface BackendLimits {
  max_concurrent?: number | undefined;
  rpm?: number | undefined;
  tpm?: number | undefined;
  max_tokens_per_call?: number | undefined;
}

/** Price of a model in US dollars per million tokens. */
export interface Price {
  input_per_mtok: number;
  output_per_mtok: number;
  cache_read_per_mtok?: number | undefined;
  cache_write_per_mtok?: number | undefined;
}

export interface ModelPricing extends Price {
  /** For a request with more input than `over_tokens`, cached ones included. */
  long_prompt?: (Price & { over_tokens: number }) | undefined;
}

export interface BackendTestResult {
  ok: boolean;
  latencyMs: number;
  /** How many models the backend lists, when it answered. */
  modelCount?: number | undefined;
  error?: string | undefined;
}

/**
 * The one place that knows about backends: their config, the Mastra model
 * for a model id, model discovery, limits and pricing. Everything else asks
 * the service.
 */
export class BackendService {
  /** One per script, so its counting outlasts a model set up again. */
  private readonly fakes = new Map<string, FakeProvider>();

  constructor(private readonly backends: BackendLookup) {}

  /** Backend ids, in the order they are configured. */
  listBackends(): BackendId[] {
    return this.backends.ids();
  }

  /** The raw backend config, secrets included. For runtime use only. */
  getBackend(id: BackendId): BackendConfig {
    if (id === '') throw new UnprocessableError(NO_MODEL);
    const config = this.backends.get(id);
    if (!config) {
      throw new NotFoundError('Backend', id);
    }
    return config;
  }

  /**
   * The Mastra model for a model on a backend. Mastra routes by a
   * `provider/model` id: Ollama and OpenAI-compatible servers speak the
   * OpenAI API and are reached through their own URL.
   */
  getModel(backendId: BackendId, modelId: string): ResolvedModel {
    const config = this.getBackend(backendId);
    const modelConfig =
      config.type === 'fake'
        ? fakeModel(this.fake(backendId, config), modelId)
        : new BackendModel(modelConfigFor(config, modelId), serverUrl(config));
    return {
      modelConfig,
      type: config.type,
      seesImages: seesImages(config, modelId),
    };
  }

  private fake(id: BackendId, config: BackendConfig): FakeProvider {
    const { script, record } = config;
    if (script === undefined) {
      throw new BackendError(id, 'A fake backend needs a script');
    }
    const key = JSON.stringify([id, script, record]);
    let provider = this.fakes.get(key);
    if (provider === undefined) {
      provider = new FakeProvider(
        new ScriptPlayer(loadFakeScript(script)),
        record
      );
      this.fakes.set(key, provider);
    }
    return provider;
  }

  /** `getModel` as the function agents are given. */
  resolver(): ModelResolver {
    return (backendId, modelId) => this.getModel(backendId, modelId);
  }

  /** The backend's limits, for the scheduler. */
  limits(id: BackendId): BackendLimits {
    return { ...this.getBackend(id).limits };
  }

  /** What a model costs on a backend, if the config says. */
  pricing(id: BackendId, modelId: string): ModelPricing | undefined {
    const backend = this.getBackend(id);
    const price = backend.pricing?.[modelId];
    if (price === undefined) return undefined;
    const rates = cacheRates(backend.type, modelId);
    const cached = <T extends Price>(p: T): T =>
      rates === undefined
        ? p
        : {
            cache_read_per_mtok: p.input_per_mtok * rates.read,
            cache_write_per_mtok: p.input_per_mtok * rates.write,
            ...p,
          };
    const usual = cached(price);
    if (price.long_prompt !== undefined) {
      return { ...usual, long_prompt: cached(price.long_prompt) };
    }
    const long = longPromptRates(backend.type, modelId);
    if (long === undefined) return usual;
    const times = (n: number | undefined) =>
      n === undefined ? undefined : n * long.factor;
    return {
      ...usual,
      long_prompt: {
        over_tokens: long.overTokens,
        input_per_mtok: usual.input_per_mtok * long.factor,
        output_per_mtok: usual.output_per_mtok * long.factor,
        cache_read_per_mtok: times(usual.cache_read_per_mtok),
        cache_write_per_mtok: times(usual.cache_write_per_mtok),
      },
    };
  }

  /**
   * Whether a server answers at all, whatever it says. Sends no key and runs
   * no model, so it costs nothing.
   */
  async answers(id: BackendId, signal: AbortSignal): Promise<boolean> {
    const config = this.backends.get(id);
    // Nothing to wait for: a call says what is wrong
    if (config === undefined || config.type === 'fake') return true;
    const url = serverUrl(config);
    try {
      const response = await fetchWithoutRedirects(url)(
        config.type === 'ollama' ? `${url}/api/tags` : `${url}/models`,
        { signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]) }
      );
      await response.body?.cancel().catch(() => undefined);
      // Above 501 something in between says that the server is not there
      return response.status < 502;
    } catch (error) {
      return codeOf(error) === REDIRECT_CODE;
    }
  }

  /** Check that a backend answers: it must list its models and take the key. */
  async test(
    id: BackendId,
    /** Gives up on it early, as when the office stops. */
    signal?: AbortSignal
  ): Promise<BackendTestResult> {
    const started = Date.now();
    try {
      const models = await this.listModels(id, signal);
      await this.checkKey(id, signal);
      return {
        ok: true,
        latencyMs: Date.now() - started,
        modelCount: models.length,
      };
    } catch (error) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        error: errorMessage(error),
      };
    }
  }

  /**
   * Fails when a server refuses the key, or wants one and there is none. Some,
   * such as Venice and OpenRouter, list their models for anyone, so a list
   * alone says nothing about the key.
   * A chat request without a model or messages is refused for what is missing
   * when the key is good, so it runs no model and costs nothing.
   */
  async checkKey(id: BackendId, signal?: AbortSignal): Promise<void> {
    const config = this.getBackend(id);
    if (config.type !== 'openai-compatible') return;
    const apiKey = nonEmpty(resolveApiKey(config));
    const url = serverUrl(config);
    // A server of your own seldom wants a key
    if (apiKey === undefined && isLocalServer({ type: config.type, url })) {
      return;
    }
    let status: number;
    try {
      const response = await fetchWithoutRedirects(url)(
        `${url}/chat/completions`,
        {
          method: 'POST',
          headers: {
            ...(apiKey === undefined
              ? {}
              : { Authorization: `Bearer ${apiKey}` }),
            'Content-Type': 'application/json',
          },
          body: '{}',
          signal: requestSignal(config, signal),
        }
      );
      status = response.status;
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      if (codeOf(error) === REDIRECT_CODE) {
        throw new BackendError(id, errorMessage(error));
      }
      // It listed its models, and this tells nothing about the key
      return;
    }
    if (apiKey === undefined) {
      if (WANTS_KEY.includes(status)) throw new BackendError(id, NO_KEY);
    } else if (status === 401) throw new BackendError(id, INVALID_KEY);
  }

  /**
   * List the models a backend offers
   * @param id Backend identifier
   * @param signal Ends the request before its timeout
   */
  async listModels(id: BackendId, signal?: AbortSignal): Promise<ModelInfo[]> {
    const config = this.getBackend(id);

    switch (config.type) {
      case 'ollama':
        return this.listOllamaModels(id, config, signal);
      case 'openai':
      case 'openai-compatible':
        return this.listOpenAICompatibleModels(id, config, signal);
      case 'anthropic':
        return this.listAnthropicModels(id, config, signal);
      case 'fake':
        // Fails like any backend if its script can't be used
        this.fake(id, config);
        return [{ id: 'fake', name: 'Scripted model', provider: 'fake' }];
      default:
        throw new BackendError(
          id,
          `Unsupported backend type: ${String(config.type)}`
        );
    }
  }

  private async listOllamaModels(
    id: BackendId,
    config: BackendConfig,
    signal: AbortSignal | undefined
  ): Promise<ModelInfo[]> {
    const url = serverUrl(config);
    try {
      const response = await fetchWithoutRedirects(url)(`${url}/api/tags`, {
        signal: requestSignal(config, signal),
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

        const size = nonEmpty(m.details?.parameter_size);
        if (size !== undefined) {
          modelInfo.description = `Size: ${size}`;
        }

        return modelInfo;
      });
    } catch (error) {
      throw new BackendError(id, this.formatFetchError(error, url, 'Ollama'));
    }
  }

  private async listOpenAICompatibleModels(
    id: BackendId,
    config: BackendConfig,
    signal: AbortSignal | undefined
  ): Promise<ModelInfo[]> {
    const url = serverUrl(config);
    const apiKey = nonEmpty(resolveApiKey(config));

    if (config.type === 'openai' && apiKey === undefined) {
      throw new BackendError(id, 'API key is required for OpenAI backend');
    }

    try {
      const response = await fetchWithoutRedirects(url)(`${url}/models`, {
        headers:
          apiKey === undefined ? {} : { Authorization: `Bearer ${apiKey}` },
        signal: requestSignal(config, signal),
      });

      if (!response.ok) {
        if (response.status === 401) {
          throw new Error(INVALID_KEY);
        }
        throw new Error(`Failed to fetch models: ${response.statusText}`);
      }

      const data = (await response.json()) as {
        data: Array<{
          id: string;
          model_spec?: { privacy?: unknown } | null;
        }>;
      };

      return data.data.map(m => ({
        id: m.id,
        name: m.id,
        provider: config.type,
        // Venice says it of each: `private`, or `anonymized` when it passes
        // the text on to another provider without your name
        ...(typeof m.model_spec?.privacy === 'string'
          ? { private: m.model_spec.privacy === 'private' }
          : {}),
      }));
    } catch (error) {
      throw new BackendError(
        id,
        this.formatFetchError(error, url, config.type)
      );
    }
  }

  private async listAnthropicModels(
    id: BackendId,
    config: BackendConfig,
    signal: AbortSignal | undefined
  ): Promise<ModelInfo[]> {
    // The same base the model calls use; a proxy can stand in for the API
    const base = serverUrl(config);
    // One page holds them all: there are far fewer than the limit
    const url = `${base}/models?limit=1000`;
    const apiKey = nonEmpty(resolveApiKey(config));

    if (apiKey === undefined) {
      throw new BackendError(id, 'API key is required for Anthropic backend');
    }

    try {
      const response = await fetchWithoutRedirects(base)(url, {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: requestSignal(config, signal),
      });

      if (!response.ok) {
        if (response.status === 401) {
          throw new Error(INVALID_KEY);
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
  private formatFetchError(
    error: unknown,
    url: string,
    provider: string
  ): string {
    if (error instanceof BackendError) {
      return error.message;
    }

    const message = errorMessage(error);

    // Check for common connection errors
    const cause = error instanceof Error ? error.cause : undefined;
    const code = codeOf(cause) ?? codeOf(error);

    if (code === 'ECONNREFUSED') {
      return `Could not connect to ${provider} at ${url}. Please ensure the service is running and accessible.`;
    }

    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
      return `Could not resolve host for ${provider} at ${url}. Please check your internet connection and the URL.`;
    }

    if (
      (error instanceof Error && error.name === 'TimeoutError') ||
      message.includes('timeout') ||
      message.includes('timed out')
    ) {
      return `Request to ${provider} timed out. The service might be overloaded or slow.`;
    }

    if (message === 'fetch failed' && cause === undefined) {
      return `Failed to connect to ${provider} at ${url}.`;
    }

    return message;
  }
}

/** What Node calls a failed connection, such as `ECONNREFUSED`. */
function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? nonEmpty(code) : undefined;
}

/**
 * Where a backend is. Without a slash at the end: with two in a row many
 * servers send a request on to the address with one.
 */
function serverUrl({ type, url }: BackendConfig): string {
  const usual = type === 'fake' ? '' : DEFAULT_URLS[type];
  return (nonEmpty(url) ?? usual).replace(/\/+$/, '');
}

function modelConfigFor(config: BackendConfig, modelId: string) {
  const { url } = config;
  const apiKey = resolveApiKey(config);
  const reached = {
    ...(url === undefined ? {} : { url }),
    ...(apiKey === undefined ? {} : { apiKey }),
  };
  switch (config.type) {
    case 'ollama':
      return {
        id: `openai/${modelId}` as const,
        url: `${serverUrl(config)}/v1`,
        // Ollama ignores the key, but the OpenAI client wants one
        apiKey: 'ollama',
      };
    case 'openai-compatible':
      return {
        id: `openai-compatible/${modelId}` as const,
        ...reached,
      };
    default:
      return {
        id: `${config.type}/${modelId}` as const,
        ...reached,
      };
  }
}
