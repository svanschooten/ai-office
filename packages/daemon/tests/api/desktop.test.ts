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
      desktop: { show, edit } as never,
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
