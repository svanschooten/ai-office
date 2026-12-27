import { ApiRequestError } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ postProjects: vi.fn() }));
vi.mock('@/api/client', () => ({ describeError: String, api }));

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
