import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { HttpServer } from '../../src/api/http-server';
import { allRoutes } from '../../src/api/openapi';
import { ApiClient } from '@svanschooten/ai-office-cli/api/client';
import { FailureLimiter } from '../../src/api/auth/failures';
import { Authenticator } from '../../src/api/auth/authenticator';
import { Grants, MAX_GRANTS_PER_TOKEN } from '../../src/api/auth/grants';
import { MAX_SESSIONS_PER_TOKEN, Sessions } from '../../src/api/auth/sessions';
import { browserName } from '../../src/api/auth/browser-name';
import { TokenService } from '../../src/api/auth/tokens';
import { expiryOf } from '@svanschooten/ai-office-cli/commands/token';
import { BackendsStore } from '@svanschooten/ai-office-core/config/backends';
import { SCOPES } from '@svanschooten/ai-office-core/auth';
import { readCredentials } from '@svanschooten/ai-office-core/credentials';
import { OfficeDatabase } from '../../src/store/office-database';
import { bearer } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';

describe('authentication', () => {
  let home: string;
  let database: OfficeDatabase;
  let tokens: TokenService;
  let auth: Authenticator;
  let server: HttpServer;
  let url: string;
  let port: number;
  let time: number;

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-auth-'));
    database = new OfficeDatabase(':memory:');
    await database.initializeSchema();
    time = Date.parse('2026-01-01T00:00:00.000Z');
    tokens = new TokenService(database.apiTokens, () => time);
    auth = newAuth();
    server = new HttpServer(
      testApiDeps({
        auth,
        daemon: { stop: async () => undefined },
        office: {} as never,
        ceo: { inbox: { listInbox: async () => [] } } as never,
        backends: new BackendsStore({ backends: {} }),
        eventLog: database.events,
      }),
      { port: 0, socketPath: path.join(home, 'office.sock') }
    );
    server.listen();
    const listening = (server as any).server;
    await new Promise(r => listening.once('listening', r));
    port = (listening.address() as AddressInfo).port;
    url = `http://127.0.0.1:${port}/api/v1`;
  });

  afterEach(async () => {
    await server.close(0);
    await database.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  /** As a daemon has it that just started. */
  const newAuth = () =>
    new Authenticator(
      tokens,
      new Sessions(database.authSessions, () => time),
      () => time
    );
  /** What a browser sends that was given this cookie. */
  const browserOf = (login: Response) => ({
    cookie: login.headers.get('set-cookie')!.split(';')[0]!,
    'x-requested-with': 'fetch',
  });
  const get = (route: string, headers: Record<string, string> = {}) =>
    fetch(`${url}${route}`, {
      headers: { accept: 'application/json', ...headers },
    });
  const post = (route: string, headers = {}, body?: unknown) =>
    fetch(`${url}${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const newToken = () => tokens.create({ name: 't', scopes: SCOPES });

  it('answers 401 on every route but health and the session', async () => {
    const open: string[] = [];
    for (const route of allRoutes()) {
      const response = await fetch(
        `${url}${route.path.replace(/:\w+/g, 'x')}`,
        { method: route.method.toUpperCase() }
      );
      if (route.access === 'public') {
        open.push(`${route.method} ${route.path}`);
      } else {
        expect([route.path, response.status]).toEqual([route.path, 401]);
        // Only wrong credentials count against the caller
        expect((await response.json()).error.code).toBe('unauthorized');
      }
    }
    expect(open).toEqual(['get /health', 'post /auth/session']);
    expect((await get('/health')).status).toBe(200);
    expect((await post('/auth/session')).status).toBe(401);
  });

  it('refuses before reading the body', async () => {
    const response = await fetch(`${url}/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    });
    expect(response.status).toBe(401);
  });

  it('accepts a bearer token, and nothing else', async () => {
    const { secret } = await newToken();
    expect(secret).toMatch(/^aio_[\w-]{43}$/);
    expect((await get('/inbox', bearer(secret))).status).toBe(200);
    expect((await get('/inbox', bearer(`${secret}x`))).status).toBe(401);
    expect(
      (await get('/inbox', { Authorization: `Basic ${secret}` })).status
    ).toBe(401);
  });

  it('stores only a hash of a token', async () => {
    const { secret } = await newToken();
    const rows = await database.apiTokens.list();
    expect(JSON.stringify(rows)).not.toContain(secret.slice(4));
  });

  it('stops a revoked or expired token at once', async () => {
    const admin = bearer((await newToken()).secret);
    const created = await post('/tokens', admin, {
      name: 'dashboard',
      scopes: ['read'],
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    expect(created.status).toBe(201);
    const { id, token } = await created.json();
    expect((await get('/inbox', bearer(token))).status).toBe(200);

    const listed = await (await get('/tokens', admin)).text();
    expect(listed).toContain('dashboard');
    expect(listed).not.toContain(token);
    expect(listed).not.toContain('hash');

    const revoke = () =>
      fetch(`${url}/tokens/${id}`, { method: 'DELETE', headers: admin });
    expect((await revoke()).status).toBe(200);
    expect((await get('/inbox', bearer(token))).status).toBe(401);
    expect((await revoke()).status).toBe(404);

    const short = await tokens.create({
      name: 's',
      scopes: ['read'],
      expiresAt: new Date(time + 1000).toISOString(),
    });
    expect((await get('/inbox', bearer(short.secret))).status).toBe(200);
    time += 2000;
    expect((await get('/inbox', bearer(short.secret))).status).toBe(401);
  });

  it('takes a session cookie only with X-Requested-With', async () => {
    const { id, secret } = await newToken();
    const login = await post('/auth/session', {}, { token: secret });
    expect(login.status).toBe(201);
    const cookie = login.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly; Secure; SameSite=Strict/);
    const session = { cookie: cookie.split(';')[0]! };
    const browser = { ...session, 'x-requested-with': 'fetch' };

    expect((await get('/inbox', session)).status).toBe(401);
    expect((await get('/inbox', browser)).status).toBe(200);

    // The session ends with its token
    await tokens.revoke(id);
    expect((await get('/inbox', browser)).status).toBe(401);
  });

  it('ends a session on logout', async () => {
    const { secret } = await newToken();
    const login = await post('/auth/session', bearer(secret));
    const browser = {
      cookie: login.headers.get('set-cookie')!.split(';')[0]!,
      'x-requested-with': 'fetch',
    };
    const logout = await fetch(`${url}/auth/session`, {
      method: 'DELETE',
      headers: browser,
    });
    expect(logout.status).toBe(200);
    expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await get('/inbox', browser)).status).toBe(401);
  });

  it('lets a stream ticket be used once, within 30 seconds', async () => {
    const { secret } = await newToken();
    const ticket = async () => {
      const response = await post('/auth/stream-ticket', bearer(secret));
      return ((await response.json()) as { ticket: string }).ticket;
    };

    const once = await ticket();
    expect((await get(`/events?ticket=${once}`)).status).toBe(200);
    expect((await get(`/events?ticket=${once}`)).status).toBe(401);

    const late = await ticket();
    time += 31_000;
    expect((await get(`/events?ticket=${late}`)).status).toBe(401);

    // Streams only
    expect((await get(`/inbox?ticket=${await ticket()}`)).status).toBe(401);
  });

  describe('a sign-in link', () => {
    const link = async (secret: string) => {
      const response = await post('/auth/sign-in-link', bearer(secret));
      expect(response.status).toBe(201);
      return (await response.json()) as { code: string; expiresIn: number };
    };
    const redeem = (code: string) => post('/auth/session', {}, { code });

    it('signs a browser in once, with the rights of its token', async () => {
      const { id, secret } = await tokens.create({
        name: 'laptop',
        scopes: ['interact'],
      });
      const { code, expiresIn } = await link(secret);
      expect(expiresIn).toBe(60);
      expect(secret).not.toContain(code);

      const login = await redeem(code);
      expect(login.status).toBe(201);
      expect(await login.json()).toMatchObject({
        name: 'laptop',
        scopes: ['interact'],
      });
      const browser = {
        cookie: login.headers.get('set-cookie')!.split(';')[0]!,
        'x-requested-with': 'fetch',
      };
      expect((await get('/inbox', browser)).status).toBe(403);
      expect((await redeem(code)).status).toBe(401);
      // It is no credential in itself
      expect((await get('/inbox', bearer(code))).status).toBe(401);

      // Nor can a session make itself another
      expect((await post('/auth/sign-in-link', browser)).status).toBe(403);

      await tokens.revoke(id);
      expect((await get('/inbox', browser)).status).toBe(401);
    });

    it('keeps to the projects of a limited token', async () => {
      const { secret } = await tokens.create({
        name: 'one project',
        scopes: SCOPES,
        projects: ['p-1'],
      });
      const login = await redeem((await link(secret)).code);
      const browser = {
        cookie: login.headers.get('set-cookie')!.split(';')[0]!,
        'x-requested-with': 'fetch',
      };
      expect((await get('/tokens', browser)).status).toBe(403);
    });

    it('signs in only one of two who use it at the same time', async () => {
      const { code } = await link((await newToken()).secret);
      const answers = await Promise.all([redeem(code), redeem(code)]);
      expect(answers.map(a => a.status).sort()).toEqual([201, 401]);
    });

    it('works for a minute, and ends with its token', async () => {
      const { id, secret } = await newToken();
      const late = await link(secret);
      time += 61_000;
      expect((await redeem(late.code)).status).toBe(401);

      const revoked = await link(secret);
      await tokens.revoke(id);
      expect((await redeem(revoked.code)).status).toBe(401);
    });

    it('counts wrong codes, and takes no token beside one', async () => {
      const { secret } = await newToken();
      const { code } = await link(secret);
      const both = await post('/auth/session', {}, { code, token: secret });
      expect(both.status).toBe(400);
      for (let i = 0; i < 20; i++) {
        expect((await redeem('wrong')).status).toBe(401);
      }
      expect((await redeem('wrong')).status).toBe(429);
    });

    it('is not for the local socket, which has no token', async () => {
      const client = new ApiClient({
        socketPath: path.join(home, 'office.sock'),
      });
      await expect(client.postAuthSignInLink({})).rejects.toMatchObject({
        status: 403,
      });
    });
  });

  it('slows down guessing', async () => {
    const { secret } = await newToken();
    for (let i = 0; i < 20; i++) {
      expect((await get('/inbox', bearer('aio_wrong'))).status).toBe(401);
    }
    expect((await get('/inbox', bearer('aio_wrong'))).status).toBe(429);
    // Not seen before: as likely a guess as any
    expect((await get('/inbox', bearer(secret))).status).toBe(429);
    time += 61_000;
    expect((await get('/inbox', bearer(secret))).status).toBe(200);
  });

  it('does not shut out a known credential with a guesser', async () => {
    const { secret } = await newToken();
    expect((await get('/inbox', bearer(secret))).status).toBe(200);
    for (let i = 0; i < 20; i++) {
      expect((await get('/inbox', bearer('aio_wrong'))).status).toBe(401);
    }
    expect((await get('/inbox', bearer('aio_wrong'))).status).toBe(429);
    expect((await get('/inbox', bearer(secret))).status).toBe(200);

    // Once revoked, it is a failure like any other
    const [record] = await tokens.list();
    await tokens.revoke(record!.id);
    expect((await get('/inbox', bearer(secret))).status).toBe(401);
  });

  it("limits a token's grants without ending anyone else's", () => {
    const grants = new Grants(60, () => time);
    const mine = grants.issue({ tokenId: 'mine' });
    const first = grants.issue({ tokenId: 'busy' });
    for (let i = 0; i < MAX_GRANTS_PER_TOKEN + 1000; i++) {
      grants.issue({ tokenId: 'busy' });
    }
    expect(grants.take(mine)).toEqual({ tokenId: 'mine' });
    expect(grants.take(first)).toBeUndefined();
    const last = grants.issue({ tokenId: 'busy' });
    expect(grants.take(last)).toEqual({ tokenId: 'busy' });
  });

  describe('a session', () => {
    it('outlasts a restart, for 12 hours, and is stored as a hash', async () => {
      const { secret } = await newToken();
      const login = await post('/auth/session', bearer(secret));
      const browser = browserOf(login);
      const cookie = browser.cookie.split('=')[1]!;
      const { rows } = await database.db.execute('SELECT * FROM auth_sessions');
      expect(rows).toHaveLength(1);
      expect(JSON.stringify(rows)).not.toContain(cookie);

      const credentials = {
        headers: browser,
        address: 'a',
        socket: {} as never,
      };
      const restarted = newAuth();
      expect(await restarted.authenticate(credentials)).toMatchObject({
        name: 't',
        via: 'session',
      });
      time += 12 * 3_600_000 - 1000;
      expect((await get('/inbox', browser)).status).toBe(200);
      time += 1000;
      expect((await get('/inbox', browser)).status).toBe(401);
      // The next to sign in clears it away
      await post('/auth/session', bearer(secret));
      const left = await database.db.execute('SELECT id FROM auth_sessions');
      expect(left.rows).toHaveLength(1);
    });

    it("ends its token's oldest when there are too many, and no other's", async () => {
      const mine = await auth.sessions.start((await newToken()).id);
      const busy = (await newToken()).id;
      const first = await auth.sessions.start(busy);
      for (let i = 1; i < MAX_SESSIONS_PER_TOKEN; i++) {
        await auth.sessions.start(busy);
      }
      expect(await auth.sessions.lasts(first.id)).toBe(true);
      const last = await auth.sessions.start(busy);
      expect(await auth.sessions.lasts(first.id)).toBe(false);
      expect(await auth.sessions.lasts(last.id)).toBe(true);
      expect(await auth.sessions.lasts(mine.id)).toBe(true);
    });

    it('is remembered while it is used, for a year at most', async () => {
      const { secret } = await newToken();
      const signIn = () =>
        post('/auth/session', {}, { token: secret, remember: true });
      const day = 86_400_000;
      const login = await signIn();
      expect(login.headers.get('set-cookie')).toContain('Max-Age=31536000;');
      expect(await login.json()).toMatchObject({ expiresIn: 30 * 86_400 });
      const browser = browserOf(login);
      const status = async () => (await get('/inbox', browser)).status;
      for (let passed = 29; passed < 365; passed += 29) {
        time += 29 * day;
        expect(await status()).toBe(200);
      }
      time += 17 * day;
      expect(await status()).toBe(401);

      const unused = browserOf(await signIn());
      time += 30 * day;
      expect((await get('/inbox', unused)).status).toBe(401);
    });

    it('is remembered by a link only when its maker said so', async () => {
      const { secret } = await newToken();
      const redeemed = async (link: object, extra: object = {}) => {
        const made = await post('/auth/sign-in-link', bearer(secret), link);
        const { code } = (await made.json()) as { code: string };
        return post('/auth/session', {}, { code, ...extra });
      };
      const age = (login: Response) =>
        /Max-Age=(\d+)/.exec(login.headers.get('set-cookie')!)![1];
      expect(age(await redeemed({ remember: true }))).toBe('31536000');
      expect(age(await redeemed({}))).toBe('43200');
      expect((await redeemed({}, { remember: true })).status).toBe(400);
    });

    it('ends when its browser signs in again', async () => {
      const { secret } = await newToken();
      const login = (headers = {}) =>
        post('/auth/session', { ...headers, ...bearer(secret) });
      const before = browserOf(await login());
      const other = browserOf(await login());
      // A wrong token changes nothing
      await post('/auth/session', { ...before, ...bearer('wrong') });
      expect((await get('/inbox', before)).status).toBe(200);
      const after = browserOf(await login(before));
      expect((await get('/inbox', before)).status).toBe(401);
      expect((await get('/inbox', after)).status).toBe(200);
      expect((await get('/inbox', other)).status).toBe(200);
    });

    it('is listed, and can be ended from elsewhere', async () => {
      const { secret: admin } = await newToken();
      const agent = {
        'user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:150.0) Gecko/20100101 Firefox/150.0',
      };
      const phone = await tokens.create({ name: 'phone', scopes: ['read'] });
      const here = browserOf(await post('/auth/session', bearer(admin)));
      time += 1000;
      const there = browserOf(
        await post('/auth/session', { ...bearer(phone.secret), ...agent })
      );
      const list = async (headers: Record<string, string>) => {
        const response = await get('/auth/sessions', headers);
        const text = await response.text();
        expect(text).not.toMatch(/hash|Gecko/);
        return (JSON.parse(text) as { items: Record<string, unknown>[] }).items;
      };
      expect(await list(here)).toMatchObject([
        { token: 't', current: true },
        { token: 'phone', browser: 'Firefox on Windows', current: false },
      ]);
      const [, other] = await list(bearer(admin));
      expect((await get('/auth/sessions', there)).status).toBe(403);

      const end = () =>
        fetch(`${url}/auth/sessions/${other!['id']}`, {
          method: 'DELETE',
          headers: bearer(admin),
        });
      expect((await get('/inbox', there)).status).toBe(200);
      expect((await end()).status).toBe(200);
      expect((await get('/inbox', there)).status).toBe(401);
      expect((await end()).status).toBe(404);
      // The token itself still works
      expect((await get('/inbox', bearer(phone.secret))).status).toBe(200);

      // One lasts no longer than its token
      const soon = new Date(time + 60_000).toISOString();
      const brief = await tokens.create({
        name: 'brief',
        scopes: ['read'],
        expiresAt: soon,
      });
      await post('/auth/session', bearer(brief.secret));
      const listed = await list(here);
      expect(listed.find(s => s['token'] === 'brief')!['expiresAt']).toBe(soon);
      expect(listed[0]!['expiresAt']).not.toBe(soon);
      await tokens.revoke(brief.id);

      // Those of a token that ended are over, too
      await post('/auth/session', bearer(phone.secret));
      expect(await list(here)).toHaveLength(2);
      await tokens.revoke(phone.id);
      expect(await list(here)).toHaveLength(1);
    });

    it.each([
      [
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0 Safari/537.36 Edg/150.0',
        'Edge on Linux',
      ],
      [
        'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0 Mobile Safari/537.36',
        'Chrome on Android',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile Safari/604.1',
        'Safari on iPhone',
      ],
      [
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15',
        'Safari on macOS',
      ],
      ['curl/8.5.0', 'curl/8.5.0'],
      [undefined, 'Unknown'],
    ])('names the browser of %s', (client, name) => {
      expect(browserName(client)).toBe(name);
    });

    it('keeps no control characters of what a browser says it is', async () => {
      const { id } = await newToken();
      const { client } = await auth.sessions.start(id, {
        client: 'Fire\x9b31mfox',
      });
      expect(client).toBe('Fire?31mfox');
    });

    it('names itself to the stream its ticket opens', async () => {
      const { secret } = await newToken();
      const browser = browserOf(await post('/auth/session', bearer(secret)));
      const asked = await post('/auth/stream-ticket', browser);
      const { ticket } = (await asked.json()) as { ticket: string };
      const { sessionId } = await auth.authenticate({
        headers: {},
        ticket,
        address: 'a',
        socket: {} as never,
      });
      expect(await auth.sessions.lasts(sessionId!)).toBe(true);
      await fetch(`${url}/auth/session`, {
        method: 'DELETE',
        headers: browser,
      });
      expect(await auth.sessions.lasts(sessionId!)).toBe(false);
    });
  });

  it('finds a token by its hash, revoked ones included', async () => {
    const { secret, id } = await newToken();
    await tokens.revoke(id);
    expect(await tokens.verify(secret)).toBeUndefined();
    expect(await tokens.verify(`${secret}x`)).toBeUndefined();
    const other = await newToken();
    expect((await tokens.verify(other.secret))?.id).toBe(other.id);
  });

  it('forgets failures after a minute', () => {
    let now = 0;
    const limiter = new FailureLimiter(() => now, 2);
    limiter.record('a');
    expect(limiter.retryAfter('a')).toBe(0);
    limiter.record('a');
    expect(limiter.retryAfter('a')).toBe(60);
    expect(limiter.retryAfter('b')).toBe(0);
    now = 60_000;
    expect(limiter.retryAfter('a')).toBe(0);
  });

  it('writes an admin token for the CLI, readable by its owner', async () => {
    const file = path.join(home, 'credentials');
    await tokens.bootstrap(file);
    const first = readCredentials(file)!;
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect((await get('/tokens', bearer(first))).status).toBe(200);

    // Kept over restarts
    await tokens.bootstrap(file);
    expect(readCredentials(file)).toBe(first);

    // A lost file means a new token; the lost one stops working
    fs.rmSync(file);
    await tokens.bootstrap(file);
    expect(readCredentials(file)).not.toBe(first);
    expect((await get('/tokens', bearer(first))).status).toBe(401);

    // A revoked one is not quietly replaced
    const current = readCredentials(file)!;
    const [record] = (await tokens.list()).filter(t => !t.revokedAt);
    await tokens.revoke(record!.id);
    await tokens.bootstrap(file);
    expect(readCredentials(file)).toBe(current);
  });

  it('lets the CLI in with the credentials file', async () => {
    const file = path.join(home, 'credentials');
    await tokens.bootstrap(file);
    const client = new ApiClient({ port, credentialsFile: file });
    expect(await client.getInbox()).toEqual({ items: [] });
    const other = new ApiClient({
      port,
      credentialsFile: path.join(home, 'none'),
    });
    await expect(other.getInbox()).rejects.toMatchObject({ status: 401 });
  });

  it('lets the owner of the Unix socket in without a token', async () => {
    const socketPath = path.join(home, 'office.sock');
    expect(fs.statSync(socketPath).mode & 0o777).toBe(0o600);
    const client = new ApiClient({ socketPath });
    expect(await client.getInbox()).toEqual({ items: [] });
  });

  it('reads how long a token should last', () => {
    expect(expiryOf('30d', 0)).toBe('1970-01-31T00:00:00.000Z');
    expect(expiryOf('90m', 0)).toBe('1970-01-01T01:30:00.000Z');
    for (const bad of ['30', 'd', '0d', '1y', '-1d']) {
      expect(() => expiryOf(bad)).toThrow('Invalid duration');
    }
  });
});
