import type { OfficeStatus } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';

const status = ref<OfficeStatus>();
const query = (data: unknown) => ({ data: ref(data), error: ref(null) });
vi.mock('@/api/queries', () => ({
  useStatus: () => ({ data: status }),
  useInbox: () => query([]),
  useProjects: () => query([]),
  usePendingStaff: () => query([]),
  useLessonProposals: () => query([]),
  useMemoryProposals: () => query({ items: [{ id: 'P1' }, { id: 'P2' }], enabled: true }),
  useNotifications: () => query(undefined),
}));
vi.mock('@/api/client', () => ({ may: () => true, session: {}, signOut: vi.fn() }));
const live = reactive({ status: 'live', restarting: undefined as 'quiet' | 'now' | undefined });
vi.mock('@/api/live', () => ({ live, restartAsked: vi.fn() }));
vi.mock('vue-router', () => ({
  useRoute: () => ({ fullPath: '/' }),
  useRouter: () => ({ push: vi.fn() }),
}));

const { default: AppShell } = await import('@/components/AppShell.vue');
const { shell } = await import('@/office/view-options');

it.each([
  ['without those that stand still', { standing: ['w2'] }, '1 turns running'],
  ['also of a daemon that names none', {}, '2 turns running'],
])('counts the turns running, %s', (_, more, shown) => {
  status.value = {
    activeWorkersCount: 3,
    scheduler: { running: ['w1', 'w2'], faults: [], ...more },
  } as unknown as OfficeStatus;
  const stubs = { RouterLink: true, RouterView: true, RestartBanner: true, TrialBanner: true, ThemeSwitch: true, NotificationBell: true };
  const view = mount(AppShell, { global: { stubs } });
  expect(view.text()).toContain(shown);
});

it('still says in fullscreen, without the top bar, that the office restarts or is offline', async () => {
  const view = mount(AppShell, { global: { plugins: [VueQueryPlugin], stubs: { RouterLink: true, ThemeSwitch: true, NotificationBell: true } } });
  const notices = () => view.get('.notices').text();
  live.status = 'offline';
  await nextTick();
  // The top bar has it
  expect(notices()).toBe('');
  Object.assign(shell, { shown: true, fullscreen: true });
  await nextTick();
  expect(notices()).toContain('Offline');
  Object.assign(live, { status: 'live', restarting: 'quiet' });
  await nextTick();
  expect(notices()).not.toContain('Offline');
  expect(notices()).toContain('Call it off');
  Object.assign(shell, { shown: false, fullscreen: false });
  live.restarting = undefined;
  view.unmount();
});

it('closes the menu when you press beside it, or Escape', async () => {
  const view = mount(AppShell, { global: { plugins: [VueQueryPlugin], stubs: { RouterLink: true, ThemeSwitch: true, NotificationBell: true } } });
  const button = view.get('.menu-button');
  const focus = vi.spyOn(button.element as HTMLElement, 'focus');
  const open = () => button.trigger('click');
  expect(view.find('.behind-menu').exists()).toBe(false);
  await open();
  expect(view.classes()).toContain('menu-open');
  await view.get('.behind-menu').trigger('click');
  expect(view.classes()).not.toContain('menu-open');
  expect(view.find('.behind-menu').exists()).toBe(false);
  expect(focus).toHaveBeenCalledOnce();
  await open();
  await button.trigger('keydown', { key: 'Escape' });
  expect(view.classes()).not.toContain('menu-open');
  view.unmount();
});
