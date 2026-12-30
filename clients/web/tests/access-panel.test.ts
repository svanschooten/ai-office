import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let admin: boolean;
const signOut = vi.fn();
const api = {
  getTokens: vi.fn(),
  postTokens: vi.fn(),
  deleteTokensById: vi.fn(),
  getAuthSessions: vi.fn(),
  deleteAuthSessionsById: vi.fn(),
  getProjects: vi.fn(),
  getDesktop: vi.fn(),
  patchAuthSession: vi.fn(),
};
vi.mock('@/api/client', () => ({
  api,
  signOut,
  may: () => admin,
  describeError: (error: unknown) => String(error),
}));
const { default: ControlPanel } = await import('@/office/panels/ControlPanel.vue');
const { default: AccessPanel } = await import('@/components/settings/AccessPanel.vue');

const at = '2026-12-01T10:00:00.000Z';
const token = (id: string, more: object = {}) => ({ id, name: id, scopes: ['read'], bootstrap: false, createdAt: at, ...more });
const browser = (id: string, more: object = {}) => ({
  id, browser: `Browser ${id}`, token: 'laptop', tokenId: 'laptop', remembered: false, current: false,
  createdAt: at, lastUsedAt: at, expiresAt: '2099-01-01T00:00:00.000Z', ...more,
});
let page: ReturnType<typeof mount>;

beforeEach(() => {
  admin = true;
  signOut.mockReset().mockResolvedValue(undefined);
  for (const mock of Object.values(api)) mock.mockReset().mockResolvedValue({ success: true });
  api.getTokens.mockResolvedValue({
    items: [
      token('local', { bootstrap: true }),
      token('laptop', { projects: ['p1'], expiresAt: '2099-01-01T00:00:00.000Z' }),
      token('old', { revokedAt: at }),
      token('past', { expiresAt: at }),
    ],
  });
  api.getAuthSessions.mockResolvedValue({ items: [browser('here', { current: true }), browser('there', { remembered: true })] });
  api.getDesktop.mockResolvedValue({ available: true, editors: [], here: true });
  api.getProjects.mockResolvedValue({ items: [{ id: 'p1', name: 'Blog' }, { id: 'p2', name: 'Shop' }] });
});
afterEach(() => page.unmount());

async function open() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  page = mount(AccessPanel, { global: { plugins: [[VueQueryPlugin, { queryClient }]] }, attachTo: document.body });
  await flushPromises();
}
const row = (text: string) => page.findAll('tbody tr').find(r => r.text().includes(text));
/** Press the button of a row; what the dialog then says. */
async function ask(text: string) {
  await row(text)!.get('button').trigger('click');
  await flushPromises();
  return document.querySelector('.dialog')!.textContent;
}
async function agree() {
  document.querySelector('.dialog form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await flushPromises();
}

it('asks for nothing without the admin scope', async () => {
  admin = false;
  await open();
  expect(page.text()).toContain('admin scope');
  expect(api.getTokens).not.toHaveBeenCalled();
});

it('shows who is signed in, and signs another browser out', async () => {
  await open();
  expect(row('Browser here')!.text()).toContain('this one');
  expect(row('Browser there')!.text()).toContain('remembered');
  await ask('Browser there');
  expect(api.deleteAuthSessionsById).not.toHaveBeenCalled();
  await agree();
  expect(api.deleteAuthSessionsById).toHaveBeenCalledWith('there');
  expect(api.getAuthSessions).toHaveBeenCalledTimes(2);
});

it('signs this browser out as the menu does', async () => {
  await open();
  await ask('Browser here');
  await agree();
  expect(signOut).toHaveBeenCalled();
  expect(api.deleteAuthSessionsById).not.toHaveBeenCalled();
});

it('shows the tokens that work, and the others when asked', async () => {
  await open();
  expect(row('Blog')!.text()).toContain('laptop');
  expect(row('revoked')).toBeUndefined();
  expect(row('expired')).toBeUndefined();
  await page.get('header input[type=checkbox]').setValue(true);
  expect(row('revoked')!.text()).toContain('old');
  expect(row('expired')!.text()).toContain('past');
});

it('warns before you revoke your own token, or that of the CLI', async () => {
  await open();
  expect(await ask('Blog')).toContain('that includes you');
  await agree();
  expect(api.deleteTokensById).toHaveBeenCalledWith('laptop');
  await flushPromises();
  const said = await ask('local');
  expect(said).toContain('.ai-office/credentials');
  expect(said).not.toContain('includes you');
});

it('makes a limited token, and shows it only until it is dismissed', async () => {
  api.postTokens.mockResolvedValue({ ...token('ci'), token: 'aio_new' });
  await open();
  await page.get('input[placeholder]').setValue(' ci ');
  await page.get('input[value=interact]').setValue(true);
  await page.get('select').setValue('0');
  const limit = page.findAll('label').find(l => l.text() === 'Only these projects')!;
  await limit.get('input').setValue(true);
  const submit = page.get('form [type=submit]');
  expect(submit.attributes('disabled')).toBeDefined();
  await page.get('input[value=p2]').setValue(true);
  await page.get('form').trigger('submit');
  await flushPromises();
  expect(api.postTokens).toHaveBeenCalledWith({ name: 'ci', scopes: ['read', 'interact'], projects: ['p2'] });
  expect(page.get<HTMLInputElement>('[aria-label="The new token"]').element.value).toBe('aio_new');
  expect(JSON.stringify({ ...localStorage })).not.toContain('aio_new');
  await page.findAll('button').find(b => b.text() === 'Done')!.trigger('click');
  expect(page.find('[aria-label="The new token"]').exists()).toBe(false);
});

it('gives a token an end unless told otherwise', async () => {
  api.postTokens.mockResolvedValue({ ...token('ci'), token: 'aio_new' });
  await open();
  await page.get('input[placeholder]').setValue('ci');
  await page.get('form').trigger('submit');
  await flushPromises();
  const { expiresAt } = api.postTokens.mock.lastCall![0] as { expiresAt: string };
  expect(Math.round((Date.parse(expiresAt) - Date.now()) / 86_400_000)).toBe(90);
});

it("is in the engine room's control panel, too", async () => {
  page = mount(ControlPanel, {
    global: { plugins: [VueQueryPlugin], stubs: { OfficePanel: true, HealthPanel: true, AccessPanel: true, RouterLink: true } },
  });
  expect(page.find('access-panel-stub').exists()).toBe(false);
  await page.findAll('button').find(b => b.text() === 'Access')!.trigger('click');
  expect(page.find('access-panel-stub').exists()).toBe(true);
});

it('says which browser opens files on the computer of the office, and stops it here', async () => {
  api.getAuthSessions.mockResolvedValue({ items: [browser('here', { current: true, onComputer: true }), browser('there')] });
  await open();
  expect(row('Browser here')!.text()).toContain('opens files');
  expect(row('Browser there')!.text()).not.toContain('opens files');
  await page.findAll('button').find(b => b.text() === 'Stop opening files here')!.trigger('click');
  await flushPromises();
  [...document.querySelectorAll<HTMLElement>('.dialog button')].find(b => b.textContent.trim() === 'Stop')!.click();
  await flushPromises();
  expect(api.patchAuthSession).toHaveBeenCalledWith({ onComputer: false });
});
