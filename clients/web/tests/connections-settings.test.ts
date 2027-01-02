import type { ConnectionService, McpConnection, McpTool } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import * as core from '../../../packages/core/src/connections';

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
  deleteGoogleClient: vi.fn(),
  putConnectionsByIdTools: vi.fn(),
};
let admin = true;
vi.mock('@/api/client', () => ({ api, may: () => admin, describeError: (error: unknown) => String(error) }));

const { default: ConnectionsSettings } = await import('@/components/connections/ConnectionsSettings.vue');
const { atHome, serviceOf, visible, visibleJson, visibleLine } = await import('@/lib/connections');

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

  it('adds an MCP server of your own, also one without a key', async () => {
    view = open();
    await click('Add a connection');
    expect(page().findAll('option').map(o => o.text())).toEqual(['GitHub']);
    await click('Your own MCP server');
    expect(page().find('select').exists()).toBe(false);
    await page().get('input[name=name]').setValue('notes');
    await page().get('input[name=url]').setValue('http://example.com/mcp');
    expect(page().text()).toContain('It has to start with https://');
    expect(page().text()).not.toContain('looks like an address on your own network');
    await page().get('input[name=url]').setValue('http://localhost:3000/mcp');
    expect(page().text()).toContain('looks like an address on your own network');
    await page().get('input[name=local]').setValue(true);
    expect(page().text()).not.toContain('looks like an address on your own network');
    expect(page().text()).toContain('the computer the office runs on');
    await submit();
    expect(api.postConnections).toHaveBeenCalledWith({ id: 'notes', url: 'http://localhost:3000/mcp', local: true });
  });

  it('keeps no key when you go to the other part, and asks for one again', async () => {
    view = open();
    await click('Add a connection');
    await page().get('input[name=key]').setValue('the-key');
    await click('Your own MCP server');
    expect(page().find('input[name=key]').exists()).toBe(false);
    await click('Ready-made');
    expect((page().get('input[name=key]').element as HTMLInputElement).value).toBe('');
  });

  it('can be left when the services did not load', async () => {
    services.value = [];
    view = open();
    await click('Add a connection');
    await click('Cancel');
    expect(page().find('form').exists()).toBe(false);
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

  it('forgets the Google client, also with no connection left', async () => {
    view = open();
    expect(button('Forget my Google client')).toBeUndefined();
    services.value = [{ ...services.value[0]!, sign_in: 'google', client_set: true }];
    await flushPromises();
    await click('Forget my Google client');
    expect(api.deleteGoogleClient).not.toHaveBeenCalled();
    await submit();
    expect(api.deleteGoogleClient).toHaveBeenCalledTimes(1);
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

  const use = (name: string, label: string) =>
    page().findAll(`[data-tool="${name}"] .use button`).find(b => b.text() === label)!;
  const press = async (name: string, label: string) => {
    await use(name, label).trigger('click');
    await flushPromises();
  };
  const pressed = (name: string) =>
    page().findAll(`[data-tool="${name}"] .use button`).find(b => b.attributes('aria-pressed') === 'true')!.text();
  const sent = () => api.putConnectionsByIdTools.mock.calls.at(-1)?.[1].tools;

  it('shows each tool as off, asking first or allowed, and changes it with the version shown', async () => {
    list.value = [
      connection([tool('read'), tool('open', { state: 'on' }), tool('send', { state: 'on', ask: true, claim: 'changes' }), tool('old', { state: 'gone' })]),
    ];
    view = open();
    await click('Tools');
    expect([pressed('read'), pressed('open'), pressed('send'), pressed('old')]).toEqual(['Off', 'Allowed', 'Ask first', 'Off']);
    expect(use('old', 'Ask first').attributes('disabled')).toBeDefined();
    await press('open', 'Allowed');
    expect(api.putConnectionsByIdTools).not.toHaveBeenCalled();
    await press('read', 'Ask first');
    expect(sent()).toEqual([{ name: 'read', on: true, ask: true, version: 'read-1' }]);
    await press('read', 'Allowed');
    expect(sent()).toEqual([{ name: 'read', on: true, ask: false, version: 'read-1' }]);
    await press('open', 'Off');
    expect(sent()).toEqual([{ name: 'open', on: false }]);
    expect(page().find('[role=dialog]').exists()).toBe(false);
  });

  it('asks before a tool that does not say it only reads is allowed', async () => {
    list.value = [connection([tool('write', { claim: 'none' })])];
    view = open();
    await click('Tools');
    await press('write', 'Ask first');
    expect(page().find('[role=dialog]').exists()).toBe(false);
    api.putConnectionsByIdTools.mockClear();
    await press('write', 'Allowed');
    expect(page().get('[role=dialog]').text()).toContain('unseen, in every project with this connection');
    await click('Cancel');
    expect(api.putConnectionsByIdTools).not.toHaveBeenCalled();
    await press('write', 'Allowed');
    await click('Allow without asking');
    expect(sent()).toEqual([{ name: 'write', on: true, ask: false, version: 'write-1' }]);
  });

  it('sets all tools at once, and leaves a changed one for you to read', async () => {
    list.value = [
      connection([
        tool('read'),
        tool('write', { claim: 'changes', state: 'on' }),
        tool('other', { state: 'changed' }),
        tool('old', { state: 'gone' }),
      ]),
    ];
    view = open();
    await click('Tools');
    expect(page().text()).toContain('1 tool changed since you agreed');
    await click('Everything asks first');
    expect(sent()).toEqual([
      { name: 'read', on: true, ask: true, version: 'read-1' },
      { name: 'write', on: true, ask: true, version: 'write-1' },
    ]);
    await click('Reading allowed, the rest asks');
    expect(sent()).toEqual([
      { name: 'read', on: true, ask: false, version: 'read-1' },
      { name: 'write', on: true, ask: true, version: 'write-1' },
    ]);
    await click('All off');
    expect(sent()).toEqual([{ name: 'write', on: false }]);
    api.putConnectionsByIdTools.mockClear();
    await click('Everything allowed');
    // The one that says it only reads is not warned about; `write` is allowed already
    expect(api.putConnectionsByIdTools).toHaveBeenCalledWith('github', { tools: [{ name: 'read', on: true, ask: false, version: 'read-1' }] });
  });

  it('asks before everything is allowed, when something does not say it only reads', async () => {
    list.value = [connection([tool('read'), tool('write', { claim: 'changes' })])];
    view = open();
    await click('Tools');
    await click('Everything allowed');
    expect(page().get('.warning').text()).toContain('write: the service doesn\'t say that it only reads');
    expect(api.putConnectionsByIdTools).not.toHaveBeenCalled();
    await click('Allow without asking');
    expect(sent()).toHaveLength(2);
  });

  it('says at the tool why it could not be changed', async () => {
    api.putConnectionsByIdTools.mockRejectedValue('It is not what you saw');
    list.value = [connection([tool('read'), tool('list')])];
    view = open();
    await click('Tools');
    await press('list', 'Ask first');
    expect(page().get('[data-tool="list"] [role=alert]').text()).toBe('It is not what you saw');
    expect(page().find('[data-tool="read"] [role=alert]').exists()).toBe(false);
  });

  it('adds GitHub with only reading, or also with tools that send', async () => {
    services.value = [{ ...services.value[0]!, sending_key_advice: 'Give it rights to write.' }];
    view = open();
    await click('Add a connection');
    const radios = () => page().findAll<HTMLInputElement>('input[type=radio]');
    expect(radios().map(r => r.element.checked)).toEqual([true, false]);
    await radios()[1]!.setValue(true);
    expect(page().text()).toContain('Give it rights to write.');
    await page().get('input[name=key]').setValue('k');
    await submit();
    expect(api.postConnections).toHaveBeenCalledWith({ id: 'github', service: 'github', sending: true, api_key: 'k' });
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
    expect(page().get('[data-tool="open"]').text()).toContain('allowed');
  });
});

describe('atHome', () => {
  it('knows addresses on a network of your own', () => {
    for (const url of ['http://localhost:3000/mcp', 'https://192.168.1.20/mcp', 'https://172.20.0.1/', 'https://[::1]/mcp', 'https://nas.local/mcp', 'https://100.101.102.103/mcp']) {
      expect(atHome(url), url).toBe(true);
    }
    for (const url of ['', 'nas', 'http://example.com/mcp', 'https://example.com/mcp', 'https://172.32.0.1/mcp', 'https://100.20.0.1/mcp', 'https://local.example.com/']) {
      expect(atHome(url), url).toBe(false);
    }
  });
});

describe('visible', () => {
  it('shows invisible and direction characters, and keeps lines, tabs and emoji', () => {
    expect(visible('a\r\n\tb ❤\uFE0F')).toBe('a\n\tb ❤\uFE0F');
    expect(visible('\u0007\u2066\u{E0041}\u3164\u2028\r')).toBe('⟨U+0007⟩⟨U+2066⟩⟨U+E0041⟩⟨U+3164⟩⟨U+2028⟩⟨U+000D⟩');
    expect(visibleLine('a\nb')).toBe('a⟨U+000A⟩b');
  });
});

describe('what a call sends', () => {
  it('is shown as core shows it', () => {
    const value = { 'a\u200B': 'b\u202E\u2028\u{E0041}\u007F\n\tc ❤\uFE0F', n: [1, null] };
    expect(visibleJson(value)).toBe(core.visibleJson(value));
    expect(visibleJson(value)).not.toMatch(/[\u200B\u202E\u2028]/);
  });

  it('knows the services core knows', () => {
    for (const service of Object.values(core.CONNECTION_SERVICES)) expect(serviceOf(service.url)).toBe(service.name);
  });
});
