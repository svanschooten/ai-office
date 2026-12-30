import type { ConnectionService, McpConnection, McpTool } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const list = ref<McpConnection[] | undefined>([]);
const services = ref<ConnectionService[]>([]);
vi.mock('@/api/queries', () => ({
  useConnections: () => ({ data: list, error: ref(null) }),
  useConnectionServices: () => ({ data: services, error: ref(null) }),
}));

const api = {
  postConnections: vi.fn(),
  patchConnectionsById: vi.fn(),
  deleteConnectionsById: vi.fn(),
  postConnectionsByIdCheck: vi.fn(),
  putConnectionsByIdTools: vi.fn(),
};
let admin = true;
vi.mock('@/api/client', () => ({ api, may: () => admin, describeError: (error: unknown) => String(error) }));

const { default: ConnectionsSettings } = await import('@/components/connections/ConnectionsSettings.vue');
const { visible, visibleLine } = await import('@/lib/connections');

const tool = (name: string, change: Partial<McpTool> = {}): McpTool => ({
  name,
  description: `Does ${name}`,
  inputSchema: { type: 'object', properties: {} },
  claim: 'reads',
  version: `${name}-1`,
  state: 'new',
  ask: false,
  ...change,
});
const connection = (tools: McpTool[], change: Partial<McpConnection> = {}): McpConnection => ({
  id: 'github',
  url: 'https://github.example/mcp',
  local: false,
  keySource: 'secret',
  checkedAt: '2026-12-30T10:00:00Z',
  createdAt: '2026-12-30T10:00:00Z',
  tools,
  projects: [],
  ...change,
});

const page = () => new DOMWrapper(document.body);
const button = (text: string) => page().findAll('button').find(b => b.text() === text);
const click = async (text: string) => {
  await button(text)!.trigger('click');
  await flushPromises();
};
const open = () =>
  mount(ConnectionsSettings, {
    attachTo: document.body,
    global: { plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]] },
  });
const submit = async () => {
  await page().get('form').trigger('submit');
  await flushPromises();
};
const box = (name: string) => page().get(`[data-tool="${name}"] input[type=checkbox]`);

let view: ReturnType<typeof open> | undefined;

describe('ConnectionsSettings', () => {
  beforeEach(() => {
    admin = true;
    list.value = [];
    services.value = [
      {
        id: 'github',
        name: 'GitHub',
        url: 'https://github.example/mcp',
        env: 'GITHUB_PERSONAL_ACCESS_TOKEN',
        env_set: false,
        can_send: true,
        keys_url: 'https://github.example/keys',
        key_advice: 'Make a fine-grained token.',
      },
    ];
    for (const call of Object.values(api)) call.mockReset().mockResolvedValue({});
  });
  afterEach(() => {
    view?.unmount();
    document.body.innerHTML = '';
  });

  it('adds a service, and forgets the key', async () => {
    view = open();
    expect(page().text()).toContain('No connections yet.');
    await click('Add a connection');
    expect(page().text()).toContain('Make a fine-grained token.');
    expect(page().get('a').attributes()).toMatchObject({ href: 'https://github.example/keys', rel: 'noopener noreferrer' });
    await page().get('input[name=key]').setValue(' the-key ');
    await submit();
    expect(api.postConnections).toHaveBeenCalledWith({ id: 'github', service: 'github', api_key: 'the-key' });
    expect(page().find('form').exists()).toBe(false);
    expect(document.body.innerHTML).not.toContain('the-key');
  });

  it('adds another address, also one without a key', async () => {
    view = open();
    await click('Add a connection');
    await page().get('select').setValue('address');
    await page().get('input[name=name]').setValue('notes');
    await page().get('input[name=url]').setValue('http://localhost:3000/mcp');
    await page().get('input[name=local]').setValue(true);
    await submit();
    expect(api.postConnections).toHaveBeenCalledWith({ id: 'notes', url: 'http://localhost:3000/mcp', local: true });
  });

  it('clears the key when adding fails', async () => {
    api.postConnections.mockRejectedValue('GitHub refuses the key');
    view = open();
    await click('Add a connection');
    await page().get('input[name=key]').setValue('wrong-key');
    await submit();
    expect(page().text()).toContain('GitHub refuses the key');
    expect((page().get('input[name=key]').element as HTMLInputElement).value).toBe('');
  });

  it('says when the name is taken', async () => {
    list.value = [connection([])];
    view = open();
    await click('Add a connection');
    expect(page().text()).toContain('You already have a connection called "github"');
    await submit();
    expect(api.postConnections).not.toHaveBeenCalled();
  });

  it('gives a connection another key', async () => {
    list.value = [connection([])];
    view = open();
    await click('New key');
    expect(page().find('select').exists()).toBe(false);
    await page().get('input[name=key]').setValue('next-key');
    await submit();
    expect(api.patchConnectionsById).toHaveBeenCalledWith('github', { api_key: 'next-key' });
    expect(document.body.innerHTML).not.toContain('next-key');
  });

  it('turns on the ticked tools with the version shown, and off at once', async () => {
    list.value = [connection([tool('read'), tool('list'), tool('open', { state: 'on' }), tool('old', { state: 'gone' })])];
    view = open();
    await click('Tools');
    expect(page().find('[data-tool="old"] input').exists()).toBe(false);
    await box('read').setValue(true);
    expect(page().find('.warning').exists()).toBe(false);
    await click('Turn on 1 tool');
    expect(api.putConnectionsByIdTools).toHaveBeenCalledWith('github', { tools: [{ name: 'read', on: true, version: 'read-1' }] });
    await click('Turn off');
    expect(api.putConnectionsByIdTools).toHaveBeenLastCalledWith('github', { tools: [{ name: 'open', on: false }] });
  });

  it('warns about a tool that does not say it only reads, and ticks those that do', async () => {
    list.value = [connection([tool('read'), tool('write', { claim: 'changes' })])];
    view = open();
    await click('Tools');
    await click('Tick all that say they only read');
    expect(button('Turn on 1 tool')).toBeDefined();
    expect(page().find('.warning').exists()).toBe(false);
    await box('write').setValue(true);
    expect(page().get('.warning').text()).toContain('write: the service doesn\'t say that it only reads');
    expect(button('Turn on 2 tools')).toBeDefined();
  });

  it('drops a tick when the tool changes, also if it changes back', async () => {
    list.value = [connection([tool('read')])];
    view = open();
    await click('Tools');
    await box('read').setValue(true);
    list.value = [connection([tool('read', { version: 'read-2', description: 'Other' })])];
    await flushPromises();
    expect((box('read').element as HTMLInputElement).checked).toBe(false);
    expect(page().text()).toContain('its tick is gone');
    list.value = [connection([tool('read')])];
    await flushPromises();
    expect(button('Turn on 0 tools')!.attributes('disabled')).toBeDefined();
  });

  it('shows what a service says as plain text, hidden characters and all', async () => {
    list.value = [
      connection([
        tool('read', {
          state: 'changed',
          description: '<img src=x onerror=alert(1)> **bold**\u202Eevil',
          inputSchema: { type: 'object', description: 'a\u200Bb' },
          agreed: { name: 'read', description: 'What it was', inputSchema: {}, claim: 'reads' },
        }),
      ]),
    ];
    view = open();
    await click('Tools');
    expect(page().find('img').exists()).toBe(false);
    expect(page().get('.description').text()).toBe('<img src=x onerror=alert(1)> **bold**⟨U+202E⟩evil');
    expect(page().get('pre').text()).toContain('a⟨U+200B⟩b');
    expect(page().text()).toContain('What you agreed to');
    expect(page().text()).toContain('What it was');
  });

  it('has a search for many tools', async () => {
    list.value = [connection(Array.from({ length: 11 }, (_, i) => tool(`tool${i}`)))];
    view = open();
    await click('Tools');
    await page().get('input[type=search]').setValue('tool10');
    expect(page().findAll('[data-tool]')).toHaveLength(1);
  });

  it('checks and removes a connection', async () => {
    list.value = [connection([], { projects: ['a', 'b'] })];
    view = open();
    await click('Check');
    expect(api.postConnectionsByIdCheck).toHaveBeenCalledWith('github');
    await click('Remove');
    expect(page().get('[role=dialog]').text()).toContain('2 projects lose its tools');
    await page().get('[role=dialog] form').trigger('submit');
    await flushPromises();
    expect(api.deleteConnectionsById).toHaveBeenCalledWith('github');
  });

  it('offers nothing to change without the admin scope', async () => {
    admin = false;
    list.value = [connection([tool('read'), tool('open', { state: 'on' })])];
    view = open();
    await click('Tools');
    expect(page().findAll('button').map(b => b.text())).toEqual(['Tools']);
    expect(page().find('input').exists()).toBe(false);
  });
});

describe('visible', () => {
  it('shows invisible and direction characters, and keeps lines, tabs and emoji', () => {
    expect(visible('a\r\n\tb ❤\uFE0F')).toBe('a\n\tb ❤\uFE0F');
    expect(visible('\u0007\u2066\u{E0041}\u3164\u2028\r')).toBe('⟨U+0007⟩⟨U+2066⟩⟨U+E0041⟩⟨U+3164⟩⟨U+2028⟩⟨U+000D⟩');
    expect(visibleLine('a\nb')).toBe('a⟨U+000A⟩b');
  });
});
