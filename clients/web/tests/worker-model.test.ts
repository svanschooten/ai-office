import type { SnapshotWorker } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';

const page = (ids: string[]) => ({ items: ids.map(id => ({ id, name: id })) });
const api = vi.hoisted(() => ({
  getBackends: vi.fn(),
  getBackendsByIdModels: vi.fn(),
  patchWorkersById: vi.fn(),
  postWorkersByIdReload: vi.fn(),
}));
const scopes = vi.hoisted(() => ({ value: ['approve', 'admin'] }));
vi.mock('@/api/client', () => ({
  api,
  may: (scope: string) => scopes.value.includes(scope),
  describeError: (error: unknown) => (error as Error).message,
}));

const { default: WorkerCard } = await import('@/components/WorkerCard.vue');

const worker = { id: 'w1', name: 'Ada', position: 'coder', role: 'worker', status: 'idle', backend: 'claude', model: 'opus', waitReason: null, queueDepth: 0 } as unknown as SnapshotWorker;
const show = () =>
  mount(WorkerCard, {
    props: { worker },
    attachTo: document.body,
    global: { plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]], stubs: { RouterLink: true } },
  });
const button = (name: string, from: ParentNode = document) =>
  [...from.querySelectorAll('button')].find(b => b.textContent.trim() === name);
const dialog = () => document.querySelector<HTMLElement>('[role=dialog]');

async function open() {
  const view = show();
  button('Change model')!.click();
  await flushPromises();
  const [backend, model] = dialog()!.querySelectorAll('select');
  const pick = async (select: HTMLSelectElement, value: string) => {
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await flushPromises();
  };
  const save = async () => {
    dialog()!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
  };
  return { view, backend: backend!, model: model!, pick, save, submit: () => button('Change model', dialog()!)! };
}

beforeEach(() => {
  document.body.innerHTML = '';
  scopes.value = ['approve', 'admin'];
  Object.values(api).forEach(f => f.mockReset().mockResolvedValue({}));
  api.getBackends.mockResolvedValue(page(['claude', 'lmstudio']));
  api.getBackendsByIdModels.mockImplementation(async (id: string) => page(id === 'claude' ? ['opus', 'haiku'] : ['qwen']));
});

it('moves a worker to a model of another backend', async () => {
  const { view, backend, model, pick, save, submit } = await open();
  expect([backend.value, model.value]).toEqual(['claude', 'opus']);
  expect(submit().disabled).toBe(true);
  await pick(backend, 'lmstudio');
  // The old model isn't one of this backend
  expect(submit().disabled).toBe(true);
  await pick(dialog()!.querySelectorAll('select')[1]!, 'qwen');
  await save();
  expect(api.patchWorkersById).toHaveBeenCalledWith('w1', { backend: 'lmstudio', model: 'qwen' });
  expect(dialog()).toBeNull();
  expect(view.text()).toContain('It runs on lmstudio / qwen from its next turn on.');
});

it('stays open with the reason when the worker can not be moved', async () => {
  api.patchWorkersById.mockRejectedValueOnce(new Error('Cannot call haiku'));
  const { model, pick, save } = await open();
  await pick(model, 'haiku');
  await save();
  expect(dialog()!.textContent).toContain('Cannot call haiku');
});

it('is for an admin only', () => {
  scopes.value = ['approve'];
  show();
  expect(button('Reload')).toBeDefined();
  expect(button('Change model')).toBeUndefined();
});

it('says that a reload keeps the model', async () => {
  api.postWorkersByIdReload.mockResolvedValue({ id: 'w1', to: '2', moved: true });
  const view = show();
  button('Reload')!.click();
  await flushPromises();
  expect(dialog()!.textContent).toContain('its history and its model');
  dialog()!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await flushPromises();
  expect(view.text()).toContain('Its model stays opus.');
});
