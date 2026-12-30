import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli } from '../../../tests/helpers/cli';
import { stubApi, type StubApi } from '../../../tests/helpers/stub-api';

const ID = '1234-abc.apps.googleusercontent.com';
const ADDRESS = 'https://accounts.google.com/o/oauth2/v2/auth?state=s1';
const connection = {
  id: 'gmail',
  url: 'https://gmailmcp.googleapis.com/mcp/v1',
  local: false,
  keySource: 'sign-in',
  sending: false,
  checkedAt: '2026-12-30T10:00:00Z',
  createdAt: '2026-12-30T10:00:00Z',
  tools: [],
  projects: [],
};

describe('signing in with Google from the terminal', () => {
  let home: string;
  let api: StubApi;
  let clientSet: boolean;
  let finished: boolean;

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-sign-'));
    clientSet = false;
    finished = false;
    api = await stubApi(route => {
      switch (route) {
        case 'GET /connection-services':
          return {
            body: {
              services: [
                {
                  id: 'gmail',
                  name: 'Gmail',
                  url: connection.url,
                  env: '',
                  env_set: false,
                  keys_url: 'https://console.cloud.google.com/x',
                  key_advice: 'Sign in.',
                  sign_in: 'google',
                  client_set: clientSet,
                },
              ],
            },
          };
        case 'POST /connections/sign-in':
          return { status: 201, body: { id: 'gmail', address: ADDRESS } };
        case 'GET /connections/sign-in/gmail':
          return {
            body: {
              id: 'gmail',
              state: finished ? 'done' : 'waiting',
            },
          };
        case 'POST /connections/sign-in/gmail/finish':
          finished = true;
          return { body: { id: 'gmail', state: 'done' } };
        case 'GET /connections/gmail':
          return { body: connection };
        case 'GET /connections':
          return { body: { items: [connection] } };
        case 'DELETE /connections/gmail':
          return { body: { success: true } };
        default:
          return { status: 500, body: {} };
      }
    });
  });

  afterEach(async () => {
    await api.close();
    fs.rmSync(home, { recursive: true, force: true });
  });

  const run = (args: string[], more: object = {}) =>
    runCli(['connection', ...args], { home, env: api.env, ...more });
  const posted = () =>
    api.asked.find(a => a.startsWith('POST /connections/sign-in '));

  it('explains how to make a client when there is none', async () => {
    const { code, err } = await run(['add', 'gmail']);
    expect(code).not.toBe(0);
    expect(err).toContain('https://console.cloud.google.com/auth/overview');
    expect(err).toContain('--client-secret -');
    expect(posted()).toBeUndefined();
  });

  it('takes the secret from stdin, and shows the address without waiting', async () => {
    const { code, out, err } = await run(
      ['add', 'gmail', '--client-id', ID, '--client-secret', '-', '--no-wait'],
      { read: async () => 'the-secret\n' }
    );
    expect(code).toBe(0);
    expect(out).toContain(ADDRESS);
    expect(out + err).not.toContain('the-secret');
    expect(posted()).toContain('"client_secret":"the-secret"');
    expect(posted()).toContain('"service":"gmail"');
    expect(posted()).not.toContain('sending');
  });

  it('waits, and takes a pasted address meanwhile', async () => {
    clientSet = true;
    const { code, out } = await run(['add', 'gmail', '--sending'], {
      lines: async function* () {
        yield 'http://127.0.0.1:1/google-sign-in?state=s1&code=c';
      },
    });
    expect(code).toBe(0);
    expect(out).toContain('Added gmail');
    expect(posted()).toContain('"sending":true');
    expect(posted()).not.toContain('client_');
  });

  it('signs in again, and finishes with a pasted address', async () => {
    const again = await run(['sign-in', 'gmail', '--no-wait']);
    expect(again.code).toBe(0);
    expect(posted()).not.toContain('service');
    const done = await run([
      'sign-in',
      'gmail',
      '--address',
      'http://127.0.0.1:1/google-sign-in?state=s1&code=c',
    ]);
    expect(done.code).toBe(0);
  });

  it('says how it signs in, and offers to forget the client', async () => {
    expect((await run(['list'])).out).toContain('signed in with Google');
    const { out } = await run(['remove', 'gmail', '--yes']);
    expect(out).toContain('myaccount.google.com/connections');
  });
});
