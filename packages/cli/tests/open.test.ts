/** `open`: a link that signs in once, in the browser or printed. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ContextStore } from '@svanschooten/ai-office-core/contexts';
import { browserCommand, openBrowser } from '../src/browser';
import { EXIT } from '../src/errors';
import { runCli } from '../../../tests/helpers/cli';
import { StubApi, stubApi } from '../../../tests/helpers/stub-api';

const WEB = 'http://127.0.0.1:5310';
const LINK = `${WEB}/sign-in#code=c0de`;
const started = vi.hoisted(() => vi.fn());
vi.mock('../src/web-server', () => ({ startWeb: started }));

let home: string;
let api: StubApi;

beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-open-'));
  started.mockReset().mockResolvedValue({ url: WEB, already: true });
  api = await stubApi(route =>
    route === 'GET /health'
      ? { body: { status: 'ok' } }
      : route === 'POST /auth/sign-in-link'
        ? { status: 201, body: { code: 'c0de', expiresIn: 60 } }
        : route === 'POST /desktop/proof'
          ? { status: 201, body: { expiresIn: 30 } }
          : { status: 404, body: { error: { code: 'not_found', message: '' } } }
  );
});
afterEach(async () => {
  await api.close();
  fs.rmSync(home, { recursive: true, force: true });
});

/** A program on a PATH of its own, so that no real browser opens. */
function opener(name: string, code: number) {
  const bin = path.join(home, 'bin');
  const seen = path.join(home, 'opened');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(
    path.join(bin, name),
    `#!/bin/sh\necho "$@" > ${seen}\nexit ${code}\n`,
    { mode: 0o755 }
  );
  return { PATH: bin, seen: () => fs.readFileSync(seen, 'utf8').trim() };
}

const open = (args: string[] = [], env: NodeJS.ProcessEnv = {}) =>
  runCli(['open', ...args], { home, env: { ...api.env, ...env } });

describe.skipIf(process.platform !== 'linux')('open', () => {
  it('opens the browser, and keeps the link to itself', async () => {
    const { PATH, seen } = opener('xdg-open', 0);
    const { code, out, err } = await open([], { PATH, DISPLAY: ':0' });
    expect({ code, err }).toEqual({ code: EXIT.ok, err: '' });
    expect(seen()).toBe(LINK);
    expect(out).toContain(`Opened ${WEB}`);
    expect(out).not.toContain('c0de');
  });

  it('shows the office that its browser is on this computer', async () => {
    fs.writeFileSync(path.join(home, 'desktop-proof'), 'pr00f\n');
    const { PATH } = opener('xdg-open', 3);
    await open([], { PATH, DISPLAY: ':0' });
    // It didn't open, and the link that is printed can be opened anywhere
    expect(api.asked.filter(a => a.startsWith('POST'))).toEqual([
      'POST /desktop/proof',
      'POST /auth/sign-in-link {"remember":false,"proof":"pr00f"}',
      'POST /auth/sign-in-link {"remember":false}',
    ]);
    api.asked.length = 0;
    await open(['--print'], { PATH, DISPLAY: ':0' });
    await open([], { PATH, DISPLAY: ':0', SSH_TTY: '/dev/pts/1' });
    expect(api.asked.join()).not.toContain('proof');
  });

  it("opens Windows's browser from WSL", async () => {
    const { PATH, seen } = opener('rundll32.exe', 0);
    await open([], { PATH, WSL_DISTRO_NAME: 'Ubuntu' });
    expect(seen()).toBe(`url.dll,FileProtocolHandler ${LINK}`);
  });

  it('prints the link when the browser does not open', async () => {
    const { PATH } = opener('xdg-open', 3);
    expect((await open([], { PATH, DISPLAY: ':0' })).out).toBe(`${LINK}\n`);
    const none = { PATH: path.join(home, 'none'), DISPLAY: ':0' };
    expect((await open([], none)).out).toBe(`${LINK}\n`);
  });

  it('prints the link over SSH, and how to make a tunnel', async () => {
    const { code, out, err } = await open([], {
      DISPLAY: ':0',
      SSH_CONNECTION: '10.0.0.2 50000 10.0.0.1 22',
    });
    expect({ code, out }).toEqual({ code: EXIT.ok, out: `${LINK}\n` });
    expect(err).toContain('within 60 seconds');
    expect(err).toContain('ssh -L 5310:127.0.0.1:5310');
  });
});

it('prints the link when asked, also as JSON', async () => {
  expect((await open(['--print'])).out).toBe(`${LINK}\n`);
  expect(JSON.parse((await open(['--json'])).out)).toEqual({
    url: WEB,
    link: LINK,
    expiresIn: 60,
    opened: false,
  });
});

it('makes the link for another address of the web UI', async () => {
  const at = (url: string) => open(['--print', '--web', url]);
  const { out, err } = await at('https://office.example.ts.net');
  expect(out).toBe('https://office.example.ts.net/sign-in#code=c0de\n');
  expect(err).not.toContain('ssh');
  expect(started).toHaveBeenCalled();
  for (const wrong of ['http://office', 'office', 'https://office/x']) {
    expect((await at(wrong)).code).toBe(EXIT.usage);
  }
});

it('has the browser remembered only when asked', async () => {
  await open(['--print']);
  await open(['--print', '--remember']);
  expect(api.asked.filter(a => a.includes('sign-in-link'))).toEqual([
    'POST /auth/sign-in-link {"remember":false}',
    'POST /auth/sign-in-link {"remember":true}',
  ]);
});

it('starts no web UI without a daemon', async () => {
  await api.close();
  expect((await open()).code).toBe(EXIT.unreachable);
  expect(started).not.toHaveBeenCalled();
});

describe('the office of a context', () => {
  const contexts = (web?: string) =>
    new ContextStore(home).add('home', {
      url: api.env.AI_OFFICE_URL!,
      token: 'aio_theirs',
      web_url: web,
    });
  const away = () => runCli(['open', '--print'], { home });

  it('is opened where its web UI is, and nothing is started here', async () => {
    contexts('https://office.example');
    const { out, err } = await away();
    expect(out).toBe('https://office.example/sign-in#code=c0de\n');
    expect(err).not.toContain('ssh');
    expect(started).not.toHaveBeenCalled();
  });

  it('needs the address of its web UI, before a link is made', async () => {
    contexts();
    const { code, err } = await away();
    expect(code).toBe(EXIT.usage);
    expect(err).toContain('--web <url>');
    expect(api.asked.join()).not.toContain('sign-in-link');
  });

  it('is opened at the address given, also when its context has none', async () => {
    contexts();
    const { out } = await runCli(
      ['open', '--print', '--web', 'https://office.example.ts.net'],
      { home }
    );
    expect(out).toBe('https://office.example.ts.net/sign-in#code=c0de\n');
    expect(started).not.toHaveBeenCalled();
  });

  it('gets that address from `context add --web`', async () => {
    const add = (web: string) =>
      runCli(
        [
          'context',
          'add',
          'home',
          '--token',
          't',
          '--web',
          web,
          '--url',
        ].concat('https://office:5300'),
        { home }
      );
    expect((await add('https://office.example')).err).toBe('');
    expect(new ContextStore(home).get('home')?.web_url).toBe(
      'https://office.example'
    );
    expect((await add('http://office.example')).out).toContain('plain HTTP');
    expect((await add('https://office.example/ui')).err).toContain(
      'only a scheme, host and port'
    );
  });
});

it('knows where to expect a browser', async () => {
  expect(browserCommand('darwin', {})).toEqual(['open']);
  expect(browserCommand('win32', {})?.[0]).toBe('rundll32.exe');
  expect(browserCommand('linux', {})).toBeUndefined();
  expect(browserCommand('darwin', { SSH_TTY: '/dev/pts/1' })).toBeUndefined();
  expect(await openBrowser(LINK, {}, 'linux')).toBe(false);
});
