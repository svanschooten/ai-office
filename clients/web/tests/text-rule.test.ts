import type { Project } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const patch = vi.hoisted(() => vi.fn());
const scopes = new Set<string>();
vi.mock('@/api/client', () => ({ api: { patchProjectsById: patch }, may: (scope: string) => scopes.has(scope), describeError: (error: unknown) => String(error) }));

const { default: ProjectTextRule } = await import('@/components/outside/ProjectTextRule.vue');
const { startOutside } = await import('@/lib/outside');
const { pausedBecause } = await import('@/lib/states');

const show = (project: Partial<Project> = {}) =>
  mount(ProjectTextRule, { props: { project: { id: 'p1', status: 'executing', ...project } as Project }, global: { plugins: [VueQueryPlugin] } });

enableAutoUnmount(afterEach);
beforeEach(() => {
  scopes.clear();
  scopes.add('approve');
  patch.mockReset().mockResolvedValue({});
});

it('shows the rule of a project and changes it at once', async () => {
  const select = show().get<HTMLSelectElement>('select');
  expect(select.element.value).toBe('anywhere');
  await select.setValue('local');
  await flushPromises();
  expect(patch).toHaveBeenCalledWith('p1', { textRule: 'local' });
});

it('goes back to what it was when that fails', async () => {
  patch.mockRejectedValue(new Error('No connection'));
  const view = show({ textRule: 'private' });
  const select = view.get<HTMLSelectElement>('select');
  await select.setValue('anywhere');
  await flushPromises();
  expect(select.element.value).toBe('private');
  expect(view.text()).toContain('No connection');
});

it('is only shown to who may not change it', () => {
  scopes.clear();
  expect(show().get('select').attributes('disabled')).toBeDefined();
  expect(show({ status: 'archived' }).find('select').exists()).toBe(false);
});

it('is sent with something new only when it was chosen', () => {
  expect(startOutside({ connections: [], web: true, textRule: '' })).toEqual({});
  expect(startOutside({ connections: [], web: true, textRule: 'anywhere' })).toEqual({ textRule: 'anywhere' });
});

it('is a reason for a pause', () => {
  expect(pausedBecause({ status: 'paused', pauseReason: 'text_rule' })).toContain('may not get its text');
});
