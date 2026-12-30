import type { Checkpoint, Project, SavePoint } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const api = vi.hoisted(() => ({
  postProjectsByIdCheckpoints: vi.fn(),
  patchProjectsByIdCheckpointsByCheckpoint: vi.fn(),
  deleteProjectsByIdCheckpointsByCheckpoint: vi.fn(),
  postProjectsByIdCheckpointsByCheckpointApprove: vi.fn(),
  postProjectsByIdCheckpointsByCheckpointChange: vi.fn(),
  postProjectsByIdCheckpointsByCheckpointStop: vi.fn(),
  patchProjectsById: vi.fn(),
}));
const scopes = new Set<string>();
const list = ref<Checkpoint[]>([]);
const points = ref<SavePoint[]>([]);
const ranges: unknown[] = [];
vi.mock('@/api/client', () => ({ api, may: (scope: string) => scopes.has(scope), describeError: String }));
vi.mock('@/api/queries', () => ({
  useCheckpoints: () => ({ data: list, error: ref(null) }),
  useSavePoints: () => ({ data: points, error: ref(null), isLoading: ref(false) }),
  useChanges: (_: unknown, range: { value: unknown }) => (ranges.push(range.value), { data: ref(), error: ref(null), isLoading: ref(false) }),
  useFileChange: () => ({ data: ref(), error: ref(null), isLoading: ref(false) }),
}));

const { default: ProjectCheckpoints } = await import('@/components/project/ProjectCheckpoints.vue');
const { answers } = await import('@/lib/drafts');
const { checkpointIn, checkpointLook, readCheckpoint, tasksIn, wordsOf } = await import('@/lib/checkpoints');

const checkpoint = (id: string, more: Partial<Checkpoint> = {}): Checkpoint => ({
  id, projectId: 'p1', kind: 'own', text: `Look at ${id}`, approval: true, status: 'open',
  after: [], meanwhile: [], holds: [], needs: [], cancelled: [], rounds: 0, createdAt: '2026-01-01', ...more,
});
const PROJECT = { id: 'p1', status: 'executing' } as Project;
const open = (project: Partial<Project> = {}) => {
  const view = mount(ProjectCheckpoints, {
    props: { project: { ...PROJECT, ...project } },
    attachTo: document.body,
    global: { plugins: [VueQueryPlugin], stubs: { RouterLink: true } },
  });
  return { view, button: (name: string) => view.findAll('button').find(b => b.text() === name) };
};
const dialog = () => document.querySelector('.dialog')!;
const type = async (field: Element, text: string, event = 'input') => {
  (field as HTMLInputElement).value = text;
  field.dispatchEvent(new Event(event));
  await flushPromises();
};
const press = async (name: string) => {
  [...dialog().querySelectorAll('button')].find(b => b.textContent?.trim() === name)!.click();
  await flushPromises();
};
const send = async () => {
  dialog().querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await flushPromises();
};

enableAutoUnmount(afterEach);
beforeEach(() => {
  Object.values(api).forEach(f => f.mockReset().mockResolvedValue({}));
  for (const key of Object.keys(answers)) delete answers[key];
  scopes.clear();
  scopes.add('approve');
  list.value = [];
  points.value = [{ id: 'S1', reason: 'start' }, { id: 'S2', reason: 'task' }, { id: 'S3', reason: 'checkpoint' }] as SavePoint[];
  ranges.length = 0;
});

describe('one that waits for you', () => {
  beforeEach(() => {
    list.value = [checkpoint('C1', { status: 'waiting', reason: 'It decides the rest', after: ['T1'], needs: ['T5'], holds: ['T2', 'T3'], reachedAt: '2026-01-02', since: 'S1', savePoint: 'S3' })];
  });

  it('says what waits, shows what changed for it, and is approved', async () => {
    const { view, button } = open();
    expect(view.text()).toContain('T2, T3 wait for your answer');
    expect(view.text()).toContain('T5 came along');
    expect(view.text()).toContain('It decides the rest');
    expect(ranges).toEqual([]);
    await button('See what changed')!.trigger('click');
    expect(ranges).toEqual([{ from: 'S1', to: 'S3' }]);
    await button('Approve')!.trigger('click');
    await flushPromises();
    expect(api.postProjectsByIdCheckpointsByCheckpointApprove).toHaveBeenCalledWith('p1', 'C1', { reachedAt: '2026-01-02' });
  });

  it('takes a change, and keeps the words when that fails', async () => {
    const { view, button } = open();
    await button('Ask for a change')!.trigger('click');
    expect(button('Ask for this change')!.attributes('disabled')).toBeDefined();
    await view.get('textarea').setValue(' Greener ');
    api.postProjectsByIdCheckpointsByCheckpointChange.mockRejectedValueOnce(new Error('over its budget'));
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(view.text()).toContain('over its budget');
    expect(view.get('textarea').element.value).toBe(' Greener ');
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(api.postProjectsByIdCheckpointsByCheckpointChange).toHaveBeenLastCalledWith('p1', 'C1', { change: 'Greener', reachedAt: '2026-01-02' });
    expect(view.find('textarea').exists()).toBe(false);
    expect(answers).toEqual({});
  });

  it('says that an amount comes once, and cannot pause what is paused', async () => {
    list.value = [checkpoint('C1', { kind: 'cost', amount: 2, status: 'waiting' })];
    const { view, button } = open({ status: 'paused' });
    expect(button('Pause the project')).toBeUndefined();
    expect(view.text()).toContain('once you resume it');
    await button('Ask for a change')!.trigger('click');
    expect(view.text()).toContain('not asked about this amount again');
    expect(view.text()).not.toContain('you look again');
  });

  it('can pause the project, and is only shown to a token that may read', async () => {
    const first = open();
    await first.button('Pause the project')!.trigger('click');
    expect(api.postProjectsByIdCheckpointsByCheckpointStop).toHaveBeenCalledWith('p1', 'C1', { reachedAt: '2026-01-02' });
    first.view.unmount();
    scopes.clear();
    expect(open().view.findAll('button').map(b => b.text())).toEqual(['See what changed']);
  });
});

describe('the list of a project', () => {
  it('has what the plan proposes, to drop', async () => {
    list.value = [checkpoint('C1', { status: 'proposed', reason: 'Cheap to change here' }), checkpoint('C2', { status: 'passed' })];
    const { view, button } = open({ status: 'awaiting_plan_approval' });
    expect(view.text()).toContain('count once you approve the plan');
    expect(view.text()).toContain('Cheap to change here');
    expect(view.findAll('button').filter(b => b.text() === 'Drop')).toHaveLength(1);
    await button('Drop')!.trigger('click');
    await flushPromises();
    await send();
    expect(api.deleteProjectsByIdCheckpointsByCheckpoint).toHaveBeenCalledWith('p1', 'C1');
  });

  it('says when the manager puts one behind another', () => {
    list.value = [checkpoint('C1', { status: 'placed', after: ['T1'] }), checkpoint('C2', { comesAfter: 'C1' })];
    const { view } = open();
    expect(view.text().match(/Comes after C1, says the project manager/g)).toHaveLength(1);
  });

  it('takes a new one, of a kind or in your words', async () => {
    const { button } = open();
    const kind = async (name: string) => type(dialog().querySelector('select')!, name, 'change');
    await button('Add')!.trigger('click');
    await flushPromises();
    await kind('own');
    expect(dialog().textContent).toContain('Say when you want to look');
    await type(dialog().querySelector('input:not([type=checkbox])')!, 'The outline is ready');
    await send();
    expect(api.postProjectsByIdCheckpoints).toHaveBeenCalledWith('p1', { kind: 'own', text: 'The outline is ready', approval: true });
    expect(document.querySelector('.dialog')).toBeNull();

    await button('Add')!.trigger('click');
    await flushPromises();
    await kind('cost');
    await type(dialog().querySelector('input:not([type=checkbox])')!, '2.5');
    dialog().querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
    await flushPromises();
    await send();
    expect(api.postProjectsByIdCheckpoints).toHaveBeenLastCalledWith('p1', { kind: 'cost', amount: 2.5, approval: false });
  });

  it('sends only what you changed, also which tasks it is for', async () => {
    list.value = [checkpoint('C1', { status: 'placed', after: ['T1'] })];
    const { button } = open();
    await button('Change')!.trigger('click');
    await flushPromises();
    const [, after] = [...dialog().querySelectorAll('input:not([type=checkbox])')];
    await type(after!, 't2 t3');
    await send();
    expect(api.patchProjectsByIdCheckpointsByCheckpoint).toHaveBeenCalledWith('p1', 'C1', { approval: true, after: ['T2', 'T3'] });
    // The manager can leave a milestone without its tasks
    list.value = [checkpoint('C3', { kind: 'milestones' })];
    await flushPromises();
    await button('Change')!.trigger('click');
    await flushPromises();
    expect(dialog().textContent).toContain('Reached once these tasks are done');
    await press('Cancel');
    // One the office sees by itself has no tasks to name
    list.value = [checkpoint('C2', { kind: 'result' })];
    await flushPromises();
    await button('Change')!.trigger('click');
    await flushPromises();
    expect(dialog().querySelectorAll('input:not([type=checkbox])')).toHaveLength(0);
    await press('Cancel');
  });

  it('sets how many the plan may propose, until there is one', async () => {
    const { view } = open({ status: 'planning', maxCheckpoints: 3 });
    const limit = view.get<HTMLInputElement>('input[type=number]');
    expect(limit.element.value).toBe('3');
    await limit.setValue('0');
    expect(api.patchProjectsById).toHaveBeenLastCalledWith('p1', { maxCheckpoints: 0 });
    await flushPromises();
    await limit.setValue('');
    expect(api.patchProjectsById).toHaveBeenLastCalledWith('p1', { maxCheckpoints: null });
    await view.setProps({ project: PROJECT });
    expect(view.find('input[type=number]').exists()).toBe(false);
  });

  it('is gone from a project that ended without any', () => {
    expect(open({ status: 'completed' }).view.find('section').exists()).toBe(false);
    list.value = [checkpoint('C1', { status: 'passed' })];
    expect(open({ status: 'completed' }).view.findAll('button')).toHaveLength(0);
  });
});

it('reads what was typed', () => {
  const typed = { kind: 'cost' as const, text: '', amount: '', approval: true };
  for (const amount of ['', '0', '-1', '2,5', 'x']) expect(readCheckpoint({ ...typed, amount }).problem).toContain('above 0');
  expect(readCheckpoint({ ...typed, kind: 'result' })).toEqual({ value: { kind: 'result', approval: true } });
  expect(wordsOf({ kind: 'cost', amount: 2 })).toBe('$2 is spent');
  expect(tasksIn(' t1, T2;t1 ')).toEqual(['T1', 'T2']);
  expect(checkpointIn({ id: 'checkpoint-a-b-C12', projectId: 'a-b' })).toBe('C12');
  expect(checkpointIn({ id: 'checkpoint-a-b-C12', projectId: 'a' })).toBe('b-C12');
  expect(checkpointIn({ id: 'q-1', projectId: 'a' })).toBeUndefined();
  expect(checkpointLook(checkpoint('C1', { status: 'placed', after: ['T1', 'T2'] })).label).toBe('After T1, T2');
});
