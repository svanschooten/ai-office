/** `start --web`, and what `stop`, `status` and `doctor` do with the web UI. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { readEndpoint } from '@svanschooten/ai-office-core/endpoint';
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

  it('stays until it is told to end, for `open` too', async () => {
    const stop = new AbortController();
    const ended = runCli(['start', '--web', '--stay'], {
      home,
      env: { AI_OFFICE_WEB_PORT: String(port) },
      interrupted: stop.signal,
      onOutput: out => {
        if (out.includes('Staying')) setTimeout(() => stop.abort(), 50);
      },
    });
    const { code, out } = await ended;
    expect(code).toBe(EXIT.ok);
    expect(out).toContain(`Web UI on http://127.0.0.1:${port}`);
    const opened = await cli(['open', '--start', '--stay', '--print']);
    // It would wait with nobody to read the link
    expect(opened.err).not.toBe('');
  });

  it('has the services installed for this office start it', async () => {
    const config = path.join(home, 'xdg');
    const env = { XDG_CONFIG_HOME: config, HOME: home };
    await cli(['office', 'service', 'install', '--user'], env);
    // A service that starts the daemon, in place of systemd: the record of ours
    const bin = path.join(home, 'bin');
    const endpoint = path.join(home, 'endpoint.json');
    // Named, as the command starts without a record of it
    const AI_OFFICE_PORT = new URL(readEndpoint(home)!.url).port;
    fs.renameSync(endpoint, `${endpoint}.off`);
    fs.mkdirSync(bin);
    fs.writeFileSync(
      path.join(bin, 'systemctl'),
      `#!/bin/sh\necho "$@" > ${home}/asked\nmv ${endpoint}.off ${endpoint}\n${process.execPath} ${entry} --record ${webRecordFile(home)} >/dev/null 2>&1 &\n`,
      { mode: 0o755 }
    );
    const PATH = `${bin}:/usr/bin:/bin`;
    const started = await cli(['start', '--web'], {
      ...env,
      PATH,
      AI_OFFICE_PORT,
    });
    expect(started.err).toBe('');
    expect(started.out).toBe(
      `The daemon runs already.\nThe web UI runs already, on http://127.0.0.1:${port}\n`
    );
    expect(fs.readFileSync(path.join(home, 'asked'), 'utf8')).toBe(
      '--user start ai-office.service ai-office-web.service\n'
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
    expect((await cli(['start', '--stay'])).err).toContain('goes with --web');
    expect(readWebRecord(home)).toBeUndefined();
  });
});

describe('stop', () => {
  it('ends the web UI too', async () => {
    await cli(['start', '--web']);
    // The daemon is this process: that it is gone is seen by its health
    fs.rmSync(path.join(home, 'endpoint.json'));
    // Once: a timer for each line of output would close the next test's daemon
    let closed: Promise<void> | undefined;
    const stopped = runCli(['stop'], {
      home,
      env: api.env,
      onOutput: out => {
        if (out.includes('Stopping the daemon')) {
          closed ??= new Promise<void>(resolve => {
            setTimeout(resolve, 300);
          }).then(() => api.close());
        }
      },
    });
    expect((await stopped).out).toContain('Web UI stopped.');
    await closed;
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
