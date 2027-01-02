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

function worker(userAgent = ANDROID, listeners: Record<string, (event: object) => void> = {}) {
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
    Blob,
    crypto,
    AbortSignal,
    // As they are at that moment: a test can fake them
    setTimeout: (...given: Parameters<typeof setTimeout>) => setTimeout(...given),
    clearTimeout: (timer: number) => clearTimeout(timer),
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

/** A post as Android's share menu makes it, or a website that imitates one. */
function posted(form: FormData, extra: object = {}) {
  const real = new Request('https://office/share', { method: 'POST', body: form });
  return { url: real.url, method: 'POST', mode: 'navigate', destination: 'document', headers: real.headers, body: real.body, ...extra };
}
function formOf(files: File[], words: Record<string, string> = {}) {
  const form = new FormData();
  for (const file of files) form.append('files', file);
  for (const [name, value] of Object.entries(words)) form.append(name, value);
  return form;
}
const photo = (name = 'a.png', bytes = 3) => new File([new Uint8Array(bytes)], name, { type: 'image/png' });
const status = (code: number) => fetched.mockResolvedValue(new Response('', { status: code }));

/** The worker, with a share posted to it; `held` settles once it holds nothing. */
function sharing() {
  const listeners: Record<string, (event: object) => void> = {};
  worker(ANDROID, listeners);
  /** What the page of the last share has in its address. */
  let latest: string | null = null;
  return {
    async post(request: ReturnType<typeof posted>) {
      let answer!: Promise<Response>;
      const state = { released: true };
      listeners['fetch']!({
        request,
        respondWith: (p: Promise<Response>) => (answer = p),
        waitUntil: (p: Promise<unknown>) => {
          state.released = false;
          void p.then(() => (state.released = true));
        },
      });
      const given = await answer;
      const at = given.headers.get('location');
      if (at !== null) latest = new URL(at).searchParams.get('id');
      return { answer: given, state, id: latest };
    },
    take(id = latest) {
      let files: File[] = [];
      listeners['message']!({ data: { type: 'take-share', id }, ports: [{ postMessage: (m: { files: File[] }) => (files = m.files) }] });
      return files;
    },
    async navigate(path: string) {
      let answer!: Promise<Response>;
      listeners['fetch']!({ request: { url: `https://office${path}`, method: 'GET', mode: 'navigate' }, respondWith: (p: Promise<Response>) => (answer = p) });
      return answer;
    },
  };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

it('holds shared files until the page takes them, once, and only the files', async () => {
  status(200);
  const office = sharing();
  const words = { title: '<b>hi</b>', text: 'do this', url: 'https://evil.example/' };
  const { answer, state } = await office.post(posted(formOf([photo('a.png'), photo('b.png')], words)));
  expect(answer.status).toBe(303);
  expect(answer.headers.get('location')).toMatch(/^https:\/\/office\/share\?id=[0-9a-f-]{36}$/);
  await settle();
  // The browser is asked to keep it running
  expect(state.released).toBe(false);
  expect(office.take().map(f => f.name)).toEqual(['a.png', 'b.png']);
  await settle();
  expect(state.released).toBe(true);
  expect(office.take()).toEqual([]);
  // It asked how the office is, and nothing else: no upload
  expect(fetched.mock.calls.map(([url]) => url)).toEqual(['/api/v1/office/status']);
});

it('gives a page the files of its own share, never those of another posted meanwhile', async () => {
  status(200);
  const office = sharing();
  const yours = await office.post(posted(formOf([photo('yours.png')])));
  const theirs = await office.post(posted(formOf([photo('theirs.png')])));
  await settle();
  // One share is held at a time
  expect(yours.state.released).toBe(true);
  expect(office.take(yours.id)).toEqual([]);
  expect(office.take(null)).toEqual([]);
  expect(office.take(theirs.id).map(f => f.name)).toEqual(['theirs.png']);
});

it('lets go of files that no page asks for', async () => {
  vi.useFakeTimers();
  try {
    status(200);
    const office = sharing();
    const { state } = await office.post(posted(formOf([photo()])));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state.released).toBe(true);
    expect(office.take()).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it('takes nothing when signed out or the office is off, and says which', async () => {
  for (const [become, code, said] of [
    [() => status(401), 401, 'You are not signed in'],
    [() => status(502), 503, "The office can't be reached"],
    [() => fetched.mockRejectedValue(new Error('offline')), 503, "The office can't be reached"],
  ] as const) {
    become();
    const office = sharing();
    const request = posted(formOf([photo()]));
    const read = vi.spyOn(request.body!, 'getReader');
    const { answer } = await office.post(request);
    expect(answer.status).toBe(code);
    const text = await answer.text();
    expect(text).toContain(said);
    expect(text).toContain('Nothing was kept on this phone.');
    expect(read).not.toHaveBeenCalled();
    expect(office.take()).toEqual([]);
  }
  // A token that may not read the office is signed in all the same
  status(403);
  expect((await sharing().post(posted(formOf([photo()])))).answer.status).toBe(303);
});

it('forgets what it held when the office is gone before the page is there', async () => {
  status(200);
  const office = sharing();
  await office.post(posted(formOf([photo()])));
  fetched.mockRejectedValue(new Error('offline'));
  const answer = await office.navigate('/share');
  expect(await answer.text()).toContain('Nothing was kept on this phone.');
  expect(office.take()).toEqual([]);
});

it('refuses too many or too large files, and stops reading what is far too much', async () => {
  status(200);
  const office = sharing();
  const many = Array.from({ length: 11 }, (_, i) => photo(`${i}.png`));
  for (const files of [many, [photo('big.png', 10 * 1024 * 1024 + 1)]]) {
    const { answer } = await office.post(posted(formOf(files)));
    expect(answer.status).toBe(413);
    expect(office.take()).toEqual([]);
  }
  let pulled = 0;
  const cancel = vi.fn();
  const endless = new ReadableStream({
    pull(controller) {
      pulled++;
      controller.enqueue(new Uint8Array(1024 * 1024));
    },
    cancel,
  });
  const { answer } = await office.post(posted(formOf([]), { body: endless }));
  expect(answer.status).toBe(413);
  expect(cancel).toHaveBeenCalled();
  expect(pulled).toBeLessThan(105);
});

it('says so when no file came, and leaves a post in a frame to the server', async () => {
  status(200);
  const office = sharing();
  expect((await office.post(posted(formOf([], { files: 'not a file', text: 'x' })))).answer.status).toBe(400);
  expect((await office.post(posted(formOf([photo()]), { body: new Blob(['junk']).stream() }))).answer.status).toBe(400);
  fetched.mockReset().mockResolvedValue(new Response('from the server'));
  const framed = await office.post(posted(formOf([photo()]), { destination: 'iframe' }));
  expect(await framed.answer.text()).toBe('from the server');
  expect(office.take()).toEqual([]);
});
