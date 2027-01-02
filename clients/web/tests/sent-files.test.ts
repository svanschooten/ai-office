import { VueQueryPlugin } from '@tanstack/vue-query';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ getProjectsByIdAttachments: vi.fn(), deleteProjectsByIdAttachmentsByFileId: vi.fn() }));
const scopes = vi.hoisted(() => new Set<string>());
vi.mock('@/api/client', () => ({ describeError: String, api, may: (s: string) => scopes.has(s) }));

const { default: SentFiles } = await import('@/components/files/SentFiles.vue');

const FILES = [{ id: 'f1', name: 'notes.txt', type: 'text/plain', bytes: 20, createdAt: '2027-01-01T00:00:00Z' }];
const fetched = vi.fn();

async function show() {
  const view = mount(SentFiles, { props: { projectId: 'p1' }, global: { plugins: [VueQueryPlugin] }, attachTo: document.body });
  await flushPromises();
  return view;
}
const press = async (name: string) => {
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name)!.click();
  await flushPromises();
};

enableAutoUnmount(afterEach);
beforeEach(() => {
  scopes.clear();
  scopes.add('approve');
  api.getProjectsByIdAttachments.mockReset().mockResolvedValue({ items: FILES });
  api.deleteProjectsByIdAttachmentsByFileId.mockReset().mockResolvedValue({});
  fetched.mockReset().mockImplementation(() => Promise.resolve(new Response('<b>not a page</b>')));
  vi.stubGlobal('fetch', fetched);
});
afterEach(() => vi.unstubAllGlobals());

it('shows what was sent, and opens a text as text', async () => {
  const view = await show();
  expect(view.text()).toContain('notes.txt');
  await press('Open notes.txt');
  expect(fetched).toHaveBeenCalledWith('/api/v1/projects/p1/attachments/f1/content', { headers: { 'x-requested-with': 'ai-office-web' } });
  const pre = document.querySelector('.viewer pre')!;
  expect(pre.textContent).toBe('<b>not a page</b>');
  expect(pre.querySelector('b')).toBeNull();
});

it('deletes one after a question, for who may', async () => {
  await show();
  await press('Delete');
  expect(api.deleteProjectsByIdAttachmentsByFileId).not.toHaveBeenCalled();
  expect(document.querySelector('.dialog')!.textContent).toContain('Delete notes.txt?');
  document.querySelector('.dialog form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await flushPromises();
  expect(api.deleteProjectsByIdAttachmentsByFileId).toHaveBeenCalledWith('p1', 'f1');
});

it('offers no delete without the right', async () => {
  scopes.clear();
  const view = await show();
  expect(view.findAll('button').map(b => b.text())).toEqual(['Open', 'Save']);
});

it('says so when the browser can not show a picture', async () => {
  api.getProjectsByIdAttachments.mockResolvedValue({ items: [{ ...FILES[0], name: 'a.webp', type: 'image/webp' }] });
  vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('no')));
  await show();
  await press('Open a.webp');
  expect(document.querySelector('.viewer')!.textContent).toContain("can't show the picture");
  expect(document.querySelector('.viewer')!.textContent).not.toContain('Loading');
});
