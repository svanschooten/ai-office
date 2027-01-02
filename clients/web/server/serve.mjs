#!/usr/bin/env node
/**
 * Serves the built web UI and passes its API calls to the daemon, so that
 * page and API share one origin: the session cookie then needs no CORS.
 * No dependencies: Node's own http only.
 *
 *   ai-office-web [--port 5310] [--host 127.0.0.1] [--daemon http://127.0.0.1:5300]
 *                 [--allowed-host name]... [--tls-cert file --tls-key file]
 *                 [--trusted-proxy address]... [--record file]
 *
 * Each option can also be set as AI_OFFICE_WEB_PORT, AI_OFFICE_WEB_HOST,
 * AI_OFFICE_DAEMON, AI_OFFICE_WEB_ALLOWED_HOSTS (comma-separated),
 * AI_OFFICE_WEB_TLS_CERT, AI_OFFICE_WEB_TLS_KEY and
 * AI_OFFICE_WEB_TRUSTED_PROXY (comma-separated). For a daemon over TLS with
 * its own certificate authority, set NODE_EXTRA_CA_CERTS.
 *
 * Without --daemon it finds the daemon of this machine by the endpoint.json
 * in its home folder (AI_OFFICE_HOME, or ~/.ai-office), also after its port
 * changes, and checks its certificate by the fingerprint there. It then also
 * answers to the names in the daemon's own server.allowed_hosts.
 *
 * With --record it writes where it listens to that file, for as long as it
 * runs: `ai-office start --web` finds it by that.
 *
 * As the daemon does, it refuses an address other machines can reach unless
 * the connection is encrypted: by its own certificate, or by a proxy in
 * front of it that terminates TLS (--trusted-proxy). Signing in sends a
 * token, which must not cross a network in the clear.
 */
import { createHash, randomUUID, X509Certificate } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { connect as tlsConnect } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const USAGE =
  'Usage: ai-office-web [--port 5310] [--host 127.0.0.1] [--daemon http://127.0.0.1:5300] [--allowed-host name]... [--tls-cert file --tls-key file] [--trusted-proxy address]... [--record file]';

const { values: args } = parseArgs({
  options: {
    port: { type: 'string' },
    host: { type: 'string' },
    daemon: { type: 'string' },
    'allowed-host': { type: 'string', multiple: true },
    'tls-cert': { type: 'string' },
    'tls-key': { type: 'string' },
    'trusted-proxy': { type: 'string', multiple: true },
    record: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (args.help) {
  console.log(USAGE);
  process.exit(0);
}

/** Say what is wrong and stop, before anything listens. */
function fail(message) {
  console.error(message);
  process.exit(1);
}

const list = value => value?.split(',').map(s => s.trim()).filter(Boolean) ?? [];

const port = Number(args.port ?? process.env.AI_OFFICE_WEB_PORT ?? 5310);
const host = args.host ?? process.env.AI_OFFICE_WEB_HOST ?? '127.0.0.1';
const fixed = args.daemon ?? (process.env.AI_OFFICE_DAEMON || undefined);
const endpointFile = path.join(
  process.env.AI_OFFICE_HOME || path.join(homedir(), '.ai-office'),
  'endpoint.json'
);
let daemon = { url: new URL(fixed ?? 'http://127.0.0.1:5300') };

/** Where the daemon is now; where it last was while it restarts. */
function findDaemon() {
  if (fixed !== undefined) return daemon;
  try {
    const { url, fingerprint, allowedHosts } = JSON.parse(
      readFileSync(endpointFile, 'utf8')
    );
    if (url !== daemon.url.origin || fingerprint !== daemon.fingerprint) {
      const next = { url: new URL(url), fingerprint };
      if (fingerprint !== undefined) next.agent = pinned(fingerprint);
      daemon = next;
    }
    daemon.allowedHosts = allowedHosts;
  } catch {
    // Not there while no daemon runs
  }
  return daemon;
}

/**
 * Hands a connection over only once its certificate is the pinned one, so
 * that nothing, a token included, reaches anyone else.
 */
function pinned(fingerprint) {
  const agent = new https.Agent({ keepAlive: true, maxCachedSessions: 0 });
  agent.createConnection = (options, callback) => {
    // The fingerprint is checked instead of a chain of authorities
    // nosemgrep: bypass-tls-verification
    const socket = tlsConnect({ ...options, rejectUnauthorized: false });
    socket.once('error', callback);
    socket.once('secureConnect', () => {
      socket.off('error', callback);
      if (socket.getPeerCertificate().fingerprint256 === fingerprint) {
        callback(null, socket);
        return;
      }
      socket.destroy();
      callback(new Error("the daemon's certificate is not the one it recorded"));
    });
  };
  return agent;
}
const allowedHosts = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
  ...(host === '0.0.0.0' || host === '::' ? [] : [host]),
  ...(args['allowed-host'] ?? []),
  ...list(process.env.AI_OFFICE_WEB_ALLOWED_HOSTS),
]);

/** `::ffff:10.0.0.2` is `10.0.0.2`: one spelling for each address. */
function normalAddress(address) {
  const bare = address.replace(/^\[(.*)\]$/, '$1').toLowerCase();
  return bare.startsWith('::ffff:') && isIP(bare.slice(7)) === 4
    ? bare.slice(7)
    : bare;
}

function isLoopback(address) {
  const bare = normalAddress(address);
  return bare === 'localhost' || bare === '::1' || /^127\./.test(bare);
}

const certFile = args['tls-cert'] ?? process.env.AI_OFFICE_WEB_TLS_CERT;
const keyFile = args['tls-key'] ?? process.env.AI_OFFICE_WEB_TLS_KEY;
if ((certFile === undefined) !== (keyFile === undefined)) {
  fail('--tls-cert and --tls-key go together: give both, or neither.');
}
let tls;
if (certFile !== undefined && keyFile !== undefined) {
  try {
    tls = { cert: readFileSync(certFile), key: readFileSync(keyFile) };
  } catch (error) {
    fail(`Could not read the certificate or key: ${error.message}`);
  }
}

/** Proxies in front that terminate TLS; their X-Forwarded-For is believed. */
const trustedProxies = new Set(
  [
    ...(args['trusted-proxy'] ?? []),
    ...list(process.env.AI_OFFICE_WEB_TRUSTED_PROXY),
  ].map(address => {
    if (isIP(normalAddress(address)) === 0) {
      fail(`--trusted-proxy takes an IP address, not "${address}".`);
    }
    return normalAddress(address);
  })
);

// Mirrors the daemon's own rule (server.tls or server.trusted_proxy)
if (!isLoopback(host) && tls === undefined && trustedProxies.size === 0) {
  fail(
    `--host ${host} can be reached from other machines, but nothing encrypts the connection, and signing in sends a token. ` +
      'Give --tls-cert and --tls-key, or --trusted-proxy with the address of a proxy that terminates TLS (such as tailscale serve or Caddy), or use 127.0.0.1.'
  );
}

const API = '/api/v1/';
const root = path.resolve(fileURLToPath(new URL('../dist', import.meta.url)));
if (!existsSync(path.join(root, 'index.html'))) {
  console.error(`No build in ${root}: run \`npm run build\` first.`);
  process.exit(1);
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/** The page's inline scripts, allowed by their hash and nothing else. */
function contentSecurityPolicy() {
  const html = readFileSync(path.join(root, 'index.html'), 'utf8');
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    ([, body]) =>
      `'sha256-${createHash('sha256').update(body).digest('base64')}'`
  );
  return [
    "default-src 'self'",
    `script-src 'self' ${hashes.join(' ')}`,
    // Vue binds style attributes, e.g. a meter's width
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
  ].join('; ');
}

const PAGE_HEADERS = {
  'content-security-policy': contentSecurityPolicy(),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
};

/** Headers that belong to one connection, not to the request. */
const HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
]);

/** Who sent a request, as only this server or a trusted proxy can say. */
const FORWARDING = new Set([
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-proto',
  'x-forwarded-host',
  'x-real-ip',
]);

/**
 * Tell the daemon who is asking, so that it counts failed sign-ins and
 * requests per caller, not all of them against this server. What a client
 * claims is dropped; a trusted proxy's word is kept, with its own address
 * after it. The daemon believes these from its own machine, unless its
 * `server.trusted_proxy` is `false`, and from a `trusted_proxy` it names.
 */
function forwarding(req) {
  const from = normalAddress(req.socket.remoteAddress ?? '');
  const proxied = trustedProxies.has(from);
  const claimed = proxied ? req.headers['x-forwarded-for'] : undefined;
  const proto = proxied ? req.headers['x-forwarded-proto'] : undefined;
  return {
    'x-forwarded-for': claimed === undefined ? from : `${claimed}, ${from}`,
    'x-forwarded-proto':
      typeof proto === 'string' ? proto : tls === undefined ? 'http' : 'https',
  };
}

function hostAllowed(header) {
  if (header === undefined) return false;
  const name = header.replace(/:\d+$/, '').toLowerCase();
  return (
    allowedHosts.has(name) ||
    // As they are now: they change with the daemon's settings
    (findDaemon().allowedHosts ?? []).some(host => host.toLowerCase() === name)
  );
}

function refuse(res, status, message) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(message);
}

function proxy(req, res) {
  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (!HOP.has(name) && !FORWARDING.has(name)) headers[name] = value;
  }
  Object.assign(headers, forwarding(req));
  // The daemon accepts its own name only
  const { url, agent } = findDaemon();
  headers.host = url.host;
  const send = url.protocol === 'https:' ? https.request : http.request;
  const upstream = send(
    {
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[(.*)\]$/, '$1'),
      port: url.port,
      agent,
      method: req.method,
      path: req.url,
      headers,
    },
    answer => {
      const out = {};
      for (const [name, value] of Object.entries(answer.headers)) {
        if (!HOP.has(name)) out[name] = value;
      }
      res.writeHead(answer.statusCode ?? 502, out);
      // Streams, such as the event stream, pass as they come
      res.flushHeaders();
      // Cut off before its end: the page must hear of that too
      answer.on('error', () => res.destroy());
      answer.pipe(res);
    }
  );
  upstream.on('error', error => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        error: {
          code: 'bad_gateway',
          message: `The daemon at ${url.origin} is not reachable: ${error.message}`,
        },
      })
    );
  });
  // A page that stops listening ends the request to the daemon too
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

/**
 * A share that no service worker took (ADR-044), as in a browser without one.
 * What was posted is read only to be thrown away.
 */
function notShared(req, res) {
  req.resume();
  res.writeHead(405, {
    ...PAGE_HEADERS,
    allow: 'GET, HEAD',
    'content-type': TYPES['.html'],
    'cache-control': 'no-store',
  });
  res.end(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AI.Office</title>
<body style="font: 16px/1.5 system-ui, sans-serif; margin: 20vh auto 0; max-width: 28rem; padding: 0 24px">
<h1>That wasn't shared</h1>
<p>Nothing was kept or sent. Open the office on this device once and share it again, or add the file with the buttons where you type.</p>
<p><a href="/">Open the office</a></p>
</html>`);
}

function serveFile(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    refuse(res, 405, 'Method not allowed');
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    refuse(res, 400, 'Bad request');
    return;
  }
  const file = path.resolve(root, `.${pathname}`);
  const inside = file === root || file.startsWith(root + path.sep);
  let target = path.join(root, 'index.html');
  let descriptor;
  let size;
  // Files change under a running server, such as during an update
  try {
    if (inside && existsSync(file) && statSync(file).isFile()) {
      target = file;
    } else if (path.extname(pathname) !== '') {
      // A file that isn't there; any other path is the app's own
      refuse(res, 404, 'Not found');
      return;
    }
    // Opened before the answer starts, so that it can still say what is wrong
    descriptor = openSync(target, 'r');
    size = fstatSync(descriptor).size;
  } catch (error) {
    if (descriptor !== undefined) closeSync(descriptor);
    unreadable(error);
    refuse(res, 500, 'This file could not be read; try again in a moment');
    return;
  }
  const hashed = target.startsWith(path.join(root, 'assets') + path.sep);
  res.writeHead(200, {
    ...PAGE_HEADERS,
    'content-type': TYPES[path.extname(target)] ?? 'application/octet-stream',
    'content-length': size,
    'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (req.method === 'HEAD') {
    closeSync(descriptor);
    res.end();
    return;
  }
  // Failing half way cuts the connection: the browser must not take a part
  // for the whole
  const content = createReadStream(target, { fd: descriptor });
  content.on('error', unreadable);
  pipeline(content, res, () => {});
}

function unreadable(error) {
  console.error(`Could not read a file of the web UI: ${error.message}`);
}

/**
 * Behind a proxy that terminates TLS, plain HTTP is for that proxy and this
 * machine only: anyone else would send their token in the clear.
 */
function mayConnect(req) {
  if (tls !== undefined || trustedProxies.size === 0) return true;
  const from = req.socket.remoteAddress ?? '';
  return isLoopback(from) || trustedProxies.has(normalAddress(from));
}

function handle(req, res) {
  // Holds nothing to keep from anyone, and its own machine may ask from
  // another address than loopback
  if (req.url === '/web-health' && hostAllowed(req.headers.host)) {
    res.writeHead(200, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    });
    res.end(JSON.stringify({ status: 'ok', id }));
    return;
  }
  if (!mayConnect(req)) {
    refuse(res, 403, 'Connect through the TLS proxy, not to this server itself');
    return;
  }
  // Against DNS rebinding: only the names this server is known by
  if (!hostAllowed(req.headers.host)) {
    refuse(res, 421, 'Unknown host: add this name to server.allowed_hosts in the settings of the office, or start with --allowed-host');
    return;
  }
  if (req.url?.startsWith(API)) proxy(req, res);
  else if (req.method === 'POST' && req.url?.split('?')[0] === '/share') notShared(req, res);
  else serveFile(req, res);
}

/** Tells this server from any other that may listen here later. */
const id = randomUUID();

const server =
  tls === undefined
    ? http.createServer(handle)
    : https.createServer({ ...tls, minVersion: 'TLSv1.2' }, handle);

/** Say where it listens, and stop saying so when it ends. */
function keepRecord(file) {
  const everywhere = { '0.0.0.0': '127.0.0.1', '::': '::1' };
  const name = everywhere[host] ?? host;
  const record = {
    url: `${tls === undefined ? 'http' : 'https'}://${name.includes(':') ? `[${name}]` : name}:${port}`,
    pid: process.pid,
    id,
    fingerprint:
      tls === undefined
        ? undefined
        : new X509Certificate(tls.cert).fingerprint256,
  };
  // A service may be here before the daemon's first start made the folder
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // Whole at once, for whoever waits for it
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  renameSync(temporary, file);
  process.on('exit', () => {
    try {
      if (JSON.parse(readFileSync(file, 'utf8')).id === id) rmSync(file);
    } catch {
      // Gone already
    }
  });
}

server.on('error', error => {
  fail(
    error.code === 'EADDRINUSE'
      ? `Port ${port} on ${host} is taken by another program. Choose another with --port or AI_OFFICE_WEB_PORT.`
      : `Can not listen on ${host}:${port}: ${error.message}`
  );
});

server.listen(port, host, () => {
  if (args.record !== undefined) keepRecord(args.record);
  const shown = host.includes(':') ? `[${host}]` : host;
  console.log(
    `AI.Office web on ${tls === undefined ? 'http' : 'https'}://${shown}:${port}, passing the API to ${findDaemon().url.origin}`
  );
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close();
    process.exit(0);
  });
}
