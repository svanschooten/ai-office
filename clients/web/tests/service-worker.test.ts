// @vitest-environment node
/** public/sw.js, as the browser runs it: with its own globals. */
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { beforeEach, expect, it, vi } from 'vitest';

const script = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36';
const LAPTOP = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

const page = (focused: boolean, url = 'https://office/inbox') => ({ focused, url, focus: vi.fn(), postMessage: vi.fn() });
let pages: ReturnType<typeof page>[];
const shown = vi.fn();
const openWindow = vi.fn();
const fetched = vi.fn();
const subscribe = vi.fn();

function worker(userAgent = ANDROID) {
  const listeners: Record<string, (event: object) => void> = {};
  runInNewContext(script, {
    self: {
      addEventListener: (type: string, listener: (event: object) => void) => (listeners[type] = listener),
      clients: { matchAll: () => Promise.resolve(pages), openWindow },
      registration: { showNotification: shown, pushManager: { subscribe } },
    },
    navigator: { userAgent },
    fetch: fetched,
    Response,
    URL,
  });
  return async (type: string, event: object = {}) => {
    let done: unknown;
    let answer: unknown;
    listeners[type]!({ ...event, waitUntil: (p: unknown) => (done = p), respondWith: (p: unknown) => (answer = p) });
    await done;
    return answer as Promise<Response> | undefined;
  };
}
const data = (value: object) => ({ data: { json: () => value } });

beforeEach(() => {
  pages = [];
  vi.resetAllMocks();
});

it('shows what the office sends, and leaves it to a page that has the focus', async () => {
  const send = worker();
  await send('push', data({ text: 'A plan waits', projectId: 'p1', tag: 'plan-p1' }));
  expect(shown).toHaveBeenCalledWith('AI.Office', expect.objectContaining({ body: 'A plan waits', tag: 'plan-p1' }));
  pages = [page(false)];
  await send('push', data({ text: 'Another', tag: 'x' }));
  expect(shown).toHaveBeenCalledTimes(2);
  pages = [page(false), page(true)];
  await send('push', data({ text: 'Seen', tag: 'y' }));
  expect(shown).toHaveBeenCalledTimes(2);
  await send('push', data({ text: 'Test', tag: 'test', test: true }));
  expect(shown).toHaveBeenCalledTimes(3);
});

it('always shows one on an iPhone, which else takes the permission away', async () => {
  pages = [page(true)];
  await worker(IPHONE)('push', data({ text: 'Seen', tag: 'y' }));
  await worker(IPHONE)('push', { data: null });
  expect(shown).toHaveBeenCalledTimes(2);
});

it('opens the right page: one that is there, or a new one', async () => {
  const click = (projectId?: string) => ({ notification: { close: vi.fn(), data: { projectId } } });
  const send = worker(LAPTOP);
  await send('notificationclick', click('a/b'));
  expect(openWindow).toHaveBeenLastCalledWith('/projects/a%2Fb');
  pages = [page(false, 'https://office/sign-in?next=/')];
  await send('notificationclick', click());
  expect(openWindow).toHaveBeenLastCalledWith('/inbox');
  pages = [page(false, 'https://office/office')];
  await send('notificationclick', click('p1'));
  expect(pages[0]!.focus).toHaveBeenCalled();
  expect(pages[0]!.postMessage).toHaveBeenCalledWith({ type: 'open-notification', projectId: 'p1' });
  expect(openWindow).toHaveBeenCalledTimes(2);
});

it('opens the app on Android, not a tab that was left open', async () => {
  const click = { notification: { close: vi.fn(), data: { projectId: 'p1' } } };
  const send = worker(ANDROID);
  pages = [page(false)];
  await send('notificationclick', click);
  expect(pages[0]!.focus).not.toHaveBeenCalled();
  expect(openWindow).toHaveBeenLastCalledWith('/projects/p1');
  pages = [page(false), page(true)];
  await send('notificationclick', click);
  expect(pages[1]!.postMessage).toHaveBeenCalledWith({ type: 'open-notification', projectId: 'p1' });
  expect(openWindow).toHaveBeenCalledTimes(1);
});

it('takes pages from the office each time, and says when that can not be reached', async () => {
  const ask = worker();
  const at = (path: string, mode = 'navigate') => ({ request: { url: `https://office${path}`, mode } });
  fetched.mockResolvedValue(new Response('now'));
  expect(await (await ask('fetch', at('/projects')))!.text()).toBe('now');
  for (const fail of [() => fetched.mockRejectedValue(new Error('offline')), () => fetched.mockResolvedValue(new Response('', { status: 502 }))]) {
    fail();
    const answer = await (await ask('fetch', at('/projects')))!;
    expect(answer.status).toBe(503);
    expect(await answer.text()).toContain("The office can't be reached");
  }
  // Not for it: the browser does those itself
  expect(await ask('fetch', at('/assets/index.js', 'no-cors'))).toBeUndefined();
  expect(await ask('fetch', at('/api/v1/projects/p/files/x'))).toBeUndefined();
  expect(script).not.toMatch(/caches|indexedDB/);
});

it('tells the office when the browser gets another address', async () => {
  const next = { toJSON: () => ({ endpoint: 'https://new', keys: { p256dh: 'a', auth: 'b' } }) };
  subscribe.mockResolvedValue(next);
  await worker()('pushsubscriptionchange', { oldSubscription: { options: { applicationServerKey: 'key' } } });
  expect(subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: 'key' });
  expect(fetched).toHaveBeenCalledWith('/api/v1/notifications/phone', expect.objectContaining({ method: 'PUT' }));
  fetched.mockClear();
  await worker()('pushsubscriptionchange', {});
  expect(fetched).not.toHaveBeenCalled();
});
