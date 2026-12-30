import type { ConnectionService, McpConnection } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const list = ref<McpConnection[]>([]);
const services = ref<ConnectionService[]>([]);
vi.mock('@/api/queries', () => ({
  useConnections: () => ({ data: list, error: ref(null) }),
  useConnectionServices: () => ({ data: services, error: ref(null) }),
}));
const api = {
  postConnectionsSignIn: vi.fn(),
  getConnectionsSignInById: vi.fn(),
  postConnectionsSignInByIdFinish: vi.fn(),
  deleteConnectionsById: vi.fn(),
  deleteGoogleClient: vi.fn(),
};
vi.mock('@/api/client', () => ({ api, may: () => true, describeError: (error: unknown) => String(error) }));

const { default: ConnectionsSettings } = await import('@/components/connections/ConnectionsSettings.vue');

const ID = '1234-abc.apps.googleusercontent.com';
const ADDRESS = 'https://accounts.google.com/o/oauth2/v2/auth?state=s';
const gmail = (change: Partial<ConnectionService> = {}): ConnectionService => ({
  id: 'gmail',
  name: 'Gmail',
  url: 'https://gmailmcp.googleapis.com/mcp/v1',
  env: '',
  env_set: false,
  can_send: false,
  keys_url: 'https://console.cloud.google.com/setup',
  key_advice: 'You sign in.',
  sign_in: 'google',
  client_set: false,
  ...change,
});
const connection: McpConnection = {
  id: 'gmail',
  url: 'https://gmailmcp.googleapis.com/mcp/v1',
  local: false,
  keySource: 'sign-in',
  sending: true,
  checkedAt: '2026-12-30T10:00:00Z',
  createdAt: '2026-12-30T10:00:00Z',
  tools: [],
  projects: [],
};

const page = () => new DOMWrapper(document.body);
const button = (text: string) => page().findAll('button').find(b => b.text() === text);
const click = async (text: string) => {
  await button(text)!.trigger('click');
  await flushPromises();
};
const submit = async () => {
  await page().get('[role=dialog] form').trigger('submit');
  await flushPromises();
};
const field = (name: string) => page().get(`input[name=${name}]`);
const value = (name: string) => (field(name).element as HTMLInputElement).value;
const open = () =>
  mount(ConnectionsSettings, {
    attachTo: document.body,
    global: { plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]] },
  });

let view: ReturnType<typeof open> | undefined;

describe('signing in with Google', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    list.value = [];
    services.value = [gmail()];
    for (const call of Object.values(api)) call.mockReset().mockResolvedValue({});
    api.postConnectionsSignIn.mockResolvedValue({ id: 'gmail', address: ADDRESS });
    api.getConnectionsSignInById.mockResolvedValue({ id: 'gmail', state: 'waiting' });
  });
  afterEach(() => {
    view?.unmount();
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  const toRights = async () => {
    view = open();
    await click('Add a connection');
    await click('I have the ID and secret');
    await field('client-id').setValue(` ${ID} `);
    await field('client-secret').setValue('the-secret');
    await submit();
  };

  it('goes step by step, and forgets the secret once sent', async () => {
    view = open();
    await click('Add a connection');
    expect(page().text()).toContain('Step 1 of 5');
    expect(page().get('[role=dialog] a').attributes()).toMatchObject({
      href: 'https://console.cloud.google.com/setup',
      target: '_blank',
      rel: 'noopener noreferrer',
    });
    await click('I have the ID and secret');
    await field('client-id').setValue(ID);
    await field('client-secret').setValue('the-secret');
    await submit();
    expect(page().text()).toContain('Step 3 of 5');
    await submit();
    expect(api.postConnectionsSignIn).toHaveBeenCalledWith({
      id: 'gmail',
      service: 'gmail',
      sending: false,
      client_id: ID,
      client_secret: 'the-secret',
    });
    expect(document.body.innerHTML).not.toContain('the-secret');
    const link = page().findAll('[role=dialog] a').find(a => a.text() === 'Sign in with Google')!;
    expect(link.attributes()).toMatchObject({ href: ADDRESS, target: '_blank', rel: 'noopener noreferrer' });
    expect(page().text()).toContain('Advanced');
  });

  it('sees that the two fields are swapped', async () => {
    view = open();
    await click('Add a connection');
    await click('I have the ID and secret');
    await field('client-id').setValue('the-secret');
    await field('client-secret').setValue(ID);
    expect(page().text()).toContain('look swapped');
    expect(button('Continue')!.attributes('disabled')).toBeDefined();
    await click('Swap them');
    expect(value('client-id')).toBe(ID);
    expect(value('client-secret')).toBe('the-secret');
    expect(button('Continue')!.attributes('disabled')).toBeUndefined();
  });

  it('asks to paste the secret again when sending it failed', async () => {
    api.postConnectionsSignIn.mockRejectedValue('No luck');
    await toRights();
    await submit();
    expect(page().text()).toContain('Step 2 of 5');
    expect(page().text()).toContain('No luck');
    expect(value('client-secret')).toBe('');
  });

  it('goes on by itself once signed in', async () => {
    await toRights();
    await submit();
    api.getConnectionsSignInById.mockResolvedValue({ id: 'gmail', state: 'done' });
    await vi.advanceTimersByTimeAsync(2100);
    await flushPromises();
    expect(page().find('[role=dialog]').exists()).toBe(false);
  });

  it('is not called a second one when the list has it before the sign-in is seen as done', async () => {
    await toRights();
    await submit();
    list.value = [connection];
    await flushPromises();
    expect(page().text()).not.toContain('You already have a connection');
    api.getConnectionsSignInById.mockResolvedValue({ id: 'gmail', state: 'done', missing: ['read your mail'] });
    await vi.advanceTimersByTimeAsync(2100);
    expect(page().text()).toContain('You did not allow it to: read your mail');
    expect(page().text()).not.toContain('You already have a connection');
  });

  it('closes by itself when the list has it first', async () => {
    await toRights();
    await submit();
    list.value = [connection];
    api.getConnectionsSignInById.mockResolvedValue({ id: 'gmail', state: 'done' });
    await vi.advanceTimersByTimeAsync(2100);
    expect(page().find('[role=dialog]').exists()).toBe(false);
  });

  it('says so when there is one already', async () => {
    list.value = [connection];
    view = open();
    await click('Add a connection');
    expect(page().text()).toContain('You already have a connection called "gmail"');
  });

  it('says what was not allowed, and why it failed', async () => {
    await toRights();
    await submit();
    api.getConnectionsSignInById.mockResolvedValue({ id: 'gmail', state: 'failed', problem: 'You did not allow it.' });
    await vi.advanceTimersByTimeAsync(2100);
    await flushPromises();
    expect(page().text()).toContain('You did not allow it.');
    await click('Start again');
    await submit();
    api.getConnectionsSignInById.mockResolvedValue({ id: 'gmail', state: 'done', missing: ['read your mail'] });
    await vi.advanceTimersByTimeAsync(2100);
    await flushPromises();
    expect(page().text()).toContain('read your mail');
    expect(button('Go to its tools')).toBeDefined();
  });

  it('takes a pasted address', async () => {
    services.value = [gmail({ client_set: true })];
    view = open();
    await click('Add a connection');
    expect(page().text()).toContain('Step 3 of 5');
    await page().findAll('input[type=radio]')[1]!.setValue();
    await submit();
    expect(api.postConnectionsSignIn).toHaveBeenCalledWith({ id: 'gmail', service: 'gmail', sending: true });
    await field('address').setValue(' http://127.0.0.1:1/google-sign-in?code=c&state=s ');
    api.postConnectionsSignInByIdFinish.mockResolvedValue({ id: 'gmail', state: 'done' });
    await page().get('details form').trigger('submit');
    await flushPromises();
    expect(api.postConnectionsSignInByIdFinish).toHaveBeenCalledWith('gmail', {
      address: 'http://127.0.0.1:1/google-sign-in?code=c&state=s',
    });
    expect(page().find('[role=dialog]').exists()).toBe(false);
  });

  it('signs in again from the card, keeping the rights it had', async () => {
    services.value = [gmail({ client_set: true })];
    list.value = [connection];
    view = open();
    expect(page().text()).toContain('signed in with Google, may send and change');
    expect(button('New key')).toBeUndefined();
    await click('Sign in again');
    await submit();
    expect(api.postConnectionsSignIn).toHaveBeenCalledWith({ id: 'gmail', sending: true });
  });

  it('offers to forget the client with the last Google connection', async () => {
    list.value = [connection];
    view = open();
    await click('Remove');
    await field('forget-client').setValue(true);
    await submit();
    expect(api.deleteConnectionsById).toHaveBeenCalledWith('gmail');
    expect(api.deleteGoogleClient).toHaveBeenCalled();
  });
});
