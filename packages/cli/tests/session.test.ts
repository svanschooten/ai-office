/** `session`: the browsers that are signed in. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EXIT } from '../src/errors';
import { runCli } from '../../../tests/helpers/cli';
import { StubApi, stubApi } from '../../../tests/helpers/stub-api';

const SESSION = {
  id: 's1',
  browser: 'Firefox on Windows',
  token: 'laptop',
  tokenId: 't1',
  remembered: true,
  current: false,
  createdAt: '2026-12-01T10:00:00.000Z',
  lastUsedAt: '2026-12-28T10:00:00.000Z',
  expiresAt: '2027-01-27T10:00:00.000Z',
};
let home: string;
let api: StubApi;
let items: (typeof SESSION)[];

beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-session-'));
  items = [SESSION];
  api = await stubApi(route =>
    route === 'GET /auth/sessions'
      ? { body: { items } }
      : { body: { success: true } }
  );
});
afterEach(async () => {
  await api.close();
  fs.rmSync(home, { recursive: true, force: true });
});
const session = (...args: string[]) =>
  runCli(['session', ...args], { home, env: api.env });

it('lists who is signed in, with which token and until when', async () => {
  const { out } = await session('list');
  expect(out).toContain('s1  Firefox on Windows  token laptop  since ');
  expect(out).toContain('remembered until ');
  items = [];
  expect((await session('list')).out).toBe('No browser is signed in.\n');
});

it('ends one, once that is confirmed', async () => {
  const ended = () => api.asked.filter(a => a.startsWith('DELETE'));
  expect((await session('end', 'nope')).code).toBe(EXIT.notFound);
  expect((await session('end', 's1')).code).not.toBe(EXIT.ok);
  expect(ended()).toEqual([]);
  expect((await session('end', 's1', '--yes')).code).toBe(EXIT.ok);
  expect(ended()).toEqual(['DELETE /auth/sessions/s1']);
});
