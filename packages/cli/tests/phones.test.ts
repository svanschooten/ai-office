/** `notifications phone`: the phones that are told while the web UI is closed. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EXIT } from '../src/errors';
import { runCli } from '../../../tests/helpers/cli';
import { StubApi, stubApi } from '../../../tests/helpers/stub-api';

const PHONE = {
  id: 'ph1',
  browser: 'Chrome on Android',
  token: 'phone',
  remembered: true,
  current: false,
  createdAt: '2026-12-01T10:00:00.000Z',
  expiresAt: '2027-01-27T10:00:00.000Z',
};
let home: string;
let api: StubApi;
let items: (typeof PHONE)[];
let result: object;
let status: number;

beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-phones-'));
  items = [PHONE];
  result = { sent: true };
  status = 200;
  api = await stubApi(route => {
    if (route === 'GET /notifications') {
      return { body: { kinds: {}, ways: {}, items: [] } };
    }
    if (route === 'GET /notifications/phones') {
      return status === 200
        ? { body: { items } }
        : { status, body: { error: { code: 'forbidden', message: 'no' } } };
    }
    return { body: route.endsWith('/test') ? result : { success: true } };
  });
});
afterEach(async () => {
  await api.close();
  fs.rmSync(home, { recursive: true, force: true });
});
const notifications = (...args: string[]) =>
  runCli(['notifications', ...args], { home, env: api.env });

it('lists them, by themselves and with what is told', async () => {
  expect((await notifications('phone', 'list')).out).toContain(
    'ph1  Chrome on Android  token phone  since '
  );
  expect((await notifications()).out).toContain('ph1  Chrome on Android');
  items = [];
  expect((await notifications()).out).toContain('Turn it on in the web UI');
});

it('shows the rest where phones can not be seen', async () => {
  for (status of [403, 404]) {
    const { code, out } = await notifications();
    expect(code).toBe(EXIT.ok);
    expect(out).not.toContain('Phones');
  }
});

it('tests one, and says why it failed', async () => {
  expect((await notifications('phone', 'test', 'ph1')).code).toBe(EXIT.ok);
  result = { sent: false, why: 'fcm.googleapis.com could not be reached' };
  const failed = await notifications('phone', 'test', 'ph1');
  expect(failed.code).toBe(EXIT.usage);
  expect(failed.out).toContain('could not be reached');
});

it('removes one, once that is confirmed', async () => {
  const removed = () => api.asked.filter(a => a.startsWith('DELETE'));
  expect((await notifications('phone', 'remove', 'x')).code).toBe(
    EXIT.notFound
  );
  await notifications('phone', 'remove', 'ph1');
  expect(removed()).toEqual([]);
  await notifications('phone', 'remove', 'ph1', '--yes');
  expect(removed()).toEqual(['DELETE /notifications/phones/ph1']);
});
