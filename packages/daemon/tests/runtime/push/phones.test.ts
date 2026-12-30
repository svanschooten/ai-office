/** Phones that are told while the web UI is closed: who, of what, and until when. */
import { createECDH, randomBytes } from 'crypto';
import type { AddressInfo } from 'net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Notification } from '@svanschooten/ai-office-core/notifications';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { SCOPES } from '@svanschooten/ai-office-core/auth';
import { HttpServer } from '../../../src/api/http-server';
import { Phones, type PushPost } from '../../../src/runtime/push/phones';
import { pushPost } from '../../../src/tools/push-post';
import { bearer, testAuth } from '../../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../../tests/helpers/api-deps';
import { eventually } from '../../../../../tests/helpers/eventually';

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/SECRET-1';
const newKeys = () => {
  const pair = createECDH('prime256v1');
  return {
    p256dh: pair.generateKeys().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
};
const item = (
  id: string,
  projectId?: string,
  kind = 'approvals'
): Notification =>
  ({
    id,
    kind,
    text: `${id} waits`,
    projectId,
    createdAt: '2026-01-01',
  }) as Notification;

let access: Awaited<ReturnType<typeof testAuth>>;
let phones: Phones;
let server: HttpServer;
let url: string;
let items: Notification[];
let kinds: Record<string, boolean>;
let key: string | undefined;
let post: ReturnType<typeof vi.fn<PushPost>>;

beforeEach(async () => {
  access = await testAuth();
  items = [item('old')];
  kinds = { approvals: true, other: false };
  key = undefined;
  post = vi.fn<PushPost>().mockResolvedValue(201);
  phones = new Phones({
    store: access.database.phones,
    secrets: {
      webPushKey: () => key,
      setWebPushKey: made => void (key = made),
    },
    sessions: access.auth.sessions,
    tokens: access.auth.tokens,
    read: async () => ({
      kinds: kinds as never,
      items: items.filter(i => kinds[i.kind]),
    }),
    post,
    gatherMs: 5,
    retryMs: [60, 60],
  });
  server = new HttpServer(
    testApiDeps({
      auth: access.auth,
      phones,
      eventLog: access.database.events,
    }),
    { port: 0 }
  );
  await server.listen();
  const listening = (server as any).server;
  url = `http://127.0.0.1:${(listening.address() as AddressInfo).port}/api/v1`;
});
afterEach(async () => {
  phones.close();
  await server.close(0);
  await access.database.close();
  vi.restoreAllMocks();
});

const call = async (
  headers: Record<string, string>,
  method: string,
  path: string,
  body?: unknown
) => {
  const response = await fetch(`${url}${path}`, {
    method,
    headers: {
      ...headers,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: (await response.json()) as any };
};

/** A browser that is signed in, with a token of its own. */
async function browser(input: { scopes?: any; projects?: string[] } = {}) {
  const token = await access.auth.tokens.create({
    name: 'phone',
    scopes: SCOPES,
    ...input,
  });
  const session = await access.auth.sessions.start(token.id, {
    client: 'Mozilla/5.0 (Linux; Android 10; K) Chrome/140.0 Mobile',
    remember: true,
  });
  const headers = {
    cookie: `aio_session=${session.secret}`,
    'x-requested-with': 'test',
  };
  return {
    token,
    session,
    ask: (method: string, path: string, body?: unknown) =>
      call(headers, method, path, body),
    turnOn: (endpoint = ENDPOINT, keys = newKeys()) =>
      call(headers, 'PUT', '/notifications/phone', { endpoint, keys }),
  };
}
const admin = async (method: string, path: string) =>
  call(bearer(await access.token()), method, path);

/** Something new to tell, that was looked at. */
async function news(...more: Notification[]) {
  items = [...items, ...more];
  await phones.look();
  // Sending is not waited for
  await new Promise(resolve => setTimeout(resolve, 5));
}

it('is turned on by a browser for itself, and tells what is new from then on', async () => {
  const phone = await browser();
  const before = await phone.ask('GET', '/notifications/phone');
  expect(before.body).toEqual({
    publicKey: expect.stringMatching(/^B[\w-]{86}$/),
  });
  expect((await phone.turnOn()).status).toBe(200);
  const { body } = await phone.ask('GET', '/notifications/phone');
  expect(body.publicKey).toBe(before.body.publicKey);
  expect(key).toMatch(/^[\w-]{43}$/);
  expect(JSON.stringify(body)).not.toContain(key);
  expect(body.phone).toMatchObject({
    browser: 'Chrome on Android',
    current: true,
    remembered: true,
  });

  await news();
  expect(post).not.toHaveBeenCalled();
  await news(item('plan', 'p1'));
  await news();
  expect(post).toHaveBeenCalledTimes(1);
  const [to, headers, sent] = post.mock.calls[0]!;
  expect(to).toBe(ENDPOINT);
  expect(headers).toMatchObject({
    'Content-Encoding': 'aes128gcm',
    TTL: '86400',
  });
  expect(headers['Authorization']).toContain(`k=${body.publicKey}`);
  expect(sent.toString('latin1')).not.toContain('waits');
});

it('looks when something happens, and not at every turn', async () => {
  await (await browser()).turnOn();
  items.push(item('new'));
  phones.happened('turn.finished');
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(post).not.toHaveBeenCalled();
  phones.happened('inbox.added');
  phones.happened('message.sent');
  await eventually(() => expect(post).toHaveBeenCalledTimes(1));
});

it('leaves out kinds that are off, and what waited when one is turned on', async () => {
  await (await browser()).turnOn();
  await news(item('quiet', undefined, 'other'));
  kinds['other'] = true;
  await news();
  expect(post).not.toHaveBeenCalled();
  await news(item('loud', undefined, 'other'));
  expect(post).toHaveBeenCalledTimes(1);
});

it('tells a token that is limited to projects of those only', async () => {
  await (await browser({ projects: ['p1'] })).turnOn();
  await news(item('a', 'p2'), item('b'));
  expect(post).not.toHaveBeenCalled();
  await news(item('c', 'p1'));
  expect(post).toHaveBeenCalledTimes(1);
});

it('takes the address of a known push service only, and real keys', async () => {
  const phone = await browser();
  for (const endpoint of [
    'http://fcm.googleapis.com/x',
    'https://fcm.googleapis.com:8443/x',
    'https://me:you@fcm.googleapis.com/x',
    'https://fcm.googleapis.com.evil.example/x',
    'https://www.google.com/x',
    'https://evilpush.apple.com/x',
    'https://192.168.1.1/x',
    'https://localhost/x',
    'nonsense',
  ]) {
    expect([endpoint, (await phone.turnOn(endpoint)).status]).toEqual([
      endpoint,
      400,
    ]);
  }
  expect(
    (await phone.turnOn(ENDPOINT, { p256dh: 'AAAA', auth: 'AAAA' })).status
  ).toBe(400);
  for (const host of [
    'jmt17.google.com',
    'updates.push.services.mozilla.com',
    'web.push.apple.com',
    'wns2-by3p.notify.windows.com',
  ]) {
    expect((await phone.turnOn(`https://${host}/x`)).status).toBe(200);
  }
  // Each in place of the one before
  expect(await phones.list()).toHaveLength(1);
  // The sending checks it by itself as well
  await expect(
    pushPost('https://localhost/x', {}, Buffer.alloc(0))
  ).rejects.toThrow('allowlist');
});

it('ends with the sign-in: signed out here or elsewhere, or its token withdrawn', async () => {
  const ends: ((b: Awaited<ReturnType<typeof browser>>) => Promise<unknown>)[] =
    [
      b => b.ask('DELETE', '/auth/session'),
      b => admin('DELETE', `/auth/sessions/${b.session.id}`),
      b => admin('DELETE', `/tokens/${b.token.id}`),
    ];
  for (const [i, end] of ends.entries()) {
    const phone = await browser();
    await phone.turnOn();
    expect((await end(phone)).valueOf()).toMatchObject({ status: 200 });
    await news(item(`after-${i}`));
    expect(post).not.toHaveBeenCalled();
    expect(await access.database.phones.list()).toEqual([]);
  }
});

it('forgets one that its push service no longer knows, and never logs its address', async () => {
  const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  for (const status of [404, 410]) {
    await (await browser()).turnOn();
    post.mockResolvedValue(status);
    await news(item(`gone-${status}`));
    expect(await access.database.phones.list()).toEqual([]);
  }
  expect(post).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(warn.mock.calls)).toContain('no longer knows');
  expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET');
});

it('tries again when the push service can not be reached, not when it refuses', async () => {
  const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  await (await browser()).turnOn();
  post
    .mockRejectedValueOnce(new Error(`no way to ${ENDPOINT}`))
    .mockResolvedValueOnce(503);
  await news(item('one'));
  await eventually(() => expect(post).toHaveBeenCalledTimes(3));
  expect(warn).not.toHaveBeenCalled();
  post.mockResolvedValue(403);
  await news(item('two'));
  await new Promise(resolve => setTimeout(resolve, 150));
  expect(post).toHaveBeenCalledTimes(4);
  expect(await phones.list()).toHaveLength(1);
});

it('gives up on trying again once it is signed out, or the office stops', async () => {
  post.mockResolvedValue(503);
  const phone = await browser();
  await phone.turnOn();
  await news(item('one'));
  await admin('DELETE', `/auth/sessions/${phone.session.id}`);
  await new Promise(resolve => setTimeout(resolve, 200));
  expect(post).toHaveBeenCalledTimes(1);

  await (await browser()).turnOn();
  await news(item('two'));
  phones.close();
  await new Promise(resolve => setTimeout(resolve, 200));
  expect(post).toHaveBeenCalledTimes(2);
});

it('is listed, tested and removed by an admin, and the address is never shown', async () => {
  const phone = await browser({ scopes: ['read'] });
  await phone.turnOn();
  expect((await phone.ask('POST', '/notifications/phone/test')).body).toEqual({
    sent: true,
  });
  expect((await phone.ask('GET', '/notifications/phones')).status).toBe(403);

  const listed = await admin('GET', '/notifications/phones');
  expect(listed.body.items).toMatchObject([
    { browser: 'Chrome on Android', token: 'phone', current: false },
  ]);
  expect(JSON.stringify(listed.body)).not.toContain('SECRET');
  const { id } = listed.body.items[0];
  post.mockResolvedValue(403);
  expect(
    (await admin('POST', `/notifications/phones/${id}/test`)).body
  ).toMatchObject({
    sent: false,
    why: expect.stringContaining('fcm.googleapis.com refused it (HTTP 403)'),
  });
  expect((await admin('DELETE', `/notifications/phones/${id}`)).status).toBe(
    200
  );
  expect((await admin('DELETE', `/notifications/phones/${id}`)).status).toBe(
    404
  );
  expect((await phone.ask('POST', '/notifications/phone/test')).status).toBe(
    404
  );
});

it('is only for a browser that is signed in', async () => {
  expect((await admin('GET', '/notifications/phone')).status).toBe(403);
});
