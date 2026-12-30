/** Signing in with Google, against a fake Google and a fake MCP server. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import { SecretStore } from '@svanschooten/ai-office-core/config/secret-store';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { Scope } from '@svanschooten/ai-office-core/auth';
import { HttpServer } from '../../src/api/http-server';
import type { HttpServerDeps } from '../../src/api/http-server';
import { OfficeDatabase } from '../../src/store/office-database';
import { mcpClient } from '../../src/tools/mcp-client';
import { Connections, type McpCaller } from '../../src/runtime/connections';
import { GoogleApi, type GooglePost } from '../../src/runtime/google/api';
import { SignInKeeper } from '../../src/runtime/google/keeper';
import { GoogleSignIn } from '../../src/runtime/google/sign-in';
import type { UserNotice } from '../../src/runtime/user-notices';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';
import { fakeMcp, type FakeMcp } from '../../../../tests/helpers/fake-mcp';

const ID = '1234-abc.apps.googleusercontent.com';
const SECRET = 'client-secret-XYZ';
const SCOPE = 'https://www.googleapis.com/auth/';
const GMAIL = 'https://gmailmcp.googleapis.com/mcp/v1';
const SEARCH = {
  name: 'search_threads',
  description: 'Search',
  annotations: { readOnlyHint: true },
};
const worker = {
  workerId: 'w1',
  projectId: 'p1',
  position: 'coder',
  manager: false,
};

/** Google's token and revoke addresses, as far as the office uses them. */
function fakeGoogle() {
  const state = {
    requests: [] as { url: string; form: Record<string, string> }[],
    revoked: [] as string[],
    /** Scopes it grants; all that were asked when unset. */
    grant: undefined as string | undefined,
    asked: '',
    /** Refuses the next token request with this code. */
    refuse: undefined as string | undefined,
    seconds: 3600,
    issued: 0,
    challenge: '',
  };
  const post: GooglePost = async (url, form) => {
    state.requests.push({ url, form });
    if (url.endsWith('/revoke')) {
      state.revoked.push(form['token']!);
      return { status: 200, body: '' };
    }
    if (state.refuse !== undefined) {
      return {
        status: 400,
        body: JSON.stringify({
          error: state.refuse,
          error_description: `echo ${JSON.stringify(form)}`,
        }),
      };
    }
    const first = form['grant_type'] === 'authorization_code';
    if (
      first &&
      createHash('sha256')
        .update(form['code_verifier']!)
        .digest('base64url') !== state.challenge
    ) {
      return { status: 400, body: '{"error":"invalid_grant"}' };
    }
    const n = ++state.issued;
    return {
      status: 200,
      body: JSON.stringify({
        access_token: `access-token-${n}`,
        expires_in: state.seconds,
        ...(first ? { refresh_token: `refresh-token-${n}` } : {}),
        scope: state.grant ?? state.asked,
      }),
    };
  };
  return Object.assign(state, { post });
}

const SECRETS = /client-secret-XYZ|access-token-\d|refresh-token-\d|the-code/;

describe('signing in with Google', () => {
  let dir: string;
  let mcp: FakeMcp;
  let db: OfficeDatabase;
  let secrets: SecretStore;
  let google: ReturnType<typeof fakeGoogle>;
  let service: Connections;
  let signIns: GoogleSignIn;
  let keeper: SignInKeeper;
  let notices: UserNotice[];
  let events: unknown[];
  let logged: unknown[];
  let said: unknown[];
  let time: number;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-google-'));
    mcp = await fakeMcp();
    mcp.tools = [SEARCH];
    db = new OfficeDatabase(':memory:');
    await db.initializeSchema();
    await db.projects.save({
      id: 'p1',
      description: 'p1',
      status: 'executing',
      rootDirectory: dir,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    secrets = new SecretStore(path.join(dir, 'secrets.yaml'));
    google = fakeGoogle();
    notices = [];
    events = [];
    logged = [];
    said = [];
    time = Date.now();
    for (const level of ['debug', 'info', 'warn', 'error'] as const) {
      vi.spyOn(Logger, level).mockImplementation(
        (...args: unknown[]) => void logged.push(args)
      );
    }
    const clock = () => time;
    const api = new GoogleApi(google.post, clock);
    keeper = new SignInKeeper({
      secrets,
      google: api,
      notify: n => notices.push(n),
      clock,
    });
    // Google's servers are the fake one here
    const client: McpCaller = {
      tools: s => mcpClient.tools({ ...s, url: mcp.url, local: true }),
      call: (s, ...rest) =>
        mcpClient.call({ ...s, url: mcp.url, local: true }, ...rest),
    };
    service = new Connections({
      store: db.connections,
      secrets,
      signIns: keeper,
      client,
      events: { emit: async e => void events.push(e) as never },
      projectFolder: () => dir,
      hasPosition: () => true,
      backends: async () => [],
      notify: n => notices.push(n),
      settled: () => undefined,
      clock,
      // No test here has a tool that asks
      calls: {
        store: db.connectionCalls,
        worker: async () => undefined,
        project: () => undefined,
        tell: async () => undefined,
        asked: () => undefined,
        questions: async () => [],
        answered: async () => undefined,
        notify: async () => undefined,
      },
    });
    signIns = new GoogleSignIn({
      secrets,
      google: api,
      keeper,
      connections: service,
      clock,
    });
  });

  afterEach(async () => {
    // Nothing the office said, recorded or logged holds a secret
    for (const all of [said, events, logged, notices]) {
      expect(JSON.stringify(all)).not.toMatch(SECRETS);
    }
    vi.restoreAllMocks();
    signIns.close();
    await db.close();
    await mcp.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const start = async (more: object = {}) => {
    const started = await signIns.start({
      id: 'gmail',
      service: 'gmail',
      clientId: ID,
      clientSecret: SECRET,
      ...more,
    });
    said.push(started);
    const url = new URL(started.address);
    google.asked = url.searchParams.get('scope')!;
    google.challenge = url.searchParams.get('code_challenge')!;
    return url;
  };
  const back = (url: URL, more: Record<string, string> = {}) => {
    const to = new URL(url.searchParams.get('redirect_uri')!);
    to.search = new URLSearchParams({
      code: 'the-code',
      state: url.searchParams.get('state')!,
      ...more,
    }).toString();
    return to.toString();
  };
  const get = (address: string, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; text: string }>((resolve, reject) => {
      http
        .get(address, { headers, agent: false }, res => {
          let text = '';
          res.on('data', chunk => (text += chunk));
          res.on('end', () => resolve({ status: res.statusCode!, text }));
        })
        .on('error', reject);
    });
  const settled = async (id = 'gmail') => {
    await vi.waitFor(() =>
      expect(signIns.status(id).state).not.toBe('waiting')
    );
    const state = signIns.status(id);
    said.push(state);
    return state;
  };
  const connect = async (more: object = {}) => {
    const url = await start(more);
    said.push(await signIns.finish('gmail', back(url)));
    said.push(await service.list());
  };
  const signInAgain = () =>
    connect({
      service: undefined,
      clientId: undefined,
      clientSecret: undefined,
    });
  const allow = async () => {
    const [tool] = (await service.get('gmail')).tools;
    await service.setTools('gmail', [
      { name: tool!.name, on: true, version: tool!.version },
    ]);
    await service.give('p1', {
      connections: [{ connection: 'gmail' }],
      web: true,
    });
  };
  const search = () => service.call(worker, 'gmail__search_threads', {});

  it('asks only to read, with PKCE, and adds it when the browser comes back', async () => {
    const url = await start();
    expect(url.origin).toBe('https://accounts.google.com');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: ID,
      scope: `${SCOPE}gmail.readonly`,
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent',
      response_type: 'code',
    });
    expect(url.searchParams.get('redirect_uri')).toMatch(
      /^http:\/\/127\.0\.0\.1:\d+\/google-sign-in$/
    );
    expect(url.toString()).not.toContain(SECRET);
    // Nothing is shown to one who doesn't know the state
    expect((await get(back(url, { state: 'wrong' }))).status).toBe(404);
    expect((await get(back(url), { host: 'evil.example' })).status).toBe(404);
    // What is no address at all does no harm
    const { port } = new URL(url.searchParams.get('redirect_uri')!);
    const odd = await new Promise(done =>
      http.get({ host: '127.0.0.1', port, path: '//' }, res => {
        res.resume();
        done(res.statusCode);
      })
    );
    expect(odd).toBe(404);
    expect(signIns.status('gmail').state).toBe('waiting');

    const page = await get(back(url));
    expect(page.status).toBe(200);
    expect(page.text).toContain('You can close this tab');
    expect(page.text).not.toContain('the-code');
    expect(await settled()).toEqual({ id: 'gmail', state: 'done' });
    // Once: the listener is gone
    await expect(get(back(url))).rejects.toThrow();
    const connection = await service.get('gmail');
    expect(connection).toMatchObject({
      url: GMAIL,
      keySource: 'sign-in',
      sending: false,
    });
    expect(connection.tools.map(t => t.state)).toEqual(['new']);
    expect(mcp.requests.at(-1)!.authorization).toBe('Bearer access-token-1');
    expect(google.requests[0]!.url).toBe('https://oauth2.googleapis.com/token');
    expect(secrets.signIn('gmail')!.refresh_token).toBe('refresh-token-1');
    expect(secrets.googleClient()).toEqual({
      client_id: ID,
      client_secret: SECRET,
    });
    said.push(connection);
  });

  it('asks more only when told to, and says what was not given', async () => {
    google.grant = `${SCOPE}gmail.readonly`;
    await connect({ sending: true });
    expect(google.asked).toBe(`${SCOPE}gmail.readonly ${SCOPE}gmail.compose`);
    expect(signIns.status('gmail')).toEqual({
      id: 'gmail',
      state: 'done',
      missing: ['write drafts and send mail'],
    });
    expect((await service.get('gmail')).sending).toBe(false);
  });

  it('adds nothing when no right was given', async () => {
    google.grant = 'openid';
    await connect();
    expect(signIns.status('gmail').problem).toContain('none of the rights');
    expect(await service.list()).toEqual([]);
    expect(google.revoked).toEqual(['refresh-token-1']);
  });

  it('takes a pasted address, once, with the right state', async () => {
    const old = await start();
    const url = await start();
    await expect(signIns.finish('gmail', back(old))).rejects.toThrow(
      'another sign-in'
    );
    await expect(
      signIns.finish('gmail', 'https://example.com/')
    ).rejects.toThrow('not the address');
    // Also copied without the scheme
    said.push(await signIns.finish('gmail', back(url).slice(7)));
    expect(signIns.status('gmail').state).toBe('done');
    await expect(signIns.finish('gmail', back(url))).rejects.toThrow(
      'used already'
    );
  });

  it('says when it was not allowed, and when it took too long', async () => {
    let url = await start();
    await get(
      back(url, { code: '', error: 'access_denied' }).replace('code=&', '')
    );
    expect((await settled()).problem).toContain('did not allow');

    url = await start();
    time += 11 * 60_000;
    expect(signIns.status('gmail').problem).toContain('10 minutes');
    await expect(signIns.finish('gmail', back(url))).rejects.toThrow(
      '10 minutes'
    );
    expect(() => signIns.status('other')).toThrow('not found');
  });

  it('does not pass on what Google says when it refuses', async () => {
    google.refuse = 'invalid_client';
    await connect();
    expect(signIns.status('gmail').problem).toContain('client ID and secret');
    expect(await service.list()).toEqual([]);
  });

  it('renews the token once for calls at the same time', async () => {
    await connect();
    await allow();
    time += 3600_000;
    const before = google.requests.length;
    await Promise.all([search(), search(), search()]);
    expect(google.requests.length - before).toBe(1);
    expect(google.requests.at(-1)!.form['grant_type']).toBe('refresh_token');
    expect(mcp.requests.at(-1)!.authorization).toBe('Bearer access-token-2');
  });

  it('takes the token out of what the server answers', async () => {
    await connect();
    await allow();
    mcp.answer = () => 'your token is access-token-1';
    expect(await search()).toBe('your token is [key]');
  });

  it('asks to sign in again when Google ends it, and keeps the tools', async () => {
    await connect();
    await allow();
    time += 3600_000;
    google.refuse = 'invalid_grant';
    for (let i = 0; i < 4; i++) {
      await expect(search()).rejects.toThrow('Sign in with Google again');
    }
    expect((await service.get('gmail')).problem).toBe(
      'Sign in with Google again'
    );
    expect(notices.map(n => n.subject)).toEqual([
      'Sign in with Google again for gmail',
    ]);

    google.refuse = undefined;
    await signInAgain();
    const connection = await service.get('gmail');
    expect(connection.problem).toBeUndefined();
    expect(connection.tools.map(t => t.state)).toEqual(['on']);
    expect(connection.projects).toEqual(['p1']);
    await search();
    expect(google.revoked).toEqual([]);
  });

  it('says to sign in, not to give a key, when its server keeps refusing', async () => {
    await connect();
    await allow();
    mcp.status = 401;
    for (let i = 0; i < 3; i++) await expect(search()).rejects.toThrow('401');
    expect(notices).toHaveLength(1);
    expect(notices[0]!.markdown).toContain('connection sign-in gmail');
    expect(notices[0]!.markdown).not.toContain('--api-key');
  });

  it('checks again with a new token after the service refused one', async () => {
    await connect();
    mcp.status = 401;
    await expect(service.check('gmail')).rejects.toThrow('401');
    mcp.status = undefined;
    await service.check('gmail');
    expect(mcp.requests.at(-1)!.authorization).toBe('Bearer access-token-2');
  });

  it('takes no key for one that signs in', async () => {
    await connect();
    await expect(service.setKey('gmail', { key: 'k' })).rejects.toThrow(
      'sign in again'
    );
  });

  it('withdraws at Google only when no other connection uses the grant', async () => {
    await connect();
    const url = await start({
      id: 'google-calendar',
      service: 'google-calendar',
      clientId: undefined,
      clientSecret: undefined,
    });
    expect(google.asked.split(' ')).toEqual(
      ['calendarlist.readonly', 'events.readonly', 'events.freebusy'].map(
        s => `${SCOPE}calendar.${s}`
      )
    );
    await signIns.finish('google-calendar', back(url));

    await service.remove('gmail');
    expect(secrets.signIn('gmail')).toBeUndefined();
    expect(google.revoked).toEqual([]);
    await service.remove('google-calendar');
    expect(google.revoked).toEqual(['refresh-token-2']);
    expect(secrets.signedIn()).toEqual([]);
    expect(signIns.hasClient()).toBe(true);
    signIns.forgetClient();
    expect(signIns.hasClient()).toBe(false);
  });

  it('withdraws what signing in with another client replaced, or left', async () => {
    await connect();
    const other = {
      service: undefined,
      clientId: '5678-def.apps.googleusercontent.com',
      clientSecret: SECRET,
    };
    // Nothing keeps the sign-in of a try that fails
    mcp.status = 401;
    await connect(other);
    expect(signIns.status('gmail').state).toBe('failed');
    expect(google.revoked).toEqual(['refresh-token-2']);
    expect(secrets.signIn('gmail')?.refresh_token).toBe('refresh-token-1');

    mcp.status = undefined;
    await connect(other);
    expect(google.revoked).toEqual(['refresh-token-2', 'refresh-token-1']);
    expect(secrets.signIn('gmail')?.refresh_token).toBe('refresh-token-3');
    expect(
      fs.readFileSync(path.join(dir, 'secrets.yaml'), 'utf8')
    ).not.toContain('refresh-token-1');
  });

  it('removes also when Google cannot be reached', async () => {
    await connect();
    google.post = async () => {
      throw new Error('offline');
    };
    vi.spyOn(keeper, 'withdraw');
    await service.remove('gmail');
    expect(await service.list()).toEqual([]);
  });

  it('is for an admin over the API, and no answer holds a secret', async () => {
    const access = await testAuth();
    const app = new HttpServer(
      testApiDeps({
        auth: access.auth,
        events: { emit: async (e: unknown) => void events.push(e) },
        connections: service,
        signIns,
      } as unknown as Partial<HttpServerDeps>),
      {}
    ).getApp();
    const server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const ask = async (
      method: string,
      route: string,
      body?: object,
      scopes?: Scope[]
    ) => {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1${route}`, {
        method,
        headers: {
          ...bearer(await access.token(scopes)),
          'Content-Type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const answer = { status: response.status, body: await response.json() };
      said.push(answer);
      return answer as { status: number; body: any };
    };
    const less: Scope[] = ['read', 'approve'];
    for (const [method, route, body] of [
      ['POST', '/connections/sign-in', { id: 'gmail', service: 'gmail' }],
      ['GET', '/connections/sign-in/gmail', undefined],
      ['POST', '/connections/sign-in/gmail/finish', { address: 'x' }],
      ['DELETE', '/google-client', undefined],
    ] as const) {
      expect((await ask(method, route, body, less)).status).toBe(403);
    }
    const listed = await ask('GET', '/connection-services');
    expect(listed.body.services).toContainEqual(
      expect.objectContaining({
        id: 'gmail',
        sign_in: 'google',
        client_set: false,
        keys_url: expect.stringContaining('console.cloud.google.com'),
      })
    );
    expect(
      (await ask('POST', '/connections', { id: 'gmail', service: 'gmail' }))
        .status
    ).toBe(400);
    const swapped = await ask('POST', '/connections/sign-in', {
      id: 'gmail',
      service: 'gmail',
      client_id: SECRET,
      client_secret: ID,
    });
    expect(swapped.status).toBe(400);
    const started = await ask('POST', '/connections/sign-in', {
      id: 'gmail',
      service: 'gmail',
      client_id: ID,
      client_secret: SECRET,
    });
    expect(started.status).toBe(201);
    const url = new URL(started.body.address);
    google.asked = url.searchParams.get('scope')!;
    google.challenge = url.searchParams.get('code_challenge')!;
    const done = await ask('POST', '/connections/sign-in/gmail/finish', {
      address: back(url),
    });
    expect(done.body).toEqual({ id: 'gmail', state: 'done' });
    const connection = await ask('GET', '/connections/gmail');
    expect(connection.body.keySource).toBe('sign-in');
    server.closeAllConnections();
    await new Promise(r => server.close(r));
    await access.database.close();
  });
});
