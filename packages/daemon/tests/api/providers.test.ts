import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { HttpServer } from '../../src/api/http-server';
import { BackendsStore } from '@ai-office/core/config/backends';
import { SecretStore } from '@ai-office/core/config/secret-store';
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
    };
    const backends = new BackendsStore(
      { backends: {} },
      files.backends,
      new SecretStore(files.secrets)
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

  it('lists Anthropic and OpenAI, and whether their variable is set', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-from-env');
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    const api = await serve();
    const { items } = await (await api.call('GET', '')).json();
    expect(items.map((p: { id: string }) => p.id)).toEqual([
      'anthropic',
      'openai',
    ]);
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
});
