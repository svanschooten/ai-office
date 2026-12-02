#!/usr/bin/env node
/**
 * Renders the design sheets to design/cyber.png and design/retro.png with a
 * headless Chromium, over the DevTools protocol (no dependencies).
 *
 *   node design/sheets/render.mjs [cyber|retro]
 *
 * Chromium: $CHROME, else Playwright's (`npx playwright install chromium`),
 * else chromium or google-chrome on the PATH. The sheets load their fonts and
 * icons from the network.
 */
import { spawn, execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '..');
const styles = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['cyber', 'retro'];

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(cache)) {
    const shells = fs
      .readdirSync(cache)
      .filter(d => d.startsWith('chromium_headless_shell-'))
      .sort()
      .reverse();
    for (const dir of shells) {
      const bin = path.join(cache, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
      if (fs.existsSync(bin)) return bin;
    }
  }
  for (const name of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable']) {
    try {
      return execFileSync('which', [name], { encoding: 'utf8' }).trim();
    } catch {
      // Not this one
    }
  }
  throw new Error('No Chromium found: set CHROME or run `npx playwright install chromium`');
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function devtools(port) {
  for (let n = 0; n < 50; n++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = targets.find(t => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // Not up yet
    }
    await sleep(200);
  }
  throw new Error('Chromium did not open its DevTools port');
}

function session(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method) {
      for (const l of listeners) l(msg);
    }
  };
  const opened = new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  return {
    opened,
    send: (method, params = {}) =>
      new Promise((resolve, reject) => {
        const n = ++id;
        pending.set(n, { resolve, reject });
        ws.send(JSON.stringify({ id: n, method, params }));
      }),
    once: method => new Promise(resolve => listeners.push(m => m.method === method && resolve(m))),
    close: () => ws.close(),
  };
}

async function render(style, chrome) {
  const port = 9300 + Math.floor(Math.random() * 500);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-sheet-'));
  const browser = spawn(chrome, [
    '--headless',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--hide-scrollbars',
    '--window-size=1600,1200',
    'about:blank',
  ]);
  try {
    const page = session(await devtools(port));
    await page.opened;
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    const loaded = page.once('Page.loadEventFired');
    const url = `${pathToFileURL(path.join(here, 'sheet.html')).href}?style=${style}`;
    await page.send('Page.navigate', { url });
    await loaded;
    // Fonts and icons are in when the page says so
    for (let n = 0; n < 100; n++) {
      const { result } = await page.send('Runtime.evaluate', {
        expression: 'document.body.dataset.ready === "true"',
        returnByValue: true,
      });
      if (result.value) break;
      await sleep(100);
    }
    await sleep(300);
    const { cssContentSize } = await page.send('Page.getLayoutMetrics');
    const width = Math.ceil(cssContentSize.width);
    const height = Math.ceil(cssContentSize.height);
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const { data } = await page.send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width, height, scale: 1 },
      captureBeyondViewport: true,
    });
    const file = path.join(out, `${style}.png`);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    console.log(`${file} (${width}×${height})`);
    page.close();
  } finally {
    const exited = new Promise(resolve => browser.once('exit', resolve));
    browser.kill();
    await exited;
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

const chrome = findChrome();
for (const style of styles) await render(style, chrome);
