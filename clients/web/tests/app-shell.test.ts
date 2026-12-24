import type { OfficeStatus } from '@ai-office/contract';
import { mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { ref } from 'vue';

const status = ref<OfficeStatus>();
const query = (data: unknown) => ({ data: ref(data), error: ref(null) });
vi.mock('@/api/queries', () => ({
  useStatus: () => ({ data: status }),
  useInbox: () => query([]),
  useProjects: () => query([]),
  usePendingStaff: () => query([]),
  useLessonProposals: () => query([]),
}));
vi.mock('@/api/client', () => ({ may: () => true, session: {}, signOut: vi.fn() }));
vi.mock('vue-router', () => ({
  useRoute: () => ({ fullPath: '/' }),
  useRouter: () => ({ push: vi.fn() }),
}));

const { default: AppShell } = await import('@/components/AppShell.vue');

it.each([
  ['without those that stand still', { standing: ['w2'] }, '1 turns running'],
  ['also of a daemon that names none', {}, '2 turns running'],
])('counts the turns running, %s', (_, more, shown) => {
  status.value = {
    activeWorkersCount: 3,
    scheduler: { running: ['w1', 'w2'], faults: [], ...more },
  } as unknown as OfficeStatus;
  const stubs = { RouterLink: true, RouterView: true, RestartBanner: true, ThemeSwitch: true };
  const view = mount(AppShell, { global: { stubs } });
  expect(view.text()).toContain(shown);
});
