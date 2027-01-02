import { VueQueryPlugin } from '@tanstack/vue-query';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HiddenFiles from '@/components/project/HiddenFiles.vue';

const api = vi.hoisted(() => ({ getProjectsByIdHidden: vi.fn(), deleteProjectsByIdHidden: vi.fn() }));
const scopes = new Set<string>();
vi.mock('@/api/client', () => ({ api, may: (scope: string) => scopes.has(scope), describeError: String }));

enableAutoUnmount(afterEach);
beforeEach(() => {
  scopes.clear();
  api.getProjectsByIdHidden.mockReset().mockResolvedValue({ files: [{ link: '.env', pattern: '.env', target: 'prod.txt' }] });
  api.deleteProjectsByIdHidden.mockReset().mockResolvedValue({ files: [] });
});

const view = async () => {
  const mounted = mount(HiddenFiles, { props: { projectId: 'p1' }, global: { plugins: [VueQueryPlugin] }, attachTo: document.body });
  await flushPromises();
  return mounted;
};
const dialog = () => document.body.querySelector('[role="dialog"]');

describe('files hidden from workers', () => {
  it('are shown to workers again only after a question that names the file', async () => {
    scopes.add('admin');
    const mounted = await view();
    expect(mounted.text()).toContain('prod.txt');
    await mounted.get('button').trigger('click');
    await flushPromises();
    expect(dialog()?.textContent).toContain('Let the workers read prod.txt again?');
    expect(api.deleteProjectsByIdHidden).not.toHaveBeenCalled();
    dialog()!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(api.deleteProjectsByIdHidden).toHaveBeenCalledWith('p1', { target: 'prod.txt' });
  });

  it('are not asked for without an admin sign-in', async () => {
    const mounted = await view();
    expect(mounted.text()).toBe('');
    expect(api.getProjectsByIdHidden).not.toHaveBeenCalled();
  });
});
