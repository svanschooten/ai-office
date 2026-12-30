import { ApiRequestError } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const api = vi.hoisted(() => ({ postProjects: vi.fn() }));
vi.mock('@/api/client', () => ({ describeError: String, api, may: () => true }));
vi.mock('@/api/queries', async original => ({
  ...(await original<object>()),
  useConnections: () => ({ data: ref([{ id: 'github', tools: [] }]), error: ref(null) }),
  usePositions: () => ({ data: ref(new Map([['coder', { id: 'coder', name: 'Coder', role: 'worker' }], ['pm', { id: 'pm', name: 'Manager', role: 'project_manager' }]])), error: ref(null) }),
}));

const { default: NewProjectForm } = await import('@/components/NewProjectForm.vue');
const { forgetNewProject } = await import('@/lib/drafts');

const held = new ApiRequestError('It holds files', 409, 'confirmation_required', [
  { path: '.ai-office/positions/coder.yaml', message: 'position template' },
]);

async function filled() {
  const view = mount(NewProjectForm, { global: { plugins: [VueQueryPlugin] } });
  await view.get('textarea').setValue('A site');
  await view.get('input.mono').setValue('/sites/a');
  return view;
}
const send = async (view: Awaited<ReturnType<typeof filled>>) => {
  await view.get('form').trigger('submit');
  await flushPromises();
};

beforeEach(() => {
  forgetNewProject();
  api.postProjects.mockReset().mockResolvedValue({ projectId: 'p1' });
});

it('lists the office files of the folder, and takes them once agreed to', async () => {
  api.postProjects.mockRejectedValueOnce(held);
  const view = await filled();
  await send(view);
  expect(api.postProjects).toHaveBeenLastCalledWith({ description: 'A site', rootDirectory: '/sites/a' });
  expect(view.text()).toContain('.ai-office/positions/coder.yaml');
  expect(view.get('button[type=submit]').text()).toBe('Use these files and create');
  await send(view);
  expect(api.postProjects).toHaveBeenLastCalledWith({ description: 'A site', rootDirectory: '/sites/a', acceptOfficeFiles: true });
  expect(view.emitted('created')).toEqual([['p1']]);
});

it('does not take the files of another folder than the one shown', async () => {
  api.postProjects.mockRejectedValueOnce(held);
  const view = await filled();
  await send(view);
  await view.get('input.mono').setValue('/sites/b');
  expect(view.get('button[type=submit]').text()).toBe('Create project');
  await send(view);
  expect(api.postProjects).toHaveBeenLastCalledWith({ description: 'A site', rootDirectory: '/sites/b' });
});

it('starts with the checkpoints chosen here, or leaves them to the settings', async () => {
  const view = await filled();
  const select = view.get('details select');
  await select.setValue('own');
  const kind = view.findAll('details select')[1]!;
  await view.get('details [role=group] button').trigger('click');
  // The next kind comes up, and the same one again is refused before it is sent
  expect((kind.element as HTMLSelectElement).value).toBe('milestones');
  await kind.setValue('design');
  expect(view.get('details [role=group] button').attributes('disabled')).toBeDefined();
  await kind.setValue('result');
  await view.get('details [role=group] button').trigger('click');
  await view.get('details li button').trigger('click');
  await send(view);
  expect(api.postProjects).toHaveBeenLastCalledWith({
    description: 'A site',
    rootDirectory: '/sites/a',
    checkpoints: [{ kind: 'result', approval: true }],
  });
  const again = await filled();
  await again.get('details select').setValue('own');
  await send(again);
  expect(api.postProjects).toHaveBeenLastCalledWith({ description: 'A site', rootDirectory: '/sites/a', checkpoints: [] });
});

it('gives it connections, for all workers or the positions chosen', async () => {
  const view = await filled();
  const box = (label: string) => view.findAll('label').find(l => l.text().startsWith(label))!.get('input');
  expect(view.text()).toContain('No tool is on yet');
  await box('github').setValue(true);
  await box('Chosen positions').setValue();
  expect(view.get('button[type=submit]').attributes('disabled')).toBeDefined();
  expect(view.text()).not.toContain('Manager');
  await box('Coder').setValue(true);
  await send(view);
  expect(api.postProjects).toHaveBeenLastCalledWith({
    description: 'A site',
    rootDirectory: '/sites/a',
    connections: [{ connection: 'github', positions: ['coder'] }],
  });
});
