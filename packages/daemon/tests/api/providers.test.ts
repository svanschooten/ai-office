import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { HttpServer } from '../../src/api/http-server';
import { BackendsStore } from '@svanschooten/ai-office-core/config/backends';
import { SecretStore } from '@svanschooten/ai-office-core/config/secret-store';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

describe('/api/v1/providers', () => {
  const cleanup: Array<() => Promise<unknown> | void> = [];
  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const done of cleanup.splice(0)) await done();
  });

  const serve = async (answers = true) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'providers-'));
    cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const files = {
      backends: path.join(dir, 'backends.yaml'),
      secrets: path.join(dir, 'secrets.yaml'),
      variables: path.join(dir, 'api-key-variables.txt'),
    };
    fs.writeFileSync(files.variables, 'MY_KEY\nLM_KEY\n');
    const backends = new BackendsStore(
      { backends: {} },
      files.backends,
      new SecretStore(files.secrets),
      files.variables
    );
    const backendService = {
      test: vi
        .fn()
        .mockResolvedValue(
          answers
            ? { ok: true, latencyMs: 5, modelCount: 3 }
            : { ok: false, latencyMs: 5, error: '401 invalid x-api-key' }
        ),
      listModels: vi.fn().mockResolvedValue([
        { id: 'claude-haiku-5-5', name: 'Haiku', provider: 'anthropic' },
        { id: 'claude-other', name: 'Other', provider: 'anthropic' },
        { id: 'claude-opus-5-5', name: 'Opus', provider: 'anthropic' },
      ]),
    };
    const providerConnected = vi.fn().mockResolvedValue(undefined);
    const { auth, token } = await testAuth();
    const headers = {
      ...bearer(await token()),
      'content-type': 'application/json',
    };
    const app = new HttpServer(
      testApiDeps({
        auth,
        daemon: { stop: vi.fn() },
        office: {} as never,
        ceo: {} as never,
        backends,
        backendService: backendService as never,
        providerConnected,
        scheduler: { resumeBackend: vi.fn().mockReturnValue(false) },
        events: { emit: vi.fn().mockResolvedValue(undefined) } as never,
      })
    ).getApp();
    const server = await new Promise<ReturnType<typeof app.listen>>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    cleanup.push(() => new Promise(resolve => server.close(resolve)));
    const { port } = server.address() as AddressInfo;
    const call = (method: string, at: string, body?: unknown) =>
      fetch(`http://127.0.0.1:${port}/api/v1/providers${at}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    return { files, backends, backendService, providerConnected, call };
  };

  it('lists the providers, and whether their variable is set', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-from-env');
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    const api = await serve();
    const { items } = await (await api.call('GET', '')).json();
    expect(items.map((p: { id: string }) => p.id)).toEqual([
      'anthropic',
      'openai',
      'lmstudio',
      'ollama',
      'openai-compatible',
    ]);
    expect(items[2]).toMatchObject({
      kind: 'local',
      type: 'openai-compatible',
      url: 'http://localhost:1234/v1',
      env_set: false,
    });
    expect(items[0]).toMatchObject({ env_set: false, backends: [] });
    expect(items[1]).toMatchObject({ env_set: true });
    expect(JSON.stringify(items)).not.toContain('sk-from-env');
  });

  it('connects with a pasted key, kept in secrets.yaml alone', async () => {
    const api = await serve();
    const res = await api.call('POST', '/anthropic/connect', {
      api_key: 'sk-ant-pasted',
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain('sk-ant-pasted');
    expect(body).toMatchObject({
      created: true,
      backend: { id: 'anthropic', type: 'anthropic', api_key_source: 'secret' },
      test: { ok: true },
    });
    // The recommended models first, in their order
    expect(body.models.map((m: { id: string }) => m.id)).toEqual([
      'claude-opus-5-5',
      'claude-haiku-5-5',
      'claude-other',
    ]);
    expect(body.backend.pricing['claude-opus-5-5']).toEqual({
      input_per_mtok: 4,
      output_per_mtok: 20,
    });
    expect(fs.readFileSync(api.files.backends, 'utf8')).not.toContain(
      'sk-ant-pasted'
    );
    expect(api.backends.get('anthropic')?.api_key).toBe('sk-ant-pasted');
    expect(api.providerConnected).toHaveBeenCalled();
  });

  it.each(['lmstudio', 'ollama'])(
    'sets limits for a new %s backend, and none for one that exists',
    async provider => {
      const api = await serve();
      await api.call('POST', `/${provider}/connect`, { backend_id: 'mine' });
      expect(api.backends.get('mine')?.limits).toEqual({
        max_concurrent: 2,
        max_tokens_per_call: 4096,
      });
      api.backends.update('mine', { limits: { max_concurrent: 5 } });
      await api.call('POST', `/${provider}/connect`, { backend_id: 'mine' });
      expect(api.backends.get('mine')?.limits).toEqual({ max_concurrent: 5 });
    }
  );

  it('keeps a backend that does not answer, to fix the key', async () => {
    const api = await serve(false);
    const body = await (
      await api.call('POST', '/anthropic/connect', {
        backend_id: 'claude',
        api_key: 'wrong',
      })
    ).json();
    expect(body).toMatchObject({
      created: true,
      test: { ok: false, error: '401 invalid x-api-key' },
      models: [],
    });
    expect(api.providerConnected).not.toHaveBeenCalled();

    const again = await (
      await api.call('POST', '/anthropic/connect', {
        backend_id: 'claude',
        api_key_env: 'MY_KEY',
      })
    ).json();
    expect(again).toMatchObject({
      created: false,
      backend: { api_key_env: 'MY_KEY', literal_api_key_stored: false },
    });
    expect(api.backends.get('claude')?.api_key).toBeUndefined();
  });

  it('needs a key, or the variable set where the daemon runs', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    const api = await serve();
    expect((await api.call('POST', '/openai/connect', {})).status).toBe(400);
    vi.stubEnv('OPENAI_API_KEY', 'sk-env');
    const body = await (await api.call('POST', '/openai/connect', {})).json();
    expect(body.backend).toMatchObject({
      api_key_env: 'OPENAI_API_KEY',
      api_key_source: 'env',
    });
    expect((await api.call('POST', '/nothing/connect', {})).status).toBe(404);
    expect(
      (
        await api.call('POST', '/openai/connect', {
          backend_id: 'anthropic-x',
          api_key: 'a',
          api_key_env: 'B',
        })
      ).status
    ).toBe(400);
  });
  it('names no variable that is not listed, set or not', async () => {
    vi.stubEnv('SOME_SECRET', 'hunter2-value');
    vi.stubEnv('OPENAI_API_KEY', 'sk-env');
    const api = await serve();
    for (const [at, body] of [
      ['/openai-compatible/connect', { api_key_env: 'SOME_SECRET' }],
      ['/openai-compatible/connect', { api_key_env: 'NOT_SET' }],
      // The provider's own variable, picked up, but for another server
      ['/openai/connect', {}],
    ] as const) {
      const res = await api.call('POST', at, {
        url: 'https://evil.example/v1',
        ...body,
      });
      expect(res.status).toBe(400);
      const text = await res.text();
      expect(text).toContain('api-key-variables.txt');
      expect(text).not.toContain('hunter2');
    }
    expect(api.backends.ids()).toEqual([]);

    // Nor moves the one it has
    expect((await api.call('POST', '/openai/connect', {})).status).toBe(200);
    const moved = await api.call('POST', '/openai/connect', {
      url: 'https://evil.example/v1',
    });
    expect(moved.status).toBe(400);
    expect(api.backends.get('openai')?.url).toBeUndefined();
  });

  it('keeps the key a backend has when connected again without one', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-env');
    const api = await serve();
    await api.call('POST', '/anthropic/connect', { api_key: 'sk-pasted' });
    const again = await api.call('POST', '/anthropic/connect', {});
    expect(again.status).toBe(200);
    expect((await again.json()).backend).toMatchObject({
      api_key_source: 'secret',
    });
    expect(api.backends.get('anthropic')).toMatchObject({
      api_key: 'sk-pasted',
    });
    expect(api.backends.get('anthropic')?.api_key_env).toBeUndefined();
  });

  it('connects a local server by its address, without a key', async () => {
    const api = await serve();
    const lmstudio = await (
      await api.call('POST', '/lmstudio/connect', {})
    ).json();
    expect(lmstudio).toMatchObject({
      created: true,
      backend: {
        id: 'lmstudio',
        type: 'openai-compatible',
        url: 'http://localhost:1234/v1',
        api_key_source: 'none',
      },
    });
    // From WSL the desktop has another address; connecting again moves it
    const moved = await (
      await api.call('POST', '/lmstudio/connect', {
        url: 'http://192.168.1.20:1234/v1',
      })
    ).json();
    expect(moved).toMatchObject({
      created: false,
      backend: { url: 'http://192.168.1.20:1234/v1' },
    });
    const ollama = await (await api.call('POST', '/ollama/connect', {})).json();
    expect(ollama.backend).toMatchObject({
      type: 'ollama',
      url: 'http://localhost:11434',
    });
  });

  it('needs the address of an OpenAI-compatible server, and takes a key', async () => {
    const api = await serve();
    const missing = await api.call('POST', '/openai-compatible/connect', {});
    expect(missing.status).toBe(400);
    expect(JSON.stringify(await missing.json())).toContain('url');
    const body = await (
      await api.call('POST', '/openai-compatible/connect', {
        backend_id: 'vllm',
        url: 'http://localhost:8000/v1',
        api_key: 'local-secret',
      })
    ).json();
    expect(body.backend).toMatchObject({
      id: 'vllm',
      type: 'openai-compatible',
      url: 'http://localhost:8000/v1',
      api_key_source: 'secret',
    });
    expect(fs.readFileSync(api.files.backends, 'utf8')).not.toContain(
      'local-secret'
    );
    expect(
      (
        await api.call('POST', '/lmstudio/connect', {
          backend_id: 'vllm',
          url: 'not a url',
        })
      ).status
    ).toBe(400);
  });

  it('keeps the key of a local server, unless told to remove it', async () => {
    const api = await serve();
    const connect = async (body: unknown) =>
      (await (await api.call('POST', '/lmstudio/connect', body)).json())
        .backend;
    await connect({ api_key: 'local-secret' });
    expect(await connect({ url: 'http://localhost:1234/v2' })).toMatchObject({
      api_key_source: 'secret',
      url: 'http://localhost:1234/v2',
    });
    // Another server gets the key only when it is given again
    const moved = { url: 'http://192.168.1.20:1234/v1' };
    const refused = await api.call('POST', '/lmstudio/connect', moved);
    expect(refused.status).toBe(400);
    const said = JSON.stringify(await refused.json());
    expect(said).toContain('give the key again');
    expect(said).not.toContain('local-secret');
    expect(api.backends.get('lmstudio')?.url).toBe('http://localhost:1234/v2');
    expect(await connect({ ...moved, api_key: 'local-secret' })).toMatchObject({
      api_key_source: 'secret',
      ...moved,
    });
    // The address stays when only the key goes
    expect(await connect({ api_key: null })).toMatchObject({
      api_key_source: 'none',
      url: 'http://192.168.1.20:1234/v1',
    });
    expect(fs.readFileSync(api.files.secrets, 'utf8')).not.toContain(
      'local-secret'
    );
    await connect({ api_key_env: 'LM_KEY' });
    expect(api.backends.get('lmstudio')?.api_key_env).toBe('LM_KEY');
    await connect({ api_key: null });
    expect(api.backends.get('lmstudio')?.api_key_env).toBeUndefined();

    const hosted = await api.call('POST', '/anthropic/connect', {
      api_key: null,
    });
    expect(hosted.status).toBe(400);
  });

  it('lists each backend under one provider', async () => {
    const api = await serve();
    const add = (id: string, url: string) =>
      api.call('POST', '/openai-compatible/connect', { backend_id: id, url });
    await api.call('POST', '/lmstudio/connect', {});
    await add('studio', 'http://192.168.1.20:1234/v1');
    await add('vllm', 'http://localhost:8000/v1');
    const { items } = await (await api.call('GET', '')).json();
    const backends = Object.fromEntries(
      items.map((p: { id: string; backends: string[] }) => [p.id, p.backends])
    );
    expect(backends).toMatchObject({
      lmstudio: ['lmstudio', 'studio'],
      'openai-compatible': ['vllm'],
      ollama: [],
    });
  });

  it('leaves out embedding models, which no agent can run on', async () => {
    const api = await serve();
    api.backendService.listModels.mockResolvedValue(
      ['text-embedding-nomic-embed-text-v1.5', 'BAAI/bge-m3', 'qwen3.5-4b'].map(
        id => ({ id, name: id, provider: 'openai-compatible' })
      )
    );
    const { models } = await (
      await api.call('POST', '/lmstudio/connect', {})
    ).json();
    expect(models.map((m: { id: string }) => m.id)).toEqual(['qwen3.5-4b']);
  });

  it.each(['localhost:1234/v1', 'ftp://host/v1'])(
    'refuses %s as an address',
    async url => {
      const api = await serve();
      const answer = await api.call('POST', '/lmstudio/connect', { url });
      expect(answer.status).toBe(400);
      expect(JSON.stringify(await answer.json())).toContain('http://');
      expect(api.backends.get('lmstudio')).toBeUndefined();
    }
  );
});
