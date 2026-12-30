import { VueQueryPlugin } from '@tanstack/vue-query';
import { mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { ref } from 'vue';

const scopes = vi.hoisted(() => new Set<string>());
vi.mock('@/api/client', () => ({ may: (scope: string) => scopes.has(scope), describeError: String, api: {} }));
vi.mock('@/api/queries', () => ({ useProjects: () => ({ data: ref([]), error: ref(null) }) }));
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const { default: ProjectsView } = await import('@/views/ProjectsView.vue');

it.each([
  [['read', 'interact'], false],
  [['read', 'interact', 'approve'], true],
])('offers a new project to a token that may start one: %j', (has, offered) => {
  scopes.clear();
  has.forEach(scope => scopes.add(scope));
  const view = mount(ProjectsView, { global: { plugins: [VueQueryPlugin], stubs: { RouterLink: { template: '<a><slot /></a>' } } } });
  expect(view.text()).toContain('No projects yet.');
  expect(view.text().includes('New project')).toBe(offered);
  expect(view.text().includes('first steps')).toBe(offered);
  view.unmount();
});
