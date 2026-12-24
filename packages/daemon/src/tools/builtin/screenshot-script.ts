/**
 * What `take_screenshot` runs in the sandbox, with `node -`: it serves a
 * folder of the project to a browser, on the sandbox's own loopback, and
 * saves what the page looks like. It speaks to the browser over a pipe, so
 * the image needs Node.js and a Chromium, and nothing else.
 */

/** What the script is told, as JSON in its first argument. */
export interface ScreenshotOrder {
  /** Folder that is the site's `/`, relative to the project. */
  folder: string;
  /** Address of the page on that site, starting with `/`. */
  page: string;
  /** Where the PNG goes, relative to the project. */
  save: string;
  width: number;
  height: number;
  /** The whole page rather than its top, up to `maxHeight` pixels. */
  full: boolean;
  maxHeight: number;
  maxBytes: number;
}

/** What the script prints, as JSON on its last line. */
export const SCREENSHOT_SCRIPT = String.raw`
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const order = JSON.parse(process.argv[2]);
const project = process.cwd();
const site = path.resolve(project, order.folder);
const problems = [];
const report = text => {
  const line = String(text).replace(/\s+/g, ' ').trim().slice(0, 300);
  if (line !== '' && problems.length < 20 && !problems.includes(line)) problems.push(line);
};
let browser;
let profile;
let finished = false;
const finish = result => {
  if (finished) return;
  finished = true;
  fs.writeSync(1, '\n' + JSON.stringify(result) + '\n');
  const end = () => {
    // Its other processes may write for a moment longer
    try { if (profile) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } catch {}
    process.exit(0);
  };
  if (!browser || browser.pid === undefined || browser.exitCode !== null || browser.signalCode !== null) return end();
  browser.once('exit', end);
  browser.kill('SIGKILL');
  setTimeout(end, 2000);
};
const fail = error => finish({ error: String((error && error.message) || error).slice(0, 500), problems });
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function findBrowser() {
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH || '/ms-playwright';
  const names = ['chrome-headless-shell', 'headless_shell', 'chrome'];
  const list = dir => { try { return fs.readdirSync(dir).sort().reverse(); } catch { return []; } };
  for (const kind of ['chromium_headless_shell-', 'chromium-']) {
    for (const version of list(root).filter(d => d.startsWith(kind))) {
      for (const dir of list(path.join(root, version))) {
        for (const name of names) {
          const file = path.join(root, version, dir, name);
          if (fs.existsSync(file)) return file;
        }
      }
    }
  }
  for (const dir of [...(process.env.PATH || '').split(':'), '/headless-shell']) {
    for (const name of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'headless-shell']) {
      const file = path.join(dir, name);
      if (fs.existsSync(file)) return file;
    }
  }
  throw new Error('NO_BROWSER');
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg',
};
let note;
const statOf = file => { try { return fs.statSync(file); } catch { return undefined; } };
const server = http.createServer((req, res) => {
  let at;
  try { at = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { at = '/'; }
  // The path of a URL never goes above its root
  let file = path.join(site, path.posix.normalize('/' + at));
  let stat = statOf(file);
  if (stat && stat.isDirectory()) {
    if (!at.endsWith('/')) { res.writeHead(302, { location: encodeURI(at) + '/' }).end(); return; }
    file = path.join(file, 'index.html');
    stat = statOf(file);
  }
  // A route of a single-page application is no file
  const home = path.join(site, 'index.html');
  if (!stat && path.extname(at) === '' && at !== '/' && statOf(home)) {
    if (at === decodeURI(new URL(order.page, 'http://localhost').pathname)) note = 'There is no file for ' + at + ': index.html was shown, as for a route of a single-page application';
    file = home;
    stat = statOf(home);
  }
  if (!stat || !stat.isFile()) { res.writeHead(404).end('Not found'); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': stat.size });
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
});

async function main() {
  profile = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'browser-'));
  browser = spawn(findBrowser(), [
    '--headless', '--no-sandbox', '--remote-debugging-pipe', '--user-data-dir=' + profile, '--disable-gpu',
    '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--hide-scrollbars', '--mute-audio', '--no-first-run',
    '--disable-background-networking', '--disable-component-update', '--disable-extensions', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  let said = '';
  browser.stderr.on('data', chunk => { said = (said + chunk).slice(-2000); });
  browser.on('error', fail);
  browser.on('exit', code => fail('The browser stopped (' + code + '): ' + said.trim().split('\n').pop()));
  const waiting = new Map();
  const heard = {};
  let last = 0;
  let rest = Buffer.alloc(0);
  browser.stdio[3].on('error', () => {});
  browser.stdio[4].on('data', chunk => {
    rest = Buffer.concat([rest, chunk]);
    for (let end; (end = rest.indexOf(0)) !== -1;) {
      const message = JSON.parse(rest.toString('utf8', 0, end));
      rest = rest.subarray(end + 1);
      if (message.id !== undefined) {
        const { resolve, reject } = waiting.get(message.id);
        waiting.delete(message.id);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      } else if (heard[message.method]) heard[message.method](message.params);
    }
  });
  let sessionId;
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    waiting.set(++last, { resolve, reject });
    browser.stdio[3].write(JSON.stringify({ id: last, method, params, sessionId }) + '\0');
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://localhost:' + server.address().port;
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  sessionId = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;

  const shown = url => String(url).startsWith(origin) ? url.slice(origin.length) : String(url).slice(0, 200);
  const open = new Map();
  let status;
  let loaded;
  const load = new Promise(resolve => { loaded = resolve; });
  heard['Page.loadEventFired'] = () => loaded();
  heard['Page.javascriptDialogOpening'] = ({ type, message }) => {
    report('The page opened a dialog (' + type + '): ' + message);
    send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
  };
  heard['Runtime.exceptionThrown'] = ({ exceptionDetails: e }) =>
    report('Error: ' + ((e.exception && e.exception.description) || e.text).split('\n')[0] + (e.url ? ' (' + shown(e.url) + ':' + (e.lineNumber + 1) + ')' : ''));
  heard['Runtime.consoleAPICalled'] = ({ type, args }) => {
    if (type === 'error' || type === 'assert') report('console.error: ' + args.map(a => a.value !== undefined ? a.value : a.description || a.type).join(' '));
  };
  heard['Network.requestWillBeSent'] = ({ requestId, request }) => open.set(requestId, request.url);
  heard['Network.responseReceived'] = ({ type, response }) => {
    if (type === 'Document' && status === undefined) { status = response.status; return; }
    // Browsers ask for it by themselves
    if (response.status >= 400 && !response.url.endsWith('/favicon.ico')) report(response.status + ' for ' + shown(response.url));
  };
  heard['Network.loadingFinished'] = ({ requestId }) => open.delete(requestId);
  heard['Network.loadingFailed'] = ({ requestId, errorText, canceled }) => {
    if (!canceled && open.has(requestId)) report('Not loaded: ' + shown(open.get(requestId)) + ' (' + errorText + ')');
    open.delete(requestId);
  };
  await Promise.all(['Page.enable', 'Runtime.enable', 'Network.enable'].map(m => send(m)));
  const { width, height } = order;
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const { errorText } = await send('Page.navigate', { url: origin + order.page });
  if (errorText) throw new Error('The page could not be opened: ' + errorText);
  if ((await Promise.race([load, sleep(20000).then(() => 'late')])) === 'late') report('The page was still loading after 20 seconds');
  if (status === 404) throw new Error('NO_PAGE');
  // What scripts load and draw once the page is there
  for (let quiet = 0, i = 0; quiet < 5 && i < 50; i++) {
    await sleep(100);
    quiet = open.size === 0 ? quiet + 1 : 0;
  }

  const look = expression => send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }).then(r => r.result.value);
  const title = String((await look('document.title')) || '').slice(0, 200);
  const { cssContentSize } = await send('Page.getLayoutMetrics');
  const whole = Math.ceil(cssContentSize.height);
  const tall = order.full ? Math.min(Math.max(whole, height), order.maxHeight) : height;
  let image;
  let scale = 1;
  for (;; scale *= 0.7) {
    const { data } = await send('Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: order.full, clip: { x: 0, y: 0, width, height: tall, scale },
    });
    image = Buffer.from(data, 'base64');
    if (image.length <= order.maxBytes) break;
    if (scale < 0.1) throw new Error('The picture stays larger than the ' + order.maxBytes + ' bytes a file may be');
  }
  const target = path.resolve(project, order.save);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, image);
  finish({
    title, width: image.readUInt32BE(16), height: image.readUInt32BE(20), page_height: whole,
    problems, ...(note === undefined ? {} : { note }),
  });
}
main().catch(fail);
`;
