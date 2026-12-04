#!/usr/bin/env node
/**
 * Serves the built web UI and passes its API calls to the daemon, so that
 * page and API share one origin: the session cookie then needs no CORS.
 * No dependencies: Node's own http only.
 *
 *   ai-office-web [--port 5310] [--host 127.0.0.1] [--daemon http://127.0.0.1:5300]
 *                 [--allowed-host name]...
 *
 * Each option can also be set as AI_OFFICE_WEB_PORT, AI_OFFICE_WEB_HOST,
 * AI_OFFICE_DAEMON and AI_OFFICE_WEB_ALLOWED_HOSTS (comma-separated). For a
 * daemon over TLS with its own certificate authority, set
 * NODE_EXTRA_CA_CERTS.
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    port: { type: 'string' },
    host: { type: 'string' },
    daemon: { type: 'string' },
    'allowed-host': { type: 'string', multiple: true },
    help: { type: 'boolean', short: 'h' },
  },
});

if (args.help) {
  console.log(
    'Usage: ai-office-web [--port 5310] [--host 127.0.0.1] [--daemon http://127.0.0.1:5300] [--allowed-host name]...'
  );
  process.exit(0);
}

const port = Number(args.port ?? process.env.AI_OFFICE_WEB_PORT ?? 5310);
const host = args.host ?? process.env.AI_OFFICE_WEB_HOST ?? '127.0.0.1';
const daemon = new URL(
  args.daemon ?? process.env.AI_OFFICE_DAEMON ?? 'http://127.0.0.1:5300'
);
const allowedHosts = new Set([
  'localhost',
  '127.0.0.1',
  '[::1]',
  ...(host === '0.0.0.0' || host === '::' ? [] : [host]),
  ...(args['allowed-host'] ?? []),
  ...(process.env.AI_OFFICE_WEB_ALLOWED_HOSTS?.split(',').filter(Boolean) ?? []),
]);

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

function hostAllowed(header) {
  if (header === undefined) return false;
  const name = header.replace(/:\d+$/, '').toLowerCase();
  return allowedHosts.has(name);
}

function refuse(res, status, message) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
  res.end(message);
}

function proxy(req, res) {
  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (!HOP.has(name)) headers[name] = value;
  }
  // The daemon accepts its own name only
  headers.host = daemon.host;
  const send = daemon.protocol === 'https:' ? https.request : http.request;
  const upstream = send(
    {
      protocol: daemon.protocol,
      hostname: daemon.hostname,
      port: daemon.port,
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
          message: `The daemon at ${daemon.origin} is not reachable: ${error.message}`,
        },
      })
    );
  });
  // A page that stops listening ends the request to the daemon too
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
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
  if (inside && existsSync(file) && statSync(file).isFile()) {
    target = file;
  } else if (path.extname(pathname) !== '') {
    // A file that isn't there; any other path is the app's own
    refuse(res, 404, 'Not found');
    return;
  }
  const hashed = target.startsWith(path.join(root, 'assets') + path.sep);
  res.writeHead(200, {
    ...PAGE_HEADERS,
    'content-type': TYPES[path.extname(target)] ?? 'application/octet-stream',
    'content-length': statSync(target).size,
    'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(target).pipe(res);
}

const server = http.createServer((req, res) => {
  // Against DNS rebinding: only the names this server is known by
  if (!hostAllowed(req.headers.host)) {
    refuse(res, 421, 'Unknown host: start with --allowed-host to allow it');
    return;
  }
  if (req.url?.startsWith(API)) proxy(req, res);
  else serveFile(req, res);
});

server.listen(port, host, () => {
  const shown = host.includes(':') ? `[${host}]` : host;
  console.log(
    `AI.Office web on http://${shown}:${port}, passing the API to ${daemon.origin}`
  );
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close();
    process.exit(0);
  });
}
