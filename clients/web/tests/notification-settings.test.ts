import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const query = (data: unknown) => ({ data: ref(data), error: ref(null) });
vi.mock('@/api/queries', () => ({
  useNotifications: () =>
    query({
      choices: { approvals: 'popup', other: 'none' },
      kinds: { approvals: true, other: false },
      ways: { popup: true, sound: false, title: true },
      items: [],
    }),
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
}));
const { default: NotificationSettings } = await import('@/components/settings/NotificationSettings.vue');
const show = () => mount(NotificationSettings, { global: { plugins: [VueQueryPlugin] } });

beforeEach(() => void vi.clearAllMocks());

const button = (view: ReturnType<typeof show>, kind: string, name: string) =>
  view.get(`[role="group"][aria-label="${kind}"]`).findAll('button').find(b => b.text() === name)!;

it('chooses for one kind, and leaves the rest', async () => {
  const view = show();
  expect(view.text()).toContain('A plan');
  expect(button(view, 'Approvals', 'Popup').attributes('aria-pressed')).toBe('true');
  expect(button(view, 'Other', 'None').attributes('aria-pressed')).toBe('true');
  await button(view, 'Other', 'Sound').trigger('click');
  await flushPromises();
  expect(api.patchSettings).toHaveBeenCalledWith({ notifications: { kinds: { other: 'sound' } } });
  expect(view.text()).not.toContain('How to tell you');
});

it('only shows them to who may not change settings', () => {
  may.mockReturnValue(false);
  const view = show();
  expect(view.findAll('.segmented button').every(b => b.attributes('disabled') !== undefined)).toBe(true);
  expect(view.text()).toContain('admin scope');
  may.mockReturnValue(true);
});

it('tests a kind in the way chosen', async () => {
  told.mockResolvedValue({ popup: { ok: true, how: 'shown' } });
  const view = show();
  await view.get('[aria-label="Test approvals"]').trigger('click');
  await flushPromises();
  expect(told).toHaveBeenCalledWith('Test: The plan waits', { popup: true, sound: false });
  expect(view.text()).toContain('Popup: shown');
  told.mockClear().mockResolvedValue({ popup: { ok: false, why: 'Not allowed here' } });
  await view.get('[aria-label="Test approvals"]').trigger('click');
  await flushPromises();
  expect(view.text()).toContain('Not allowed here');
  // Both halves say what became of them
  told.mockResolvedValue({ popup: { ok: false, why: 'Not allowed here' }, sound: { ok: true, how: 'Played in this tab.' } });
  await view.get('[aria-label="Test approvals"]').trigger('click');
  await flushPromises();
  const result = view.get('p.tone-danger').text();
  expect(result).toBe('Popup: Not allowed here Sound: Played in this tab.');
  told.mockClear();
  await view.get('[aria-label="Test other"]').trigger('click');
  expect(told).not.toHaveBeenCalled();
  expect(view.text()).toContain('It still counts in the title');
});
