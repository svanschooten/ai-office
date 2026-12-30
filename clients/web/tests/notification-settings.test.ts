import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const query = (data: unknown) => ({ data: ref(data), error: ref(null) });
vi.mock('@/api/queries', () => ({
  useNotifications: () =>
    query({ kinds: { approvals: true, other: false }, ways: { popup: true, sound: false, title: true }, items: [] }),
}));
vi.mock('@/components/settings/PhoneSwitch.vue', () => ({ default: { template: '<i />' } }));
vi.mock('@/lib/notifications', () => ({ useToldByWorker: () => ref(false) }));
vi.mock('@/api/settings', () => ({
  useSettingsSchema: () =>
    query({
      settings: {
        properties: {
          notifications: {
            properties: {
              kinds: { properties: { approvals: { type: 'boolean', description: 'A plan', 'x-example': 'The plan waits' } } },
            },
          },
        },
      },
      definitions: {},
    }),
}));
const api = { patchSettings: vi.fn() };
const may = vi.fn(() => true);
vi.mock('@/api/client', () => ({ api, may, describeError: String }));
const told = vi.fn();
vi.mock('@/lib/notifier', async original => ({
  ...(await original<object>()),
  popupState: ref('granted'),
  allowPopups: vi.fn(),
  readPopupState: vi.fn(),
  tell: told,
  playSound: () => Promise.resolve({ ok: false, why: 'Click first' }),
}));
const { default: NotificationSettings } = await import('@/components/settings/NotificationSettings.vue');
const show = () => mount(NotificationSettings, { global: { plugins: [VueQueryPlugin] } });

beforeEach(() => void vi.clearAllMocks());

it('switches one, and leaves the rest', async () => {
  const view = show();
  expect(view.text()).toContain('A plan');
  await view.findAll('input')[1]!.setValue(true);
  await flushPromises();
  expect(api.patchSettings).toHaveBeenCalledWith({ notifications: { kinds: { other: true } } });
});

it('only shows them to who may not change settings', () => {
  may.mockReturnValueOnce(false).mockReturnValue(false);
  const view = show();
  expect(view.findAll('input').every(i => i.attributes('disabled') !== undefined)).toBe(true);
  expect(view.text()).toContain('admin scope');
  may.mockReturnValue(true);
});

it('tests a kind in the ways that are on, and a way by itself', async () => {
  const view = show();
  await view.get('[aria-label="Test approvals"]').trigger('click');
  await flushPromises();
  expect(told).toHaveBeenCalledWith('Test: The plan waits', { popup: true, sound: false });
  expect(view.text()).toContain('Told by: popup, title.');
  await view.get('[aria-label="Test sound"]').trigger('click');
  await flushPromises();
  expect(view.text()).toContain('Click first');
});
