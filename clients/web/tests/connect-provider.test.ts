import type { Backend, Provider } from '@ai-office/contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const providers = ref<Provider[] | undefined>();
const backends = ref<Backend[] | undefined>();
const query = <T>(data: T) => ({ data, error: ref(null) });
vi.mock('@/api/settings', () => ({
  useProviders: () => query(providers),
  useBackends: () => query(backends),
}));

const connect = vi.fn();
vi.mock('@/api/client', () => ({
  api: { postProvidersByIdConnect: connect },
  describeError: (error: unknown) => String(error),
}));

const { default: ConnectProvider } = await import(
  '@/components/settings/ConnectProvider.vue'
);

const local = (id: string, type: Provider['type'], url?: string): Provider => ({
  id,
  name: id,
  description: '',
  type,
  kind: 'local',
  env_set: false,
  url,
  models: [],
  backends: [],
});
const backend = (change: Partial<Backend>): Backend => ({
  id: 'lmstudio',
  type: 'openai-compatible',
  url: 'http://192.168.1.20:1234/v1',
  timeout: 30000,
  has_api_key: false,
  api_key_source: 'none',
  literal_api_key_stored: false,
  ...change,
});

async function dialog() {
  const view = mount(ConnectProvider, {
    props: { open: false },
    global: {
      plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]],
      stubs: { SettingsDialog: { template: '<div><slot /></div>' } },
    },
  });
  await view.setProps({ open: true });
  await flushPromises();
  const address = () =>
    (view.get('input[type=url]').element as HTMLInputElement).value;
  const submit = async () => {
    await view.get('form').trigger('submit');
    await flushPromises();
    return connect.mock.lastCall;
  };
  return { view, address, submit };
}

describe('ConnectProvider', () => {
  beforeEach(() => {
    connect.mockReset().mockResolvedValue({
      backend: backend({}),
      created: false,
      test: { ok: false, latencyMs: 1, error: 'fetch failed' },
      models: [],
    });
    providers.value = [
      local('lmstudio', 'openai-compatible', 'http://localhost:1234/v1'),
      local('ollama', 'ollama', 'http://localhost:11434'),
    ];
    backends.value = [];
  });

  it('starts from the default address for a new server', async () => {
    const { address, submit, view } = await dialog();
    expect(address()).toBe('http://localhost:1234/v1');
    await view.get('input[value=ollama]').setValue();
    expect(address()).toBe('http://localhost:11434');
    expect(await submit()).toEqual([
      'ollama',
      { backend_id: 'ollama', url: 'http://localhost:11434', api_key: null },
    ]);
  });

  it('keeps the address and key of a server already set up', async () => {
    backends.value = [backend({ has_api_key: true, api_key_source: 'secret' })];
    const { submit } = await dialog();
    expect(await submit()).toEqual([
      'lmstudio',
      { backend_id: 'lmstudio', url: 'http://192.168.1.20:1234/v1' },
    ]);
  });

  it('asks for the key again when the address is another server', async () => {
    backends.value = [backend({ has_api_key: true, api_key_source: 'secret' })];
    const { submit, view } = await dialog();
    const keep = () => view.findAll('button').some(b => b.text() === 'Keep its key');
    const address = view.get('input[type=url]');
    expect(keep()).toBe(true);
    await address.setValue('http://192.168.1.20:1234/api/v1');
    expect(keep()).toBe(true);

    await address.setValue('http://192.168.1.30:1234/v1');
    expect(keep()).toBe(false);
    expect(view.text()).toContain('The stored key is only for http://192.168.1.20:1234/v1');
    await view.get('input[type=password]').setValue('again');
    expect((await submit())?.[1]).toMatchObject({
      url: 'http://192.168.1.30:1234/v1',
      api_key: 'again',
    });

    // Back at its own address, it keeps the key again
    await address.setValue('http://192.168.1.20:1234/v1');
    expect(keep()).toBe(true);
  });

  it('keeps a key from a variable at another address', async () => {
    backends.value = [
      backend({ has_api_key: true, api_key_source: 'env', api_key_env: 'LM_KEY' }),
    ];
    const { submit, view } = await dialog();
    await view.get('input[type=url]').setValue('http://192.168.1.30:1234/v1');
    expect((await submit())?.[1]).toEqual({
      backend_id: 'lmstudio',
      url: 'http://192.168.1.30:1234/v1',
    });
  });

  it('removes the key when asked to', async () => {
    backends.value = [backend({ has_api_key: true, api_key_source: 'secret' })];
    const { submit, view } = await dialog();
    await view
      .findAll('button')
      .find(b => b.text() === 'No key')!
      .trigger('click');
    expect((await submit())?.[1]).toMatchObject({ api_key: null });
  });

  it('follows backends that load later, but not over what was typed', async () => {
    backends.value = undefined;
    const { address, view } = await dialog();
    backends.value = [backend({})];
    await flushPromises();
    expect(address()).toBe('http://192.168.1.20:1234/v1');
    await view.get('input[type=url]').setValue('http://10.0.0.5:1234/v1');
    backends.value = [backend({ url: 'http://10.0.0.9:1234/v1' })];
    await flushPromises();
    expect(address()).toBe('http://10.0.0.5:1234/v1');
  });
});
