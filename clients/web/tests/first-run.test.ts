import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const has = vi.hoisted(() => new Set<string>());
const api = vi.hoisted(() => ({
  getCeo: vi.fn(),
  getBackends: vi.fn(),
  getBackendsByIdModels: vi.fn(),
  getProviders: vi.fn(),
  getOfficeExecution: vi.fn(),
  getFolders: vi.fn(),
  getProjects: vi.fn(),
  postProjects: vi.fn(),
}));
const session = vi.hoisted(() => ({ status: 'signed-in' }));
vi.mock('@/api/client', () => ({
  api,
  session,
  may: (scope: string) => has.has(scope),
  describeError: (e: Error) => e.message,
}));

const { default: FirstRun } = await import('@/components/start/FirstRun.vue');
const { firstPage, notNow } = await import('@/lib/first-run');
const { forgetNewProject, newProject } = await import('@/lib/drafts');
const { router } = await import('@/router');

const HOME = { path: '/home/me/site', parent: null, roots: ['/home/me'], folders: [], truncated: false, git: false };

beforeEach(() => {
  localStorage.clear();
  forgetNewProject();
  has.clear();
  for (const scope of ['read', 'approve', 'admin']) has.add(scope);
  for (const mock of Object.values(api)) mock.mockReset().mockResolvedValue({ items: [] });
  api.getCeo.mockResolvedValue({ backend: 'ollama', model: 'llama3' });
  api.getBackendsByIdModels.mockResolvedValue({ items: [{ id: 'llama3:latest', name: 'llama3' }] });
  api.getOfficeExecution.mockResolvedValue({ configured: 'auto', runner: 'docker', version: '27', available: true });
  api.getFolders.mockResolvedValue(HOME);
});

async function steps() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = mount(FirstRun, { global: { plugins: [[VueQueryPlugin, { queryClient }]] }, attachTo: document.body });
  await flushPromises();
  const step = (n: number) => view.findAll('.steps > li')[n - 1]!;
  const press = async (text: string) => {
    const button = view.findAll('button').find(b => b.text() === text && b.isVisible());
    if (button === undefined) throw new Error(`No button ${text}`);
    await button.trigger('click');
    await flushPromises();
  };
  return { view, step, press, head: (n: number) => step(n).get('h2 button') };
}

describe('the first steps', () => {
  it('go from a model that answers to the project in the chosen folder', async () => {
    const { view, step, press, head } = await steps();
    expect(step(1).text()).toContain("has llama3, the CEO's model");
    // Told already, while the first step is open
    expect(head(2).text()).toContain('Works');
    await press('Next');
    expect(head(2).attributes('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(head(2).element);
    expect(step(2).text()).toContain('Code runs in docker 27');
    await press('Next');
    await press('Use this folder');
    expect(step(3).text()).toContain('/home/me/site');
    expect(step(3).text()).toContain('Not a git repository');
    expect(view.get<HTMLInputElement>('form input.mono').element.value).toBe('/home/me/site');

    api.postProjects.mockResolvedValue({ projectId: 'p1' });
    await view.get('form textarea').setValue('A site');
    await step(4).get('form').trigger('submit');
    await flushPromises();
    expect(api.postProjects).toHaveBeenCalledWith({ description: 'A site', rootDirectory: '/home/me/site' });
    expect(view.emitted('created')).toEqual([['p1']]);
    view.unmount();
  });

  it('can each be skipped, and opened again', async () => {
    api.getBackendsByIdModels.mockRejectedValue(new Error('fetch failed'));
    api.getOfficeExecution.mockResolvedValue({ configured: 'auto', available: false, reason: 'docker: not found' });
    const { view, step, press, head } = await steps();
    expect(step(1).text()).toContain('does not answer: fetch failed');
    expect(head(1).text()).toContain('Needs a look');
    await press('Skip this step');
    expect(step(2).text()).toContain('No sandbox: docker: not found');
    await press('Skip this step');
    await press('Skip this step');
    expect([1, 2, 3].map(n => head(n).text().includes('Skipped'))).toEqual([true, true, true]);
    expect(newProject.rootDirectory).toBe('');
    expect(step(4).find('form').exists()).toBe(true);

    // Answering since, it is no longer skipped
    api.getBackendsByIdModels.mockResolvedValue({ items: [{ id: 'llama3', name: 'llama3' }] });
    await head(1).trigger('click');
    await press('Test again');
    expect(head(1).text()).toContain('Works');
    view.unmount();
  });

  it('say when the backend lacks the model, and when the token may not look', async () => {
    api.getBackendsByIdModels.mockResolvedValue({ items: [{ id: 'llama30', name: '' }] });
    const lacking = await steps();
    expect(lacking.step(1).text()).toContain('does not offer llama3');
    lacking.view.unmount();
    has.delete('admin');
    api.getCeo.mockClear();
    const limited = await steps();
    expect(limited.step(1).text()).toContain('admin');
    expect(api.getCeo).not.toHaveBeenCalled();
    limited.view.unmount();
  });
});

describe('where the app opens', () => {
  it('is the first steps only without projects, for who can start one, until put off', async () => {
    await router.push('/');
    expect(router.currentRoute.value.path).toBe('/start');
    api.getProjects.mockResolvedValue({ items: [{ id: 'p1' }] });
    expect(await firstPage()).toBe('/inbox');
    api.getProjects.mockRejectedValue(new Error('down'));
    expect(await firstPage()).toBe('/inbox');
    api.getProjects.mockResolvedValue({ items: [] });
    expect(await firstPage()).toBe('/start');
    has.delete('approve');
    expect(await firstPage()).toBe('/inbox');
    has.add('approve');
    notNow();
    expect(await firstPage()).toBe('/inbox');
  });

  it('asks nothing before signing in', async () => {
    session.status = 'signed-out';
    await router.push('/?x');
    expect(router.currentRoute.value.path).toBe('/sign-in');
    expect(api.getProjects).not.toHaveBeenCalled();
    session.status = 'signed-in';
  });
});
