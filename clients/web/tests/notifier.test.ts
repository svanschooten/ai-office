import type { Notifications } from '@svanschooten/ai-office-contract';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, ref } from 'vue';

const data = ref<Notifications>();
const phone = ref<object>();
vi.mock('@/api/queries', () => ({ useNotifications: () => ({ data }), usePhone: () => ({ data: phone }) }));
const push = vi.fn();
const route = { path: '/' };
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ push }) }));

const { claim, useNotifier } = await import('@/lib/notifications');
const { subscription } = await import('@/lib/push');
const { allowPopups, playSound, popupState, readPopupState, showPopup, tell } = await import('@/lib/notifier');

/** The browser's own, as far as the page uses it. */
class Popup {
  static permission: NotificationPermission = 'granted';
  static readonly requestPermission = vi.fn(() => Promise.resolve((Popup.permission = 'granted')));
  static shown: Popup[] = [];
  onshow?: () => void;
  onclick?: () => void;
  close = vi.fn();
  constructor(
    readonly title: string,
    readonly options: NotificationOptions
  ) {
    Popup.shown.push(this);
    queueMicrotask(() => this.onshow?.());
  }
}

/** Chrome on Android: it says it may, and refuses a page the constructor. */
class NoConstructor {
  static permission: NotificationPermission = 'granted';
  static readonly requestPermission = vi.fn(() => Promise.resolve((NoConstructor.permission = 'granted')));
  constructor() {
    throw new TypeError('Illegal constructor');
  }
}
const showNotification = vi.fn(() => Promise.resolve());
const android = (registration: object | undefined = { active: {}, showNotification }) => {
  NoConstructor.permission = 'granted';
  vi.stubGlobal('Notification', NoConstructor);
  const worker = Object.assign(new EventTarget(), { getRegistration: () => Promise.resolve(registration) });
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) Chrome/145.0 Mobile Safari/537.36', serviceWorker: worker });
};

const item = (id: string, projectId?: string) => ({
  id,
  kind: 'approvals' as const,
  text: `About ${id}`,
  createdAt: '',
  ...(projectId === undefined ? {} : { projectId }),
});
const show = (items: ReturnType<typeof item>[], ways = {}) => {
  data.value = {
    // An office before 0.9.0: switches, and no choices
    kinds: { approvals: true, questions: true, answers: true, budgets: true, problems: true, finished: true, checkpoints: true, gitignore: false, other: false },
    ways: { popup: true, sound: false, title: true, ...ways },
    items,
  } as never;
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  push.mockReset();
  route.path = '/';
  Popup.shown = [];
  Popup.permission = 'granted';
  showNotification.mockClear();
  vi.stubGlobal('Notification', Popup);
  vi.stubGlobal('isSecureContext', true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('telling what is new', () => {
  let view: ReturnType<typeof mount>;
  const start = () => {
    view = mount(defineComponent({ setup: () => useNotifier(), template: '<i />' }));
  };
  const later = async () => {
    await flushPromises();
    await vi.advanceTimersByTimeAsync(1500);
  };
  afterEach(() => view.unmount());

  it('counts what waited already, and tells the rest as one', async () => {
    show([item('old')]);
    start();
    await later();
    expect(document.title).toBe('(1) AI.Office');
    expect(Popup.shown).toEqual([]);

    show([item('old'), item('a')]);
    await flushPromises();
    show([item('old'), item('a'), item('b')]);
    await later();
    expect(Popup.shown.map(p => p.options.body)).toEqual(['About a, and 1 more']);
    expect(document.title).toBe('(3) AI.Office');

    show([]);
    await later();
    expect(document.title).toBe('AI.Office');
    expect(Popup.shown).toHaveLength(1);
  });

  it('only counts what waited when its kind is switched on', async () => {
    show([item('old')]);
    start();
    await later();
    const other = (id: string) => ({ ...item(id), kind: 'other' as const });
    const switchedOn = (...ids: string[]) => {
      const now = data.value!;
      data.value = { ...now, kinds: { ...now.kinds, other: true }, items: [item('old'), ...ids.map(other)] };
    };
    switchedOn('a', 'b');
    await later();
    expect(Popup.shown).toEqual([]);
    expect(document.title).toBe('(3) AI.Office');
    switchedOn('a', 'b', 'c');
    await later();
    expect(Popup.shown.map(p => p.options.body)).toEqual(['About c']);
  });

  it('shows no popup while you use the page, and does when you left it open', async () => {
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    show([]);
    start();
    await later();
    dispatchEvent(new Event('keydown'));
    show([item('a')]);
    await later();
    expect(Popup.shown).toEqual([]);
    expect(document.title).toBe('(1) AI.Office');

    await vi.advanceTimersByTimeAsync(2 * 60_000);
    show([item('a'), item('b')]);
    await later();
    expect(Popup.shown.map(p => p.options.body)).toEqual(['About b']);

    dispatchEvent(new Event('keydown'));
    focus.mockReturnValue(false);
    show([item('a'), item('b'), item('c')]);
    await later();
    expect(Popup.shown.at(-1)!.options.body).toBe('About c');
    focus.mockRestore();
  });

  it('leaves it to the service worker, unless the page has the focus', async () => {
    const worker = new EventTarget();
    vi.stubGlobal('navigator', { userAgent: 'Firefox', serviceWorker: worker });
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    phone.value = { publicKey: '', phone: {} };
    subscription.value = { options: { applicationServerKey: null } } as never;
    show([]);
    start();
    await later();
    show([item('a')]);
    await later();
    expect(Popup.shown).toEqual([]);
    expect(document.title).toBe('(1) AI.Office');
    // Left open: the worker says nothing then
    focus.mockReturnValue(true);
    show([item('a'), item('b')]);
    await later();
    expect(Popup.shown.map(p => p.options.body)).toEqual(['About b']);
    // The office ended it, for instance from a terminal
    focus.mockReturnValue(false);
    phone.value = { publicKey: '' };
    show([item('a'), item('b'), item('c')]);
    await later();
    expect(Popup.shown.at(-1)!.options.body).toBe('About c');

    worker.dispatchEvent(new MessageEvent('message', { data: { type: 'open-notification', projectId: 'p1' } }));
    expect(push).toHaveBeenLastCalledWith('/projects/p1');
    route.path = '/office';
    worker.dispatchEvent(new MessageEvent('message', { data: { type: 'open-notification', projectId: 'p1' } }));
    expect(push).toHaveBeenLastCalledWith({ path: '/office', query: { floor: expect.stringContaining('p1') } });
    subscription.value = null;
    phone.value = undefined;
    focus.mockRestore();
  });

  it('shows no popup while you use another tab of the office', async () => {
    const channels = new Set<Channel>();
    class Channel extends EventTarget {
      constructor() {
        super();
        channels.add(this);
      }
      close = () => channels.delete(this);
      postMessage(data: unknown) {
        for (const to of channels) if (to !== this) to.dispatchEvent(new MessageEvent('message', { data }));
      }
    }
    vi.stubGlobal('BroadcastChannel', Channel);
    let used = true;
    const other = new Channel();
    other.addEventListener('message', () => used && other.postMessage('yes'));
    show([]);
    start();
    await later();
    show([item('a')]);
    await later();
    expect(Popup.shown).toEqual([]);
    used = false;
    show([item('a'), item('b')]);
    await later();
    expect(Popup.shown.map(p => p.options.body)).toEqual(['About b']);
  });

  it('opens the right page on a click', async () => {
    show([]);
    start();
    for (const [id, path, project, to] of [
      ['a', '/', 'p1', '/projects/p1'],
      ['b', '/office', 'p1', { path: '/office', query: { floor: 'project-p1' } }],
      ['c', '/', undefined, '/inbox'],
    ] as const) {
      route.path = path;
      show([item(id, project)]);
      await later();
      Popup.shown.at(-1)!.onclick!();
      expect(push).toHaveBeenLastCalledWith(to);
    }
  });

  it.each([
    ['Chrome on Android', 'Mozilla/5.0 (Linux; Android 10; K) Chrome/145.0 Mobile Safari/537.36'],
    ['Safari', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'],
  ])('tells a message once on a phone that is told by push: %s', async (name, userAgent) => {
    android();
    Object.assign(navigator, { userAgent });
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    phone.value = { publicKey: '', phone: {} };
    subscription.value = { options: { applicationServerKey: null } } as never;
    show([]);
    start();
    await later();
    // Elsewhere: the push tells it, the page nothing
    show([item('a', 'p1')]);
    await later();
    expect(showNotification).not.toHaveBeenCalled();
    // Open and left alone: the worker holds its push back, except Safari's
    focus.mockReturnValue(true);
    show([item('a', 'p1'), item('b', 'p1'), item('c', 'p2')]);
    await later();
    if (name === 'Safari') expect(showNotification).not.toHaveBeenCalled();
    else {
      // With the tag the office gives its push, so one replaces the other
      expect(showNotification.mock.calls).toEqual([
        ['AI.Office', expect.objectContaining({ body: 'About b, and 1 more', tag: 'b', data: { projectId: undefined } })],
      ]);
    }
    subscription.value = null;
    phone.value = undefined;
    focus.mockRestore();
  });

  it('tells nothing in a way that is off, and still counts', async () => {
    show([], { popup: false });
    start();
    show([item('a')], { popup: false });
    await later();
    expect(Popup.shown).toEqual([]);
    expect(document.title).toBe('(1) AI.Office');
  });

  it('counts a kind on none, and tells nothing of it', async () => {
    show([]);
    const kinds = { ...data.value!.kinds, approvals: false };
    const now = (items: object[]) => void (data.value = { ...data.value!, kinds, items } as never);
    now([]);
    start();
    now([item('a')]);
    await later();
    expect(Popup.shown).toEqual([]);
    expect(document.title).toBe('(1) AI.Office');
  });

  it('pops up only what its kind pops up', async () => {
    show([]);
    const choices = { ...data.value!.kinds, approvals: 'popup', budgets: 'sound' };
    const now = (items: object[]) => void (data.value = { ...data.value!, choices, items } as never);
    now([]);
    start();
    now([{ ...item('a'), kind: 'budgets' }, item('b')]);
    await later();
    expect(Popup.shown.map(p => p.options.body)).toEqual(['About b']);
  });
});

it('has one tab tell it, and tells it again when it comes back much later', async () => {
  expect(await claim([{ id: 'a' }, { id: 'b' }])).toHaveLength(2);
  expect(await claim([{ id: 'b' }, { id: 'c' }])).toEqual([{ id: 'c' }]);
  vi.advanceTimersByTime(61_000);
  expect(await claim([{ id: 'b' }])).toHaveLength(1);
  localStorage.setItem('aio.notified', 'null');
  expect(await claim([{ id: 'z' }])).toHaveLength(1);
});

it('says why no popup comes', async () => {
  Popup.permission = 'default';
  readPopupState();
  expect(popupState.value).toBe('ask');
  expect((await showPopup('x', { silent: true })).ok).toBe(false);
  await allowPopups();
  expect(popupState.value).toBe('granted');
  expect((await showPopup('x', { silent: true })).ok).toBe(true);

  Popup.permission = 'denied';
  expect(await showPopup('x', { silent: true })).toMatchObject({ ok: false, why: expect.stringContaining('blocks') });
  vi.stubGlobal('isSecureContext', false);
  expect(await showPopup('x', { silent: true })).toMatchObject({ ok: false, why: expect.stringContaining('https') });
  vi.stubGlobal('isSecureContext', true);
});

it('shows it through the service worker where a page may not', async () => {
  android();
  readPopupState();
  expect(popupState.value).toBe('granted');
  expect(await showPopup('News', { silent: true, tag: 't', projectId: 'p1' })).toMatchObject({ ok: true });
  expect(showNotification).toHaveBeenCalledWith('AI.Office', {
    body: 'News',
    silent: true,
    tag: 't',
    data: { projectId: 'p1' },
    icon: '/icons/app-192.png',
    badge: '/icons/badge-96.png',
  });
});

it('asks for the permission there too', async () => {
  android();
  NoConstructor.permission = 'default';
  await allowPopups();
  expect(NoConstructor.requestPermission).toHaveBeenCalled();
  expect(popupState.value).toBe('granted');
});

it('says what to do where the worker can not show it either', async () => {
  for (const registration of [null, { showNotification }]) {
    android(registration as never);
    expect(await showPopup('x', { silent: true })).toMatchObject({ ok: false, why: expect.stringContaining('service worker') });
  }
  android({ active: {}, showNotification: () => Promise.reject(new TypeError('no')) });
  expect(await showPopup('x', { silent: true })).toMatchObject({ ok: false, why: expect.stringContaining('refused') });
  NoConstructor.permission = 'denied';
  expect(await showPopup('x', { silent: true })).toMatchObject({ ok: false, why: expect.stringContaining('blocks') });
});

it('on all, keeps the phone silent where the page made the sound, and says when one half fails', async () => {
  const node = { connect: (to: object) => to, frequency: {}, gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, start: vi.fn(), stop: vi.fn() };
  let state = 'running';
  vi.stubGlobal('AudioContext', class {
    get state() { return state; }
    currentTime = 0;
    destination = node;
    resume = () => Promise.resolve();
    createOscillator = () => node;
    createGain = () => node;
  });
  android();
  expect(await tell('x', { popup: true, sound: true })).toMatchObject({ popup: { ok: true }, sound: { ok: true } });
  expect(showNotification).toHaveBeenLastCalledWith('AI.Office', expect.objectContaining({ silent: true }));
  // No sound from the page: the phone's own
  state = 'suspended';
  expect(await tell('x', { popup: true, sound: true })).toMatchObject({ popup: { ok: true }, sound: { ok: false } });
  expect(showNotification).toHaveBeenLastCalledWith('AI.Office', expect.objectContaining({ silent: false }));
  android({});
  expect(await tell('x', { popup: true, sound: true })).toMatchObject({ popup: { ok: false } });
});

it('says so when the browser makes no sound', async () => {
  vi.stubGlobal('AudioContext', class { state = 'suspended'; resume = () => new Promise(() => undefined); });
  const played = playSound();
  await vi.advanceTimersByTimeAsync(600);
  expect(await played).toMatchObject({ ok: false });
});

