// @vitest-environment node
/**
 * server/serve.mjs: serves the app, passes the API on to the daemon and
 * refuses what it should.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '..', 'dist');
const built = fs.existsSync(path.join(dist, 'index.html'));

let daemon: http.Server;
let server: ChildProcess;
let base: string;
const seen: http.IncomingHttpHeaders[] = [];

function get(url: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>(
    (resolve, reject) => {
      const target = new URL(url);
      http
        .get({ hostname: target.hostname, port: target.port, path: target.pathname + target.search, headers }, res => {
          let body = '';
          res.on('data', chunk => (body += chunk));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
        })
        .on('error', reject);
    }
  );
}

describe.skipIf(!built)('serve.mjs', () => {
  beforeAll(async () => {
    daemon = http.createServer((req, res) => {
      seen.push(req.headers);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ path: req.url }));
    });
    await new Promise<void>(resolve => daemon.listen(0, '127.0.0.1', resolve));
    const daemonPort = (daemon.address() as AddressInfo).port;
    const port = 20000 + Math.floor(Math.random() * 20000);
    base = `http://127.0.0.1:${port}`;
    server = spawn(process.execPath, [
      path.join(here, '..', 'server', 'serve.mjs'),
      '--port', String(port),
      '--daemon', `http://127.0.0.1:${daemonPort}`,
    ]);
    await new Promise<void>((resolve, reject) => {
      server.stdout?.once('data', () => resolve());
      server.once('exit', code => reject(new Error(`exited with ${code}`)));
    });
  });

  afterAll(() => {
    server?.kill();
    daemon?.close();
  });

  it('serves the app for any page of it, with a CSP', async () => {
    const answer = await get(`${base}/projects/abc`);
    expect(answer.status).toBe(200);
    expect(answer.body).toContain('<div id="app">');
    expect(answer.headers['content-security-policy']).toMatch(/script-src 'self' 'sha256-/);
  });

  it('passes API calls on to the daemon under its own host name', async () => {
    const answer = await get(`${base}/api/v1/office/status?x=1`, { cookie: 'aio_session=s' });
    expect(JSON.parse(answer.body)).toEqual({ path: '/api/v1/office/status?x=1' });
    const last = seen.at(-1)!;
    expect(last.host).toMatch(/^127\.0\.0\.1:\d+$/);
    expect(last.cookie).toBe('aio_session=s');
  });

  it('answers a missing file with 404, not the app', async () => {
    expect((await get(`${base}/assets/nothing.js`)).status).toBe(404);
  });

  it('serves nothing outside its build', async () => {
    const answer = await get(`${base}/%2e%2e/package.json`);
    expect(answer.body).not.toContain('"name"');
  });

  it('refuses a host name it does not know', async () => {
    expect((await get(`${base}/`, { host: 'evil.example' })).status).toBe(421);
  });
});
