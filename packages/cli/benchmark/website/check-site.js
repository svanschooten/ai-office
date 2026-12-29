/**
 * node check-site.js <folder>: opens index.html of the folder in a browser, as
 * wide as a phone and as a desktop, and says what is wrong with it. Exits with
 * 1 when something is. With --json it prints what it saw instead.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const args = process.argv.slice(2);
const json = args.includes('--json');
const folder = args.find(arg => !arg.startsWith('--')) ?? '.';
const root = path.resolve(folder);
const SIZES = { phone: 390, desktop: 1440 };
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

/** Runs in the browser: opens the page at each size and reports on it. */
async function look(sizes) {
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const seen = {};
  for (const [name, width] of Object.entries(sizes)) {
    const frame = document.createElement('iframe');
    frame.style.cssText = `width:${width}px;height:900px;border:0`;
    frame.src = '/index.html';
    const loaded = new Promise(resolve => (frame.onload = resolve));
    document.body.append(frame);
    await Promise.race([loaded, pause(8000)]);
    const page = frame.contentDocument;
    const view = frame.contentWindow;
    const images = [...page.images];
    for (const image of images) image.loading = 'eager';
    await Promise.race([
      Promise.all(images.map(image => image.decode().catch(() => {}))),
      pause(4000),
    ]);
    await pause(200);
    const html = page.documentElement;
    const shown = element => {
      const box = element.getBoundingClientRect();
      const style = view.getComputedStyle(element);
      return box.width > 0 && box.height > 0 && style.visibility !== 'hidden';
    };
    seen[name] = {
      tooWide: Math.max(0, html.scrollWidth - html.clientWidth),
      images: images.map(image => ({
        src: image.getAttribute('src') ?? '',
        alt: image.getAttribute('alt'),
        shown: shown(image) && image.naturalWidth > 0,
      })),
      title: page.title.trim(),
      headings: [...page.querySelectorAll('h1')].filter(shown).length,
      lists: [...page.querySelectorAll('ol, ul')].map(
        list => [...list.children].filter(shown).length
      ),
      sections: [...page.querySelectorAll('h3')].filter(shown).length,
      links: [...page.querySelectorAll('a[href]')]
        .filter(shown)
        .map(link => link.getAttribute('href')),
      brokenLinks: [...page.querySelectorAll('a[href^="#"]')]
        .map(link => link.getAttribute('href').slice(1))
        .filter(id => id && id !== 'top' && !page.getElementById(id)),
    };
    frame.remove();
  }
  await fetch('/__seen', { method: 'POST', body: JSON.stringify(seen) });
}

function browser() {
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH || '/ms-playwright';
  const list = dir => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);
  for (const version of list(base).filter(d => /^chromium/.test(d))) {
    for (const dir of list(path.join(base, version))) {
      for (const name of [
        'chrome-headless-shell',
        'headless_shell',
        'chrome',
      ]) {
        const file = path.join(base, version, dir, name);
        if (fs.existsSync(file)) return file;
      }
    }
  }
  throw new Error('There is no browser here');
}

/** What the browser saw, and the files it asked for that it could not have. */
function open() {
  const missing = new Set();
  return new Promise((resolve, reject) => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
    let child;
    const end = (error, seen) => {
      clearTimeout(timer);
      child?.kill('SIGKILL');
      server.close();
      server.closeAllConnections();
      if (error) reject(error);
      else resolve({ seen, missing: [...missing] });
    };
    const timer = setTimeout(
      () => end(new Error('The page took longer than 40 seconds')),
      40_000
    );
    const server = http.createServer((req, res) => {
      const at = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (at === '/__look') {
        res.writeHead(200, { 'content-type': TYPES['.html'] });
        res.end(
          `<!doctype html><body><script>(${look})(${JSON.stringify(SIZES)}).catch(e => fetch('/__seen', { method: 'POST', body: JSON.stringify({ error: String(e) }) }))</script>`
        );
        return;
      }
      if (at === '/__seen' && req.method === 'POST') {
        let body = '';
        req.on('data', chunk => (body += chunk));
        req.on('end', () => {
          res.end();
          const seen = JSON.parse(body);
          end(seen.error && new Error(seen.error), seen);
        });
        return;
      }
      const file = path.join(root, path.posix.normalize(`/${at}`));
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        if (at !== '/favicon.ico') missing.add(at.slice(1));
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, {
        'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      try {
        child = spawn(
          browser(),
          [
            '--headless',
            '--no-sandbox',
            '--disable-gpu',
            '--disable-dev-shm-usage',
            '--remote-debugging-port=0',
            '--window-size=1600,1000',
            `--user-data-dir=${profile}`,
            `http://127.0.0.1:${server.address().port}/__look`,
          ],
          { stdio: 'ignore' }
        );
        child.on('error', end);
      } catch (error) {
        end(error);
      }
    });
  });
}

/** Everything the page loads from elsewhere, from its text. */
function external(files) {
  return files.flatMap(file => {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    return [
      ...text.matchAll(
        /(?:\ssrc\s*=\s*["']?|<link\b[^>]*\shref\s*=\s*["']?|url\(\s*["']?|@import\s+["'])((?:https?:)?\/\/[^"')\s>]+)/gi
      ),
    ].map(match => `${file} loads ${match[1]}`);
  });
}

async function main() {
  const report = { faults: [] };
  if (!fs.existsSync(path.join(root, 'index.html'))) {
    report.faults.push(`There is no ${path.join(folder, 'index.html')}`);
    return report;
  }
  const { seen, missing } = await open();
  report.seen = seen;
  report.missing = missing;
  report.external = external(
    fs.readdirSync(root).filter(name => /\.(html|css)$/.test(name))
  );
  for (const file of missing) report.faults.push(`${file} is missing`);
  for (const line of report.external) {
    report.faults.push(`${line}, but everything must come with the page`);
  }
  for (const [size, page] of Object.entries(seen)) {
    if (page.tooWide > 1) {
      report.faults.push(
        `On a ${size} the page is ${page.tooWide} pixels too wide, so it scrolls sideways`
      );
    }
    for (const image of page.images) {
      if (!image.shown) {
        report.faults.push(
          `On a ${size} the picture ${image.src} doesn't show`
        );
      }
    }
  }
  for (const image of seen.desktop.images) {
    if (image.alt === null) {
      report.faults.push(`The picture ${image.src} has no alt text`);
    }
  }
  for (const id of seen.desktop.brokenLinks) {
    report.faults.push(`The link to #${id} goes nowhere`);
  }
  return report;
}

main().then(
  report => {
    if (json) console.log(JSON.stringify(report));
    else if (report.faults.length === 0) console.log('Nothing wrong found');
    else console.log(report.faults.map(fault => `- ${fault}`).join('\n'));
    process.exit(!json && report.faults.length > 0 ? 1 : 0);
  },
  error => {
    console.error(`check-site.js could not check the page: ${error.message}`);
    process.exit(2);
  }
);
