// @vitest-environment node
/**
 * What a worker writes, shown by the page's own component in a real browser:
 * the stand-in for one that the other tests use parses HTML too differently
 * to say anything about cleaning it.
 */
import { spawn, spawnSync } from 'node:child_process';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { build, type Rollup } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** Each calls `ran` with its own name, where a browser lets it. */
const HARMFUL: Record<string, string> = {
  script: '<script>ran("script")</script>',
  'script in a picture': '<svg><script>ran("script in a picture")</script></svg>',
  handler: '<img src="data:," onerror=\'ran("handler")\'>',
  'handler in a picture': '<svg onload=\'ran("handler in a picture")\'></svg>',
  'handler on details': '<details open ontoggle=\'ran("handler on details")\'>a</details>',
  frame: '<iframe srcdoc=\'<script>parent.ran("frame")</script>\'></iframe>',
  link: '[a](javascript:ran("link"))',
  'link spelled otherwise': '<a href="jAvAsCrIpT&colon;ran(\'link spelled otherwise\')">a</a>',
};
/** These never run when put in with `innerHTML`, as the page does. */
const INERT = ['script', 'script in a picture', 'handler in a picture'];

const PAGE = `
  import { createApp, h } from 'vue';
  import { marked } from 'marked';
  import MarkdownText from '@/components/MarkdownText.vue';
  const show = async (source, clean) => {
    const at = document.body.appendChild(document.createElement('div'));
    if (clean) createApp({ render: () => h(MarkdownText, { source }) }).mount(at);
    else at.innerHTML = marked.parse(source, { async: false });
    for (const a of at.querySelectorAll('a')) a.click();
    await new Promise(done => setTimeout(done, 300));
    const html = at.innerHTML;
    at.remove();
    return html;
  };
  const all = async clean => {
    const names = new Set();
    window.ran = name => names.add(name);
    const html = {};
    for (const [name, source] of Object.entries(HARMFUL))
      html[name] = await show('Before\\n\\n' + source + '\\n\\nAfter', clean);
    return { ran: [...names], html };
  };
  const HARMFUL = ${JSON.stringify(HARMFUL)};
  (async () => {
    const result = {
      cleaned: await all(true),
      raw: await all(false),
      plain: await show('**Bold** and [a page](#there)', true),
    };
    const out = document.createElement('pre');
    out.id = 'result';
    out.textContent = encodeURIComponent(JSON.stringify(result));
    document.body.replaceChildren(out);
  })();
`;

const browser = [process.env['CHROME_BIN'], 'google-chrome', 'chromium', 'chromium-browser'].find(
  name => name !== undefined && spawnSync(name, ['--version'], { timeout: 15_000 }).status === 0
);
if (browser === undefined && process.env['AI_OFFICE_REQUIRE_BROWSER'] === 'true') {
  throw new Error('AI_OFFICE_REQUIRE_BROWSER is set, but there is no Chrome or Chromium');
}

interface Shown {
  ran: string[];
  html: Record<string, string>;
}

describe.skipIf(browser === undefined)('what a worker writes, in Chrome', () => {
  let server: http.Server;
  let result: { cleaned: Shown; raw: Shown; plain: string };

  beforeAll(async () => {
    const entry = 'virtual:page';
    const built = (await build({
      configFile: false,
      logLevel: 'error',
      define: { 'process.env.NODE_ENV': '"production"' },
      resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
      plugins: [
        vue(),
        { name: 'page', resolveId: id => (id === entry ? id : undefined), load: id => (id === entry ? PAGE : undefined) },
      ],
      build: { write: false, minify: false, rollupOptions: { input: entry, output: { format: 'iife' } } },
    })) as Rollup.RollupOutput;
    const script = built.output[0].code;
    server = http.createServer((req, res) => {
      const isScript = req.url === '/page.js';
      res.setHeader('content-type', isScript ? 'text/javascript' : 'text/html');
      res.end(isScript ? script : '<!doctype html><meta charset="utf-8"><body><script src="/page.js"></script>');
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    // No sandbox: a CI runner may not allow one, and the page is ours
    const child = spawn(browser!, [
      ...['--headless', '--no-sandbox', '--disable-gpu', '--virtual-time-budget=20000'],
      ...['--dump-dom', `http://127.0.0.1:${port}/`],
    ]);
    let dom = '';
    child.stdout.on('data', chunk => (dom += chunk));
    const timer = setTimeout(() => child.kill('SIGKILL'), 45_000);
    await new Promise(done => child.on('close', done));
    clearTimeout(timer);
    const found = /<pre id="result">([^<]*)</.exec(dom)?.[1];
    if (found === undefined) throw new Error(`The page gave no result: ${dom.slice(0, 500)}`);
    result = JSON.parse(decodeURIComponent(found));
  }, 60_000);
  afterAll(() => server?.close());

  it('would run there as it is', () => {
    const harmful = Object.keys(HARMFUL).filter(name => !INERT.includes(name));
    expect(result.raw.ran.sort()).toEqual(harmful.sort());
  });

  it('runs nothing once it is cleaned', () => {
    expect(result.cleaned.ran).toEqual([]);
    for (const [name, html] of Object.entries(result.cleaned.html)) {
      expect(html, name).not.toMatch(/<script|<iframe|\son\w+=|javascript|ran\(/i);
      // Only what does harm is left out
      expect(html, name).toMatch(/Before[^]*After/);
    }
  });

  it('keeps its markup and its safe links', () => {
    expect(result.plain).toContain('<strong>Bold</strong> and <a href="#there">a page</a>');
  });
});
