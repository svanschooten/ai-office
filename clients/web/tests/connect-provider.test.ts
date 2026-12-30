import type { Backend, Provider } from '@svanschooten/ai-office-contract';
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
const patchCeo = vi.fn();
vi.mock('@/api/client', () => ({
  api: { postProvidersByIdConnect: connect, patchCeo },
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
  local: true,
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

  it('says that it is saved but does not answer, and what to check', async () => {
    const { submit, view } = await dialog();
    await submit();
    expect(view.get('[role=alert]').text().replace(/\s+/g, ' ')).toBe(
      'lmstudio is saved, but it does not answer: fetch failed. Check that the server runs and the address and connect again.'
    );
  });

  describe('a hosted provider', () => {
    const hosted = (change: Partial<Provider> = {}): Provider => ({
      ...local('anthropic', 'anthropic'),
      name: 'Anthropic',
      kind: 'hosted',
      env: 'ANTHROPIC_API_KEY',
      keys_url: 'https://keys.example',
      models: [{ id: 'good' }] as Provider['models'],
      ...change,
    });
    const choices = (view: Awaited<ReturnType<typeof dialog>>['view']) =>
      view.findAll('.segmented button').map(b => `${b.text()}${b.attributes('aria-pressed') === 'true' ? ' *' : ''}`);

    it('takes a key, and leads to where one is made', async () => {
      providers.value = [hosted()];
      const { submit, view } = await dialog();
      expect(view.find('input[type=url]').exists()).toBe(false);
      expect(view.get('a').attributes('href')).toBe('https://keys.example');
      expect(choices(view)).toEqual(['Paste a key *', 'Use a variable of the daemon']);
      await view.get('input[type=password]').setValue(' secret ');
      expect(await submit()).toEqual(['anthropic', { backend_id: 'anthropic', api_key: 'secret' }]);
      expect(view.get<HTMLInputElement>('input[type=password]').element.value).toBe('');
    });

    it('starts from the variable when the daemon has it', async () => {
      providers.value = [hosted({ env_set: true })];
      const { submit, view } = await dialog();
      expect(choices(view)).toEqual(['Paste a key', 'Use a variable of the daemon *']);
      expect((await submit())?.[1]).toEqual({ backend_id: 'anthropic', api_key_env: 'ANTHROPIC_API_KEY' });
    });

    describe('that answers', () => {
      beforeEach(() => {
        providers.value = [hosted({ env_set: true })];
        patchCeo.mockReset().mockResolvedValue({});
        connect.mockResolvedValue({
          backend: backend({ id: 'anthropic' }),
          created: true,
          test: { ok: true, latencyMs: 12 },
          models: [{ id: 'good', name: 'Good one' }, { id: 'other', name: 'other' }],
        });
      });

      it('has the CEO move to one of its models, and stays open when that fails', async () => {
        const { submit, view } = await dialog();
        await submit();
        expect(view.text()).toContain('anthropic is set up and answers in 12 ms, with 2 models.');
        expect(view.findAll('option').map(o => o.text())).toEqual(['Good one (good) — recommended', 'other']);
        await view.get('select').setValue('other');
        patchCeo.mockRejectedValueOnce(new Error('No such model'));
        await submit();
        expect(patchCeo).toHaveBeenCalledWith({ backend: 'anthropic', model: 'other' });
        expect(view.text()).toContain('No such model');
        expect(view.emitted('update:open')).toBeUndefined();
        await submit();
        expect(view.emitted('update:open')).toEqual([[false]]);
      });

      it('leaves the CEO where it is when asked to', async () => {
        const { submit, view } = await dialog();
        await submit();
        await view.get('input[type=checkbox]').setValue(false);
        await submit();
        expect(patchCeo).not.toHaveBeenCalled();
        expect(view.emitted('update:open')).toEqual([[false]]);
      });

      it('starts over when it is opened again', async () => {
        const { submit, view } = await dialog();
        await submit();
        await view.setProps({ open: false });
        await view.setProps({ open: true });
        expect(view.find('[role=radiogroup]').exists()).toBe(true);
      });
    });
  });
});
