// @vitest-environment node
/**
 * server/serve.mjs: serves the app, passes the API on to the daemon and
 * refuses what it should.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as https from 'node:https';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '..', 'dist');
const built = fs.existsSync(path.join(dist, 'index.html'));
const serveScript = path.join(here, '..', 'server', 'serve.mjs');

/** Not the office of whoever runs the tests. */
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aio-web-home-'));
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));
const env = { ...process.env, AI_OFFICE_HOME: home, AI_OFFICE_DAEMON: '' };

const freePort = () => 20000 + Math.floor(Math.random() * 20000);

/** Start the server; resolves once it listens, rejects if it exits first. */
function start(
  args: string[],
  script = serveScript,
  nodeArgs: string[] = []
): Promise<ChildProcess> {
  const child = spawn(process.execPath, [...nodeArgs, script, ...args], { env });
  return new Promise((resolve, reject) => {
    child.stdout?.once('data', () => resolve(child));
    child.once('exit', code => reject(new Error(`exited with ${code}`)));
  });
}

/** Run the server to its end: how it exited and what it said. */
function refusal(args: string[]): Promise<{ code: number | null; stderr: string }> {
  const child = spawn(process.execPath, [serveScript, ...args], { env });
  let stderr = '';
  child.stderr?.on('data', chunk => (stderr += chunk));
  return new Promise(resolve => {
    child.once('exit', code => resolve({ code, stderr }));
    // Listening means it was not refused
    child.stdout?.once('data', () => child.kill());
  });
}

let daemon: http.Server;
let server: ChildProcess;
let base: string;
let daemonUrl: string;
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

function formWithFile() {
  const form = new FormData();
  form.append('files', new File([new Uint8Array(2_000_000)], 'a.jpg', { type: 'image/jpeg' }));
  return form;
}

describe.skipIf(!built)('serve.mjs', () => {
  beforeAll(async () => {
    daemon = http.createServer((req, res) => {
      seen.push(req.headers);
      if (req.url?.endsWith('/cut') === true) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('id: 1\n\n');
        setTimeout(() => res.destroy(), 50);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ path: req.url }));
    });
    await new Promise<void>(resolve => daemon.listen(0, '127.0.0.1', resolve));
    const daemonPort = (daemon.address() as AddressInfo).port;
    daemonUrl = `http://127.0.0.1:${daemonPort}`;
    const port = freePort();
    base = `http://127.0.0.1:${port}`;
    server = await start(['--port', String(port), '--daemon', daemonUrl]);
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

  it('serves what makes it an app, and never an old service worker', async () => {
    const worker = await get(`${base}/sw.js`);
    expect(worker.headers).toMatchObject({ 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
    const manifest = await get(`${base}/app.webmanifest`);
    expect(manifest.headers['content-type']).toBe('application/manifest+json');
    for (const { src } of (JSON.parse(manifest.body) as { icons: { src: string }[] }).icons) {
      expect((await get(`${base}${src}`)).headers['content-type']).toBe('image/png');
    }
  });

  it('asks Android to share photos and files to the address the service worker takes', async () => {
    const { share_target: target } = JSON.parse((await get(`${base}/app.webmanifest`)).body) as {
      share_target: { action: string; method: string; enctype: string; params: { files: { name: string; accept: string[] }[] } };
    };
    expect(target).toMatchObject({ action: '/share', method: 'POST', enctype: 'multipart/form-data' });
    // No title, text or link is asked for
    expect(Object.keys(target.params)).toEqual(['files']);
    expect(target.params.files[0]!.name).toBe('files');
    expect(target.params.files[0]!.accept).toContain('image/jpeg');
    expect(target.params.files[0]!.accept).not.toContain('text/*');
  });

  it('answers a share without a service worker with a plain page, and passes nothing on', async () => {
    const before = seen.length;
    const answer = await fetch(`${base}/share`, { method: 'POST', body: formWithFile() });
    expect(answer.status).toBe(405);
    expect(answer.headers.get('content-type')).toContain('text/html');
    expect(await answer.text()).toContain('Nothing was kept or sent.');
    expect(seen).toHaveLength(before);
    // The address itself is the app's
    expect((await get(`${base}/share`)).body).toContain('<div id="app">');
  });

  it('keeps its record in a folder that is not there yet', async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'aio-web-record-'));
    const record = path.join(folder, 'office', 'web.json');
    const other = await start(['--port', String(freePort()), '--daemon', daemonUrl, '--record', record]);
    try {
      expect(JSON.parse(fs.readFileSync(record, 'utf8'))).toMatchObject({ pid: other.pid });
    } finally {
      other.kill();
      fs.rmSync(folder, { recursive: true });
    }
  });

  it('passes API calls on to the daemon under its own host name', async () => {
    const answer = await get(`${base}/api/v1/office/status?x=1`, { cookie: 'aio_session=s' });
    expect(JSON.parse(answer.body)).toEqual({ path: '/api/v1/office/status?x=1' });
    const last = seen.at(-1)!;
    expect(last.host).toMatch(/^127\.0\.0\.1:\d+$/);
    expect(last.cookie).toBe('aio_session=s');
  });

  it('cuts a stream off when the daemon does', async () => {
    const ended = await new Promise<string>((resolve, reject) => {
      http
        .get(`${base}/api/v1/cut`, res => {
          res.resume();
          res.on('error', () => resolve('cut off'));
          res.on('end', () => resolve('ended'));
        })
        .on('error', reject);
    });
    expect(ended).toBe('cut off');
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

  it('tells the daemon who is asking, not what the client claims', async () => {
    await get(`${base}/api/v1/office/status`, {
      'x-forwarded-for': '203.0.113.9',
      'x-forwarded-proto': 'https',
      forwarded: 'for=203.0.113.9',
    });
    const last = seen.at(-1)!;
    expect(last['x-forwarded-for']).toBe('127.0.0.1');
    expect(last['x-forwarded-proto']).toBe('http');
    expect(last.forwarded).toBeUndefined();
  });

  it('keeps the address a trusted proxy passes on', async () => {
    const port = freePort();
    const proxied = await start([
      '--port', String(port),
      '--daemon', daemonUrl,
      '--trusted-proxy', '127.0.0.1',
    ]);
    try {
      await get(`http://127.0.0.1:${port}/api/v1/office/status`, {
        'x-forwarded-for': '203.0.113.9',
        'x-forwarded-proto': 'https',
      });
      const last = seen.at(-1)!;
      expect(last['x-forwarded-for']).toBe('203.0.113.9, 127.0.0.1');
      expect(last['x-forwarded-proto']).toBe('https');
    } finally {
      proxied.kill();
    }
  });

  it.skipIf(!hasOpenssl())('follows the daemon of this machine, whose certificate it checks', async () => {
    const cert = path.join(home, 'cert.pem');
    const key = path.join(home, 'key.pem');
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
      '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=ai-office',
    ], { stdio: 'ignore' });
    const asked: (string | undefined)[] = [];
    const moved = https.createServer(
      { cert: fs.readFileSync(cert), key: fs.readFileSync(key) },
      (req, res) => {
        asked.push(req.headers.cookie);
        res.end('moved');
      }
    );
    await new Promise<void>(resolve => moved.listen(0, '127.0.0.1', resolve));
    const url = `https://127.0.0.1:${(moved.address() as AddressInfo).port}`;
    const { fingerprint256 } = new X509Certificate(fs.readFileSync(cert));
    const at = (endpoint: object) =>
      fs.writeFileSync(path.join(home, 'endpoint.json'), JSON.stringify(endpoint));
    const port = freePort();
    at({ url: daemonUrl, pid: 1, allowedHosts: ['Office.example'] });
    const following = await start(['--port', String(port)]);
    const ask = () => get(`http://127.0.0.1:${port}/api/v1/x`, { cookie: 'aio_session=s' });
    try {
      expect((await ask()).body).toContain('/api/v1/x');
      // The names of the daemon are its names too, as long as they are
      const named = async () =>
        (await get(`http://127.0.0.1:${port}/`, { host: 'office.example:8443' })).status;
      expect(await named()).toBe(200);
      at({ url: daemonUrl, pid: 1, allowedHosts: [] });
      expect(await named()).toBe(421);
      at({ url, pid: 1, fingerprint: fingerprint256 });
      expect((await ask()).body).toBe('moved');
      // Gone while it restarts: still where it was
      fs.rmSync(path.join(home, 'endpoint.json'));
      expect((await ask()).body).toBe('moved');
      expect(asked).toHaveLength(2);
      at({ url, pid: 1, fingerprint: 'AA:BB' });
      expect((await ask()).status).toBe(502);
      expect(asked).toHaveLength(2);
    } finally {
      following.kill();
      moved.close();
      moved.closeAllConnections();
    }
  });

  it('refuses an address other machines reach without encryption', async () => {
    const answer = await refusal(['--port', String(freePort()), '--host', '0.0.0.0']);
    expect(answer.code).toBe(1);
    expect(answer.stderr).toContain('nothing encrypts the connection');
  });

  it('starts on such an address behind a trusted TLS proxy', async () => {
    const port = freePort();
    const proxied = await start([
      '--port', String(port),
      '--host', '0.0.0.0',
      '--daemon', daemonUrl,
      '--trusted-proxy', '127.0.0.1',
    ]);
    proxied.kill();
  });

  it('refuses a certificate without its key', async () => {
    const answer = await refusal(['--port', String(freePort()), '--tls-cert', 'cert.pem']);
    expect(answer.code).toBe(1);
    expect(answer.stderr).toContain('go together');
  });

  it('refuses a trusted proxy that is not an address', async () => {
    const answer = await refusal([
      '--port', String(freePort()),
      '--trusted-proxy', 'proxy.example',
    ]);
    expect(answer.code).toBe(1);
    expect(answer.stderr).toContain('takes an IP address');
  });

  it.skipIf(!hasOpenssl())('serves HTTPS with its own certificate', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aio-web-tls-'));
    const cert = path.join(dir, 'cert.pem');
    const key = path.join(dir, 'key.pem');
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
      '-nodes', '-keyout', key, '-out', cert, '-days', '1',
      '-subj', '/CN=localhost',
    ], { stdio: 'ignore' });
    const port = freePort();
    const secure = await start([
      '--port', String(port),
      '--host', '0.0.0.0',
      '--daemon', daemonUrl,
      '--tls-cert', cert,
      '--tls-key', key,
    ]);
    try {
      const answer = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        https
          .get(
            { hostname: '127.0.0.1', port, path: '/api/v1/office/status', rejectUnauthorized: false },
            res => {
              let body = '';
              res.on('data', chunk => (body += chunk));
              res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
            }
          )
          .on('error', reject);
      });
      expect(answer.status).toBe(200);
      expect(seen.at(-1)!['x-forwarded-proto']).toBe('https');
    } finally {
      secure.kill();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

function hasOpenssl(): boolean {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// A copy of the server with a build of its own, to break that build
describe('serve.mjs, when it cannot read a file', () => {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'aio-web-copy-'));
  const index = path.join(copy, 'dist', 'index.html');
  const page = '<div id="app"></div>';
  let broken: ChildProcess;
  let url: string;

  beforeAll(async () => {
    fs.mkdirSync(path.join(copy, 'server'));
    fs.mkdirSync(path.join(copy, 'dist'));
    fs.copyFileSync(serveScript, path.join(copy, 'server', 'serve.mjs'));
    fs.writeFileSync(index, page);
    fs.writeFileSync(path.join(copy, 'dist', 'half.js'), 'x'.repeat(200_000));
    // Makes reading half.js fail after its first part
    const preload = path.join(copy, 'preload.cjs');
    fs.writeFileSync(
      preload,
      `const fs = require('node:fs');
       const real = fs.createReadStream;
       fs.createReadStream = (file, options) => {
         const stream = real(file, options);
         if (String(file).endsWith('half.js')) {
           stream.once('data', () => stream.destroy(new Error('the disk gave up')));
         }
         return stream;
       };
       require('node:module').syncBuiltinESMExports();`
    );
    const port = freePort();
    url = `http://127.0.0.1:${port}`;
    broken = await start(
      ['--port', String(port), '--daemon', 'http://127.0.0.1:1'],
      path.join(copy, 'server', 'serve.mjs'),
      ['--require', preload]
    );
  });

  afterAll(() => {
    broken?.kill();
    fs.rmSync(copy, { recursive: true, force: true });
  });

  it('answers with an error while the file is gone, and goes on', async () => {
    fs.renameSync(index, `${index}.away`);
    expect((await get(`${url}/`)).status).toBe(500);
    fs.renameSync(`${index}.away`, index);
    expect((await get(`${url}/`)).body).toBe(page);
  });

  // Root reads everything
  it.skipIf(process.getuid?.() === 0)('answers with an error for a file it may not read', async () => {
    fs.chmodSync(index, 0);
    expect((await get(`${url}/`)).status).toBe(500);
    fs.chmodSync(index, 0o600);
    expect((await get(`${url}/`)).body).toBe(page);
  });

  it('cuts the answer off when reading fails half way, and goes on', async () => {
    const ended = await new Promise<string>(resolve => {
      http
        .get(`${url}/half.js`, res => {
          res.resume();
          res.on('error', () => resolve('cut off'));
          res.on('end', () => resolve(res.complete ? 'ended' : 'cut off'));
        })
        .on('error', () => resolve('cut off'));
    });
    expect(ended).toBe('cut off');
    expect((await get(`${url}/`)).body).toBe(page);
  });
});
