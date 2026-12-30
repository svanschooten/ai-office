import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { AddressInfo } from 'net';
import { bearer, testAuth } from '../../../../tests/helpers/auth';
import { testApiDeps } from '../../../../tests/helpers/api-deps';
import { DesktopProofs, PROOF_SECONDS } from '../../src/api/auth/desktop-proof';
import { HttpServer } from '../../src/api/http-server';

let home: string;
let url: string;
let close: () => Promise<unknown>;
let secrets: Record<'admin' | 'other' | 'approver' | 'elsewhere', string>;
let now: number;
const show = vi.fn();
const edit = vi.fn();

beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-api-'));
  now = 0;
  show.mockReset().mockResolvedValue(undefined);
  edit.mockReset().mockResolvedValue('Zed');
  const { auth } = await testAuth();
  const server = new HttpServer(
    testApiDeps({
      auth,
      ceo: {
        projects: { getProject: () => ({ id: 'p1', rootDirectory: '/site' }) },
      } as never,
      desktop: {
        show,
        edit,
        state: async () => ({ available: true, editors: [] }),
      } as never,
      desktopProofs: new DesktopProofs(home, () => now),
    }),
    {}
  )
    .getApp()
    .listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  close = () => new Promise(resolve => server.close(resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const token = async (extra: object = {}) =>
    (await auth.tokens.create({ name: 't', scopes: ['admin'], ...extra }))
      .secret;
  secrets = {
    admin: await token(),
    other: await token(),
    approver: await token({ scopes: ['read', 'interact', 'approve'] }),
    elsewhere: await token({ projects: ['p2'] }),
  };
});
afterEach(async () => {
  await close();
  fs.rmSync(home, { recursive: true, force: true });
});

const post = async (at: string, body?: object, who = secrets.admin) => {
  const answer = await fetch(`${url}${at}`, {
    method: 'POST',
    headers: { ...bearer(who), 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: answer.status, text: await answer.text() };
};
const file = () => path.join(home, 'desktop-proof');
const proof = async () => {
  const answer = await post('/desktop/proof');
  expect(answer.status).toBe(201);
  const value = fs.readFileSync(file(), 'utf8').trim();
  // Who isn't on this computer learns nothing from the answer
  expect(answer.text).not.toContain(value);
  return value;
};
const open = (body: object, who?: string) =>
  post('/projects/p1/files/edit', { path: 'a.md', ...body }, who);

it('opens once for who can read the office home', async () => {
  const value = await proof();
  expect(fs.statSync(file()).mode & 0o777).toBe(0o600);
  expect(await open({ proof: value })).toEqual({
    status: 200,
    text: '{"program":"Zed"}',
  });
  expect(edit).toHaveBeenCalledWith('/site', 'a.md', undefined);
  expect(fs.existsSync(file())).toBe(false);
  expect((await open({ proof: value })).status).toBe(403);
  expect(edit).toHaveBeenCalledTimes(1);
});

it('refuses everyone else', async () => {
  expect((await open({})).status).toBe(403);
  expect((await open({ proof: 'guess' })).status).toBe(403);
  // Another token's
  expect((await open({ proof: await proof() }, secrets.other)).status).toBe(
    403
  );
  const late = await proof();
  now += PROOF_SECONDS * 1000;
  expect((await open({ proof: late })).status).toBe(403);
  for (const who of [secrets.approver, secrets.elsewhere]) {
    expect((await open({ proof: await proof() }, who)).status).toBe(403);
  }
  expect(
    (await post('/desktop/proof', undefined, secrets.approver)).status
  ).toBe(403);
  for (const at of ['files/show', 'changes/edit']) {
    expect((await post(`/projects/p1/${at}`, {})).status).toBe(403);
  }
  expect(edit).not.toHaveBeenCalled();
  expect(show).not.toHaveBeenCalled();
});

it('takes no program or path of the caller', async () => {
  const value = await proof();
  for (const wrong of [
    { editor: '/bin/sh' },
    { command: 'sh' },
    { path: '../x' },
    { path: '/etc/passwd' },
  ]) {
    expect((await open({ proof: value, ...wrong })).status).toBe(400);
  }
  expect((await post('/projects/p1/files/show', { proof: value })).status).toBe(
    200
  );
  expect(show).toHaveBeenCalledWith('/site', undefined);
});

/** Sign a browser in; what it can then ask. */
async function browser(by: object) {
  const login = await fetch(`${url}/auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(by),
  });
  expect(login.status).toBe(201);
  const headers = {
    cookie: login.headers.get('set-cookie')!.split(';')[0]!,
    'x-requested-with': 'test',
    'content-type': 'application/json',
  };
  const ask = async (method: string, at: string, body?: object) => {
    const answer = await fetch(`${url}${at}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: answer.status, body: (await answer.json()) as any };
  };
  return {
    ask,
    here: async () => (await ask('GET', '/desktop')).body.here as boolean,
    open: async () =>
      (await ask('POST', '/projects/p1/files/edit', { path: 'a.md' })).status,
  };
}
const link = async (body: object) => {
  const answer = await post('/auth/sign-in-link', body);
  return {
    status: answer.status,
    code: (JSON.parse(answer.text) as { code?: string }).code!,
  };
};

it('lets a browser open files that a link with a proof signed in', async () => {
  const marked = await browser({
    code: (await link({ proof: await proof() })).code,
  });
  expect(await marked.here()).toBe(true);
  expect(await marked.open()).toBe(200);
  expect(await marked.open()).toBe(200);

  // As through a tunnel: the same address and the same rights
  const others = [
    await browser({ code: (await link({})).code }),
    await browser({ token: secrets.admin }),
  ];
  for (const other of others) {
    expect(await other.here()).toBe(false);
    expect(await other.open()).toBe(403);
  }
  expect((await link({ proof: 'guess' })).status).toBe(403);
  expect(edit).toHaveBeenCalledTimes(2);
});

it('lets a browser say so itself, and take it back', async () => {
  const mine = await browser({ token: secrets.admin });
  const say = (who: typeof mine, onComputer: boolean) =>
    who.ask('PATCH', '/auth/session', { onComputer });
  expect((await say(mine, true)).status).toBe(200);
  expect(await mine.open()).toBe(200);
  const listed = await mine.ask('GET', '/auth/sessions');
  expect(listed.body.items).toMatchObject([{ onComputer: true }]);
  await say(mine, false);
  expect(await mine.open()).toBe(403);

  const approver = await browser({ token: secrets.approver });
  expect((await say(approver, true)).status).toBe(403);
  // A token is no browser
  const answer = await fetch(`${url}/auth/session`, {
    method: 'PATCH',
    headers: { ...bearer(secrets.admin), 'content-type': 'application/json' },
    body: '{"onComputer":true}',
  });
  expect(answer.status).toBe(403);
});
