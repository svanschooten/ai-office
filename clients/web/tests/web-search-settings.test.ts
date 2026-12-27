import type { WebSearch } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const state = ref<WebSearch | undefined>();
vi.mock('@/api/settings', () => ({ useWebSearch: () => ({ data: state, error: ref(null) }) }));

const connect = vi.fn();
const disconnect = vi.fn();
let admin = true;
vi.mock('@/api/client', () => ({
  api: { postWebSearchConnect: connect, deleteWebSearch: disconnect },
  may: () => admin,
  describeError: (error: unknown) => String(error),
}));

const { default: WebSearchSettings } = await import('@/components/settings/WebSearchSettings.vue');

type Service = WebSearch['services'][number];
const searchState = (change: Partial<WebSearch> = {}, services: Partial<Record<Service['id'], Partial<Service>>> = {}): WebSearch => ({
  service: null,
  key_source: 'none',
  services: (['tavily', 'brave'] as const).map(id => ({
    id,
    name: id === 'tavily' ? 'Tavily' : 'Brave Search',
    env: `${id.toUpperCase()}_API_KEY`,
    env_set: false,
    key_stored: false,
    keys_url: `https://${id}.example`,
    ...services[id],
  })),
  ...change,
});

function open() {
  const view = mount(WebSearchSettings, {
    global: { plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]] },
  });
  const button = (text: string) => view.findAll('button').find(b => b.text() === text);
  const submit = async () => {
    await view.get('form').trigger('submit');
    await flushPromises();
    return connect.mock.lastCall?.[0];
  };
  return { view, button, submit };
}

describe('WebSearchSettings', () => {
  beforeEach(() => {
    admin = true;
    state.value = searchState();
    connect.mockReset().mockResolvedValue({ web_search: searchState(), test: { ok: true, results: 10 } });
    disconnect.mockReset().mockResolvedValue(searchState());
  });

  it('connects a service with a pasted key, and forgets the key', async () => {
    const { view, submit, button } = open();
    expect(view.text()).toContain('not set up');
    expect(button('Turn off and remove keys')).toBeUndefined();
    await view.get('input[value=brave]').setValue();
    expect(view.get('a').attributes('href')).toBe('https://brave.example');
    await view.get('input[type=password]').setValue(' the-key ');
    expect(await submit()).toEqual({ service: 'brave', api_key: 'the-key' });
    expect(view.get('[role=status]').text()).toContain('10 results');
    expect(view.html()).not.toContain('the-key');
    await view.get('input[value=tavily]').setValue();
    expect((view.get('input[type=password]').element as HTMLInputElement).value).toBe('');
  });

  it('says why a search failed, though it is saved', async () => {
    connect.mockResolvedValue({ web_search: searchState(), test: { ok: false, error: 'Tavily refuses its API key (status 401)' } });
    const { view, submit } = open();
    await view.get('input[type=password]').setValue('wrong');
    await submit();
    expect(view.get('[role=alert]').text()).toContain('Saved, but a test search failed. Tavily refuses its API key');
  });

  it('tests the service in use with the key it has, and turns it off', async () => {
    state.value = searchState({ service: 'brave', key_source: 'secret' }, { brave: { key_stored: true } });
    const { view, submit, button } = open();
    expect(view.text()).toContain('Brave Search, key in secrets.yaml');
    expect(button('Test')).toBeDefined();
    expect(await submit()).toEqual({ service: 'brave' });
    await button('Turn off and remove keys')!.trigger('click');
    await flushPromises();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('proposes a variable the daemon has', async () => {
    state.value = searchState({}, { tavily: { env_set: true } });
    const { submit } = open();
    expect(await submit()).toEqual({ service: 'tavily', api_key_env: 'TAVILY_API_KEY' });
  });

  it('follows a change from elsewhere, but not over a key being typed', async () => {
    const { view } = open();
    await view.get('input[type=password]').setValue('typing');
    state.value = searchState({}, { tavily: { key_stored: true } });
    await flushPromises();
    expect((view.get('input[type=password]').element as HTMLInputElement).value).toBe('typing');
    state.value = searchState({ service: 'brave', key_source: 'env', key_env: 'MY_KEY' });
    await flushPromises();
    expect(view.text()).toContain('key from $MY_KEY');
  });

  it('offers nothing to change without the admin scope', () => {
    admin = false;
    expect(open().view.find('form').exists()).toBe(false);
  });
});
