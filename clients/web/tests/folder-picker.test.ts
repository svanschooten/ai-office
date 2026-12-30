import { ApiRequestError } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ postProjects: vi.fn(), getFolders: vi.fn(), postFolders: vi.fn(), getConnections: vi.fn(async () => ({ items: [] })) }));
vi.mock('@/api/client', () => ({ describeError: (e: Error) => e.message, api, may: () => false }));

const { default: NewProjectForm } = await import('@/components/NewProjectForm.vue');
const { forgetNewProject, newProject } = await import('@/lib/drafts');

const folder = (path: string, change: object = {}) => ({
  path,
  parent: null as string | null,
  roots: ['/home/me'],
  folders: [] as object[],
  truncated: false,
  git: true,
  ...change,
});
const HOME = folder('/home/me', {
  refused: "It contains the office's own folder.",
  folders: [
    { name: 'shop', path: '/home/me/shop', project: { id: 'p1', name: 'Shop' } },
    { name: 'site', path: '/home/me/site' },
  ],
});
const there: Record<string, object> = {};

const button = (view: ReturnType<typeof mount>, text: string) => {
  const found = view.findAll('button').find(b => b.text().includes(text));
  if (found === undefined) throw new Error(`No button ${text} in ${view.text()}`);
  return found;
};
async function press(view: ReturnType<typeof mount>, text: string) {
  await button(view, text).trigger('click');
  await flushPromises();
}
async function picker() {
  const view = mount(NewProjectForm, { global: { plugins: [VueQueryPlugin] } });
  await press(view, 'Choose a folder');
  return view;
}

beforeEach(() => {
  forgetNewProject();
  for (const path of Object.keys(there)) delete there[path];
  Object.assign(there, {
    '': HOME,
    '/home/me': HOME,
    '/home/me/site': folder('/home/me/site', { parent: '/home/me', git: false, caseInsensitive: true }),
  });
  api.getFolders.mockReset().mockImplementation(async ({ path = '' }) => {
    const found = there[path];
    if (found === undefined) throw new ApiRequestError('It is not there', 404, 'not_found', []);
    return found;
  });
  api.postFolders.mockReset();
  api.postProjects.mockReset();
});

it('goes down to a folder, says what is wrong with it, and takes it', async () => {
  const view = await picker();
  expect(view.text()).toContain('No project can have this folder');
  expect(button(view, 'Use this folder').attributes('disabled')).toBeDefined();
  expect(button(view, 'Up').attributes('disabled')).toBeDefined();
  expect(button(view, 'shop').text()).toContain('Shop');

  await press(view, 'site');
  expect(view.text()).toContain('Not a git repository');
  expect(view.text()).toContain('ignores case');
  await press(view, 'Use this folder');
  expect(newProject.rootDirectory).toBe('/home/me/site');
  // Still said beside the field, until another folder is typed
  expect(view.text()).toContain('Not a git repository');
  await view.get('input.mono').setValue('/home/me/other');
  expect(view.text()).not.toContain('Not a git repository');
  expect(api.postProjects).not.toHaveBeenCalled();
});

it('makes a folder where it is, and goes there', async () => {
  api.postFolders.mockImplementation(async ({ path }) => (there[path] = folder(path, { parent: '/home/me' })));
  const view = await picker();
  const name = view.get('input[aria-label="Name of a new folder"]');
  await name.setValue('new');
  await name.trigger('keydown', { key: 'Enter' });
  await flushPromises();
  expect(api.postFolders).toHaveBeenCalledWith({ path: '/home/me/new', git: true });
  await press(view, 'Use this folder');
  expect(newProject.rootDirectory).toBe('/home/me/new');
  expect(view.find('.note').exists()).toBe(false);
});

it('makes no folder while the next one is still on its way', async () => {
  const view = await picker();
  let arrive = () => {};
  api.getFolders.mockImplementation(
    () => new Promise(resolve => (arrive = () => resolve(there['/home/me/site']))),
  );
  await press(view, 'site');
  const name = view.get('input[aria-label="Name of a new folder"]');
  await name.setValue('new');
  expect(button(view, 'New folder').attributes('disabled')).toBeDefined();
  await name.trigger('keydown', { key: 'Enter' });
  expect(api.postFolders).not.toHaveBeenCalled();

  arrive();
  await flushPromises();
  api.postFolders.mockResolvedValue(folder('/home/me/site/new'));
  await press(view, 'New folder');
  expect(api.postFolders).toHaveBeenCalledWith({ path: '/home/me/site/new', git: true });
});

it('starts from what was typed, and elsewhere when that is refused', async () => {
  newProject.rootDirectory = '/nowhere';
  const view = await picker();
  expect(view.text()).toContain('It is not there');
  await press(view, 'Start from the first folder');
  expect(view.text()).toContain('/home/me');
  await press(view, 'Close');
  expect(newProject.rootDirectory).toBe('/nowhere');
});
