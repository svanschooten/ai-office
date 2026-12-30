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
const session = reactive<{ name?: string }>({});
vi.mock('@/api/client', () => ({ may: () => true, session, signOut: vi.fn() }));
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

it('says apart from a fault what waits for room on the PC, and why', async () => {
  const stubs = { RouterLink: true, RouterView: true, RestartBanner: true, TrialBanner: true, ThemeSwitch: true, NotificationBell: true };
  const sandboxes = { running: 8, waiting: 2, maxSandboxes: 8, freeMemoryMb: 5000, neededMemoryMb: 1024, lacks: 'number' };
  const shown = (room: object) =>
    ({ activeWorkersCount: 3, scheduler: { running: [], standing: [], faults: [] }, sandboxes: { ...sandboxes, ...room } }) as unknown as OfficeStatus;
  status.value = shown({});
  const view = mount(AppShell, { global: { stubs } });
  const badge = () => view.find('.office .tone-info');
  expect(badge().text()).toBe('2 waiting for room on this PC');
  expect(badge().attributes('title')).toContain('8 sandboxes run.');
  expect(view.find('.office .tone-danger').exists()).toBe(false);
  status.value = shown({ lacks: 'memory', freeMemoryMb: 900 });
  await nextTick();
  expect(badge().attributes('title')).toContain('900 MB of memory is free, and 1024 MB is needed.');
  status.value = shown({ waiting: 0, lacks: null });
  await nextTick();
  expect(badge().exists()).toBe(false);
});

it('says which backend is waited for, and since when', () => {
  const stubs = { RouterLink: true, RouterView: true, RestartBanner: true, TrialBanner: true, ThemeSwitch: true, NotificationBell: true };
  status.value = {
    activeWorkersCount: 1,
    scheduler: { running: [], standing: [], faults: [], unreachable: [{ backend: 'lmstudio', since: '2026-12-30T10:00:00.000Z', error: 'connect ECONNREFUSED' }] },
  } as unknown as OfficeStatus;
  const view = mount(AppShell, { global: { stubs } });
  const badge = view.get('.office .tone-warn');
  expect(badge.text()).toContain('Waiting for lmstudio, away since');
  expect(badge.attributes('title')).toContain('connect ECONNREFUSED');
  view.unmount();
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

it("names the token you signed in with, but not the office's own", async () => {
  const stubs = { RouterLink: true, RouterView: true, RestartBanner: true, TrialBanner: true, ThemeSwitch: true, NotificationBell: true };
  session.name = 'laptop';
  const view = mount(AppShell, { global: { stubs } });
  expect(view.get('.who').text()).toBe('laptop');
  session.name = 'bootstrap';
  await nextTick();
  expect(view.find('.who').exists()).toBe(false);
});
