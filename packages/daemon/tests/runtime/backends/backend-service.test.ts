import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as http from 'http';
import type { AddressInfo } from 'net';
import { BackendService } from '../../../src/runtime/backends/backend-service';
import {
  BackendError,
  NotFoundError,
} from '@svanschooten/ai-office-core/errors';

describe('BackendService', () => {
  let service: BackendService;
  let registry: { register(id: string, config: any): void };

  beforeEach(() => {
    const configured = new Map<string, any>();
    service = new BackendService({
      get: id => configured.get(id),
      ids: () => Array.from(configured.keys()),
    });
    registry = { register: (id, config) => void configured.set(id, config) };
    vi.stubGlobal('fetch', vi.fn());
  });

  it('should register and retrieve backends', () => {
    const config = { type: 'ollama' as const, url: 'http://localhost:11434' };
    registry.register('test-ollama', config);

    expect(service.getBackend('test-ollama')).toEqual(config);
    expect(service.listBackends()).toContain('test-ollama');
  });

  it('should throw NotFoundError for unregistered backends', () => {
    expect(() => service.getBackend('non-existent')).toThrow(NotFoundError);
  });

  it.each([
    ['a list of models', () => new Response('{}'), true],
    ['a refused key', () => new Response('', { status: 401 }), true],
    ['trouble of its own', () => new Response('', { status: 500 }), true],
    [
      'a gateway without a server',
      () => new Response('', { status: 502 }),
      false,
    ],
    [
      'no connection',
      () => Promise.reject(new TypeError('fetch failed')),
      false,
    ],
  ])('knows from %s whether a server answers', async (_, reply, answers) => {
    registry.register('b', {
      type: 'openai-compatible',
      url: 'http://pc:1234/v1',
      api_key: 'sk-secret',
    });
    vi.mocked(fetch).mockImplementation(async () => reply());
    const { signal } = new AbortController();
    expect(await service.answers('b', signal)).toBe(answers);
    const [url, init] = vi.mocked(fetch).mock.calls[0]!;
    expect(url).toBe('http://pc:1234/v1/models');
    expect(JSON.stringify(init)).not.toContain('sk-secret');
    expect(await service.answers('removed', signal)).toBe(true);
  });

  describe('discoverModels', () => {
    it('should discover Ollama models', async () => {
      registry.register('ollama', {
        type: 'ollama',
        url: 'http://localhost:11434',
      });

      const mockResponse = {
        ok: true,
        json: async () => ({
          models: [
            { name: 'llama3:latest', details: { parameter_size: '8B' } },
            { name: 'mistral:latest', details: { parameter_size: '7B' } },
          ],
        }),
      };

      vi.mocked(fetch).mockResolvedValue(mockResponse as any);

      const models = await service.listModels('ollama');

      expect(models).toHaveLength(2);
      expect(models[0].id).toBe('llama3:latest');
      expect(models[0].provider).toBe('ollama');
      expect(models[0].description).toBe('Size: 8B');
      expect(fetch).toHaveBeenCalledWith(
        'http://localhost:11434/api/tags',
        expect.anything()
      );
    });

    it('should discover OpenAI models', async () => {
      registry.register('openai', { type: 'openai', api_key: 'test-key' });

      const mockResponse = {
        ok: true,
        json: async () => ({
          data: [{ id: 'gpt-4' }, { id: 'gpt-3.5-turbo' }],
        }),
      };

      vi.mocked(fetch).mockResolvedValue(mockResponse as any);

      const models = await service.listModels('openai');

      expect(models).toHaveLength(2);
      expect(models[0].id).toBe('gpt-4');
      expect(models[0].provider).toBe('openai');
      expect(fetch).toHaveBeenCalledWith(
        'https://api.openai.com/v1/models',
        expect.objectContaining({
          headers: { Authorization: 'Bearer test-key' },
        })
      );
    });

    it('should discover Anthropic models', async () => {
      registry.register('anthropic', {
        type: 'anthropic',
        api_key: 'test-key',
      });

      const mockResponse = {
        ok: true,
        json: async () => ({
          data: [
            { id: 'claude-3-5-sonnet', display_name: 'Claude 3.5 Sonnet' },
          ],
        }),
      };

      vi.mocked(fetch).mockResolvedValue(mockResponse as any);

      const models = await service.listModels('anthropic');

      expect(models).toHaveLength(1);
      expect(models[0].id).toBe('claude-3-5-sonnet');
      expect(models[0].provider).toBe('anthropic');
      expect(fetch).toHaveBeenCalledWith(
        'https://api.anthropic.com/v1/models?limit=1000',
        expect.objectContaining({
          headers: expect.objectContaining({ 'x-api-key': 'test-key' }),
        })
      );
    });

    it('should throw BackendError when fetch fails', async () => {
      registry.register('ollama', { type: 'ollama' });

      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        statusText: 'Internal Server Error',
      } as any);

      const promise = service.listModels('ollama');
      await expect(promise).rejects.toThrow(BackendError);
      await expect(promise).rejects.toThrow(/Internal Server Error/);
    });

    it('should provide helpful message for connection refusal', async () => {
      registry.register('ollama', {
        type: 'ollama',
        url: 'http://localhost:11434',
      });

      const error = new Error('fetch failed');
      (error as any).cause = { code: 'ECONNREFUSED' };
      vi.mocked(fetch).mockRejectedValue(error);

      const promise = service.listModels('ollama');
      await expect(promise).rejects.toThrow(BackendError);
      await expect(promise).rejects.toThrow(
        /Please ensure the service is running/
      );
    });

    it('should throw BackendError for OpenAI without API key', async () => {
      registry.register('openai', { type: 'openai' });
      await expect(service.listModels('openai')).rejects.toThrow(
        /API key is required/
      );
    });

    it('should throw BackendError for Anthropic without API key', async () => {
      registry.register('anthropic', { type: 'anthropic' });
      await expect(service.listModels('anthropic')).rejects.toThrow(
        /API key is required/
      );
    });

    it('should handle timeout errors', async () => {
      registry.register('ollama', { type: 'ollama' });
      const error = new Error('The operation was aborted due to timeout');
      error.name = 'TimeoutError';
      vi.mocked(fetch).mockRejectedValue(error);

      await expect(service.listModels('ollama')).rejects.toThrow(/timed out/);
    });

    it('should handle authentication failure for OpenAI (401)', async () => {
      registry.register('openai', { type: 'openai', api_key: 'invalid' });
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
      } as any);

      await expect(service.listModels('openai')).rejects.toThrow(
        /Authentication failed/
      );
    });

    it('should handle unsupported backend types', async () => {
      // Use any to force invalid type
      registry.register('invalid' as any, { type: 'unsupported' as any });
      await expect(service.listModels('invalid' as any)).rejects.toThrow(
        /Unsupported backend type/
      );
    });
  });
});

describe('BackendService models, limits and pricing', () => {
  const configured: Record<string, any> = {
    local: { type: 'ollama', url: 'http://gpu:11434', timeout: 30000 },
    ollamaDefault: { type: 'ollama', timeout: 30000 },
    gpt: {
      type: 'openai',
      api_key: 'sk-test',
      timeout: 30000,
      limits: { max_concurrent: 2, rpm: 60, tpm: 90000 },
      pricing: { 'gpt-4o': { input_per_mtok: 2.5, output_per_mtok: 10 } },
    },
    claude: {
      type: 'anthropic',
      api_key: 'sk-ant',
      timeout: 30000,
      pricing: {
        'claude-haiku-5-5': { input_per_mtok: 0.1, output_per_mtok: 0.5 },
        'claude-opus-5-5': { input_per_mtok: 4, output_per_mtok: 20 },
        'claude-fable-5-2': { input_per_mtok: 8, output_per_mtok: 40 },
        'claude-fable-5': {
          input_per_mtok: 10,
          output_per_mtok: 50,
          cache_read_per_mtok: 3,
        },
      },
    },
    vllm: {
      type: 'openai-compatible',
      url: 'http://vllm:8000/v1',
      api_key: 'k',
      timeout: 30000,
    },
  };
  const service = new BackendService({
    get: id => configured[id],
    ids: () => Object.keys(configured),
  });

  it('builds a provider/model config for every backend type', () => {
    expect(service.getModel('local', 'llama3:8b')).toMatchObject({
      type: 'ollama',
      seesImages: false,
      modelConfig: {
        config: {
          routerId: 'openai/llama3:8b',
          url: 'http://gpu:11434/v1',
          apiKey: 'ollama',
        },
      },
    });
    expect(service.getModel('ollamaDefault', 'm').modelConfig.url).toBe(
      'http://localhost:11434/v1'
    );
    expect(service.getModel('gpt', 'gpt-4o').modelConfig).toMatchObject({
      config: { routerId: 'openai/gpt-4o', apiKey: 'sk-test' },
    });
    expect(
      service.getModel('claude', 'claude-sonnet-4-5').modelConfig
    ).toMatchObject({
      config: { routerId: 'anthropic/claude-sonnet-4-5', apiKey: 'sk-ant' },
    });
    expect(service.getModel('vllm', 'meta/llama').modelConfig).toMatchObject({
      config: { routerId: 'openai-compatible/meta/llama' },
      url: 'http://vllm:8000/v1',
    });
  });

  it.each([
    ['local', 'llama3', 'openai', 'llama3'],
    ['gpt', 'gpt-4o', 'openai', 'gpt-4o'],
    ['claude', 'claude-sonnet-4-5', 'anthropic', 'claude-sonnet-4-5'],
    ['vllm', 'qwen2.5:7b', 'openai-compatible', 'qwen2.5:7b'],
  ])(
    'builds a config the installed Mastra resolves (%s)',
    async (backend, model, provider, modelId) => {
      const { ModelRouterLanguageModel } = await import('@mastra/core/llm');
      const { modelConfig: resolved } = service.getModel(backend, model);
      if (!(resolved instanceof ModelRouterLanguageModel)) {
        throw new Error('Not a model of Mastra');
      }
      expect(resolved.provider).toBe(provider);
      expect(resolved.modelId).toBe(modelId);
    }
  );

  it('reports limits and pricing from the config', () => {
    expect(service.limits('gpt')).toEqual({
      max_concurrent: 2,
      rpm: 60,
      tpm: 90000,
    });
    expect(service.limits('local')).toEqual({});
    expect(service.pricing('gpt', 'gpt-4o')).toEqual({
      input_per_mtok: 2.5,
      output_per_mtok: 10,
    });
    expect(service.pricing('gpt', 'other')).toBeUndefined();
  });

  it("prices cached input at Anthropic's rates, unless the config does", () => {
    const cache = (model: string) => {
      const price = service.pricing('claude', model)!;
      return [price.cache_read_per_mtok, price.cache_write_per_mtok];
    };
    // As on Anthropic's price list
    const close = (n: number) => expect.closeTo(n, 6);
    expect(cache('claude-haiku-5-5')).toEqual([close(0.01), close(0.125)]);
    expect(cache('claude-opus-5-5')).toEqual([close(0.2), close(5)]);
    expect(cache('claude-fable-5-2')).toEqual([close(0.2), close(10)]);
    expect(cache('claude-fable-5')).toEqual([3, close(12.5)]);
  });

  it('knows what long requests to Claude Haiku 5.5 cost', () => {
    const close = (n: number) => expect.closeTo(n, 6);
    expect(service.pricing('claude', 'claude-haiku-5-5')!.long_prompt).toEqual({
      over_tokens: 100_000,
      input_per_mtok: close(0.5),
      output_per_mtok: close(2.5),
      cache_read_per_mtok: close(0.05),
      cache_write_per_mtok: close(0.625),
    });
    expect(
      service.pricing('claude', 'claude-opus-5-5')!.long_prompt
    ).toBeUndefined();

    // The config's own goes before it
    const own = { over_tokens: 10, input_per_mtok: 1, output_per_mtok: 2 };
    configured['claude'].pricing['claude-haiku-5-5-own'] = {
      input_per_mtok: 0.1,
      output_per_mtok: 0.5,
      long_prompt: own,
    };
    expect(
      service.pricing('claude', 'claude-haiku-5-5-own')!.long_prompt
    ).toEqual({
      ...own,
      cache_read_per_mtok: close(0.1),
      cache_write_per_mtok: close(1.25),
    });
  });

  it('throws for an unknown backend', () => {
    expect(() => service.getModel('nope', 'm')).toThrow(NotFoundError);
    expect(() => service.limits('nope')).toThrow(NotFoundError);
  });

  it('tests a backend by listing its models', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ models: [{ name: 'a' }, { name: 'b' }] }),
      })
    );
    expect(await service.test('local')).toMatchObject({
      ok: true,
      modelCount: 2,
    });

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
    const failed = await service.test('local');
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain('down');
  });

  describe('with a server that lists its models for anyone', () => {
    const requests: string[] = [];
    let answer = 401;
    const testKey = async (api_key?: string, type = 'openai-compatible') => {
      const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', chunk => (body += chunk));
        req.on('end', () => {
          requests.push(`${req.method} ${req.url} ${body}`.trim());
          const listing = req.url === '/v1/models';
          const good = req.headers.authorization === 'Bearer good';
          res.statusCode = listing ? 200 : good ? 400 : answer;
          res.end(JSON.stringify(listing ? { data: [{ id: 'a' }] } : {}));
        });
      });
      await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
      const { port } = server.address() as AddressInfo;
      const url = `http://127.0.0.1:${port}/v1`;
      const config: any = { type, url, api_key };
      try {
        return await new BackendService({
          get: () => config,
          ids: () => ['open'],
        }).test('open');
      } finally {
        server.closeAllConnections();
        server.close();
      }
    };
    beforeEach(() => {
      vi.unstubAllGlobals();
      requests.length = 0;
      answer = 401;
    });

    it('sees that the key is refused, without running a model', async () => {
      const refused = await testKey('old');
      expect(refused.ok).toBe(false);
      expect(refused.error).toContain('Invalid API key');
      expect(requests).toEqual([
        'GET /v1/models',
        'POST /v1/chat/completions {}',
      ]);
      expect(await testKey('good')).toMatchObject({ ok: true, modelCount: 1 });
    });

    it('takes no other answer for a refused key', async () => {
      for (answer of [400, 403, 404, 429, 500]) {
        expect((await testKey('old')).ok).toBe(true);
      }
    });

    it('asks nothing without a key', async () => {
      expect((await testKey()).ok).toBe(true);
      expect(requests).toEqual(['GET /v1/models']);
    });

    it('sees that a provider wants a key and has none', async () => {
      const config: any = {
        type: 'openai-compatible',
        url: 'https://models.example.org/v1',
      };
      const sent: RequestInit[] = [];
      vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
        if (url.endsWith('/models')) {
          return Promise.resolve(Response.json({ data: [{ id: 'a' }] }));
        }
        sent.push(init);
        return Promise.resolve(Response.json({}, { status: answer }));
      });
      const test = () =>
        new BackendService({ get: () => config, ids: () => ['open'] }).test(
          'open'
        );

      // Venice says 402, as it also sells calls one by one
      for (answer of [401, 402, 403]) {
        expect(await test()).toMatchObject({
          ok: false,
          error: expect.stringContaining('it wants an API key, and has none'),
        });
      }
      expect(sent[0]!.headers).not.toHaveProperty('Authorization');
      // One that needs none says what is missing in the request
      answer = 400;
      expect((await test()).ok).toBe(true);
    });
  });
});

describe('BackendService models reach the configured server', () => {
  let server: http.Server;
  let seen: { url: string; auth: string | undefined }[];
  let base: string;

  beforeEach(async () => {
    // Earlier tests stub fetch; Mastra must use the real one here
    vi.unstubAllGlobals();
    seen = [];
    server = http.createServer((req, res) => {
      seen.push({ url: req.url ?? '', auth: req.headers.authorization });
      req.resume();
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'fake backend' } }));
    });
    await new Promise<void>(resolve =>
      server.listen(0, '127.0.0.1', () => resolve())
    );
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  it.each([
    ['ollama', { type: 'ollama', url: '' }, '/v1/', 'Bearer ollama'],
    [
      'openai-compatible',
      { type: 'openai-compatible', url: '/v1', api_key: 'k-test' },
      '/v1/',
      'Bearer k-test',
    ],
  ])(
    'sends %s requests to its own URL with its key',
    async (_name, partial, pathPrefix, auth) => {
      const config = {
        ...partial,
        url: `${base}${partial.url}`,
        timeout: 30000,
      };
      const service = new BackendService({
        get: () => config as any,
        ids: () => ['b'],
      });
      const { ModelRouterLanguageModel } = await import('@mastra/core/llm');
      const { modelConfig: model } = service.getModel('b', 'some-model');
      if (!(model instanceof ModelRouterLanguageModel)) {
        throw new Error('Not a model of Mastra');
      }
      await expect(
        model.doGenerate({
          prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
        } as any)
      ).rejects.toThrow();
      expect(seen.length).toBeGreaterThan(0);
      expect(seen[0]?.url.startsWith(pathPrefix)).toBe(true);
      expect(seen[0]?.auth).toBe(auth);
    }
  );
});
