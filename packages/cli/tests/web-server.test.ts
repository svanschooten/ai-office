/** `start --web`, and what `stop`, `status` and `doctor` do with the web UI. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { EXIT } from '../src/errors';
import { readWebRecord, stopWeb, webRecordFile } from '../src/web-server';
import { runCli } from '../../../tests/helpers/cli';
import { StubApi, stubApi } from '../../../tests/helpers/stub-api';

/** The web UI's own server, next to a page that needs no build. */
let entry = '';
vi.mock('../src/web-entry', () => ({ webEntry: () => entry }));

let home: string;
let api: StubApi;
let port: number;

const freePort = () =>
  new Promise<number>(resolve => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port: free } = server.address() as net.AddressInfo;
      server.close(() => resolve(free));
    });
  });

beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-web-'));
  entry = path.join(home, 'web', 'server', 'serve.mjs');
  fs.mkdirSync(path.dirname(entry), { recursive: true });
  fs.copyFileSync(
    path.resolve(__dirname, '../../../clients/web/server/serve.mjs'),
    entry
  );
  fs.mkdirSync(path.join(home, 'web', 'dist'));
  fs.writeFileSync(path.join(home, 'web', 'dist', 'index.html'), '<p>office');
  port = await freePort();
  api = await stubApi(route => {
    if (route === 'GET /health') return { body: { status: 'ok' } };
    if (route === 'POST /office/stop') return { body: { message: 'Bye' } };
    if (route === 'GET /office/doctor') return { body: { checks: [] } };
    return {
      status: 404,
      body: { error: { code: 'not_found', message: `No ${route}` } },
    };
  });
  // A daemon that runs: the stub, in this process
  fs.writeFileSync(
    path.join(home, 'endpoint.json'),
    JSON.stringify({ url: api.env.AI_OFFICE_URL, pid: process.pid })
  );
});

afterEach(async () => {
  await stopWeb(home);
  await api.close();
  fs.rmSync(home, { recursive: true, force: true });
});

const cli = (args: string[], env: NodeJS.ProcessEnv = {}) =>
  runCli(args, {
    home,
    env: { AI_OFFICE_WEB_PORT: String(port), ...env },
  });

describe('start --web', () => {
  it('starts the web UI beside a daemon that runs, once', async () => {
    const first = await cli(['start', '--web']);
    expect({ code: first.code, err: first.err }).toEqual({
      code: EXIT.ok,
      err: '',
    });
    const url = `http://127.0.0.1:${port}`;
    expect(first.out).toBe(`The daemon runs already.\nWeb UI on ${url}\n`);
    expect(await (await fetch(url)).text()).toBe('<p>office');
    const { pid } = readWebRecord(home)!;

    const again = await cli(['start', '--web', '--json']);
    expect(JSON.parse(again.out)).toEqual({ state: 'running', web: { url } });
    expect(readWebRecord(home)!.pid).toBe(pid);

    expect((await cli(['status'])).out).toContain(`Web UI on ${url}`);
    expect((await cli(['office', 'doctor'])).out).toContain(
      `web UI: Answers on ${url}`
    );
  });

  it('says which port is taken', async () => {
    const taken = net.createServer().listen(port, '127.0.0.1');
    await new Promise(resolve => taken.once('listening', resolve));
    try {
      const failed = await cli(['start', '--web']);
      expect(failed.code).toBe(EXIT.usage);
      expect(failed.err).toContain(`Port ${port} on 127.0.0.1 is taken`);
      expect(failed.err).toContain('AI_OFFICE_WEB_PORT');
    } finally {
      taken.close();
    }
  });

  it('takes no --foreground or other machine with it', async () => {
    const both = await cli(['start', '--web', '--foreground']);
    expect(both.err).toContain('leave out --foreground');
    const away = await cli(['--context', 'away', 'start', '--web']);
    expect(away.err).toContain('the daemon of this machine');
    expect(readWebRecord(home)).toBeUndefined();
  });
});

describe('stop', () => {
  it('ends the web UI too', async () => {
    await cli(['start', '--web']);
    // The daemon is this process: that it is gone is seen by its health
    fs.rmSync(path.join(home, 'endpoint.json'));
    const stopped = runCli(['stop'], {
      home,
      env: api.env,
      onOutput: out => {
        if (out.includes('Stopping the daemon')) {
          setTimeout(() => void api.close(), 300);
        }
      },
    });
    expect((await stopped).out).toContain('Web UI stopped.');
    expect(fs.existsSync(webRecordFile(home))).toBe(false);
    await expect(fetch(`http://127.0.0.1:${port}`)).rejects.toThrow();
  });

  it('leaves another program with the number of one that crashed', async () => {
    // This test's own process has the number now, and must live
    const record = { url: api.env.AI_OFFICE_URL, pid: process.pid, id: 'x' };
    fs.writeFileSync(webRecordFile(home), JSON.stringify(record));
    expect(await stopWeb(home)).toBe(false);
    expect((await cli(['status'])).out).toContain('does not answer');
    expect((await cli(['office', 'doctor'])).out).toContain(
      'web UI: Does not answer'
    );
  });
});
