/** The switch for being told while the web UI is closed. */
import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const KEY = 'BAEC';
const phone = { id: 'me', browser: 'Chrome on Android', token: 't', remembered: true, current: true, createdAt: '2026-01-01', expiresAt: '2026-01-02' };
const office = ref<object | undefined>({ publicKey: KEY });
const phones = ref<object[]>([]);
vi.mock('@/api/queries', () => ({
  usePhone: () => ({ data: office, error: ref(null) }),
  usePhones: () => ({ data: phones, error: ref(null) }),
}));
const api = {
  getNotificationsPhone: vi.fn(async () => ({ publicKey: KEY })),
  putNotificationsPhone: vi.fn(async () => ({ success: true })),
  deleteNotificationsPhone: vi.fn(async () => ({ success: true })),
  postNotificationsPhoneTest: vi.fn(async () => ({ sent: false, why: 'It refused' })),
  postNotificationsPhonesByIdTest: vi.fn(async () => ({ sent: true })),
};
vi.mock('@/api/client', () => ({ api, may: () => true, describeError: (e: Error) => e.message }));
const { default: PhoneSwitch } = await import('@/components/settings/PhoneSwitch.vue');
const { isTold, pushState, subscription } = await import('@/lib/push');

const made = {
  endpoint: 'https://fcm.googleapis.com/x',
  options: { applicationServerKey: new Uint8Array([4, 1, 2]).buffer },
  toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'p', auth: 'a' } }),
  unsubscribe: vi.fn(async () => true),
};
const pushManager = { subscribe: vi.fn(async () => made), getSubscription: vi.fn(async () => null) };
const permission = { permission: 'default', requestPermission: vi.fn(async () => 'granted') };
const browser = (userAgent: string, extra: object = {}) =>
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints: 5, ...extra });
const show = () => mount(PhoneSwitch, { global: { plugins: [VueQueryPlugin] } });

beforeEach(() => {
  vi.clearAllMocks();
  office.value = { publicKey: KEY };
  phones.value = [];
  subscription.value = null;
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PushManager', {});
  vi.stubGlobal('Notification', permission);
  browser('Android Chrome/140', {
    serviceWorker: { register: vi.fn(async () => ({ pushManager })), ready: Promise.resolve({ pushManager }) },
  });
});
afterEach(() => vi.unstubAllGlobals());

it('is turned on after the question of the browser, with the key of the office', async () => {
  const view = show();
  expect(view.text()).toContain('Tell me on this phone');
  await view.get('input').trigger('click');
  await flushPromises();
  expect(permission.requestPermission).toHaveBeenCalled();
  expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: new Uint8Array([4, 1, 2]) });
  expect(api.putNotificationsPhone).toHaveBeenCalledWith({ endpoint: made.endpoint, keys: { p256dh: 'p', auth: 'a' } });
  office.value = { publicKey: KEY, phone: { ...phone, remembered: false } };
  await flushPromises();
  expect(view.get('input').element.checked).toBe(true);
  expect(view.text()).toContain('this ends with it');

  await view.get('[aria-label="Test this device"]').trigger('click');
  await flushPromises();
  expect(view.text()).toContain('It refused');
  await view.get('input').trigger('click');
  await flushPromises();
  expect(api.deleteNotificationsPhone).toHaveBeenCalled();
  expect(made.unsubscribe).toHaveBeenCalled();
});

it('leaves nothing behind when the office refuses it, or you do', async () => {
  api.putNotificationsPhone.mockRejectedValueOnce(new Error('Not that service'));
  const view = show();
  await view.get('input').trigger('click');
  await flushPromises();
  expect(view.text()).toContain('Not that service');
  expect(made.unsubscribe).toHaveBeenCalled();
  permission.requestPermission.mockResolvedValueOnce('denied');
  await view.get('input').trigger('click');
  await flushPromises();
  expect(view.text()).toContain('This browser blocks notifications');
  expect(api.putNotificationsPhone).toHaveBeenCalledTimes(1);
});

it('says why it is not there', () => {
  vi.stubGlobal('isSecureContext', false);
  const view = show();
  expect(view.find('input').exists()).toBe(false);
  expect(view.text()).toContain('https');
  expect(view.text()).toContain('Tailscale Serve');
  vi.stubGlobal('isSecureContext', true);
  browser('iPhone');
  expect(pushState()).toBe('install');
  browser('Windows Firefox/140');
  expect(pushState()).toBe('unsupported');
});

it('is on only when browser and office both know of it, by the same key', () => {
  const here = made as never;
  const told = { publicKey: KEY, phone };
  expect(isTold(told, here)).toBe(true);
  expect(isTold({ publicKey: KEY }, here)).toBe(false);
  expect(isTold(told, null)).toBe(false);
  expect(isTold({ ...told, publicKey: 'BAED' }, here)).toBe(false);
});

it('shows an admin the others, to test and remove', async () => {
  phones.value = [phone, { ...phone, id: 'other', browser: 'Safari on iPhone', current: false }];
  const view = show();
  expect(view.text()).toContain('Safari on iPhone');
  expect(view.text()).not.toContain('Chrome on Android');
  await view.get('[aria-label="Test Safari on iPhone"]').trigger('click');
  await flushPromises();
  expect(api.postNotificationsPhonesByIdTest).toHaveBeenCalledWith('other');
});
