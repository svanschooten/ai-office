// Browser regression checks for appearance, served at a GitHub Pages-style subpath.
// Run: node scripts/check-appearance.cjs (requires workspace Playwright).
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile, mkdir } = require('node:fs/promises');
const { extname, resolve } = require('node:path');
const { chromium } = require('playwright');

const root = resolve(__dirname, '../docs');
const screenshots = resolve(__dirname, '../screenshots/appearance');
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.webp': 'image/webp', '.woff2': 'font/woff2',
};

async function serve(req, res) {
  const prefix = '/office/';
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/favicon.ico') { res.writeHead(204).end(); return; }
  const file = resolve(root, path.slice(prefix.length) || 'index.html');
  if (path.startsWith(prefix) && file.startsWith(`${root}/`) && types[extname(file)]) {
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[extname(file)], 'Content-Length': body.length }).end(body);
      return;
    } catch { /* Report missing assets. */ }
  }
  res.writeHead(404).end();
}

async function checkHero(page, style, mode, width) {
  const hero = page.locator('.hero-preview img');
  const variant = `/hero-floor${width <= 760 ? '-room' : ''}-${style}-${mode}.webp`;
  await page.waitForFunction(variant => {
    const img = document.querySelector('.hero-preview img');
    return img.currentSrc.endsWith(variant) && img.complete && img.naturalWidth > 0;
  }, variant);
  assert.equal(await hero.evaluate(img => img.naturalWidth), width <= 760 ? 720 : 1240);
  assert.equal(await page.locator('html').evaluate(el => getComputedStyle(el).colorScheme), mode);
}

async function checkContrast(page) {
  const pairs = await page.evaluate(() => {
    const targets = ['.hero-intro', '.hero .eyebrow', '.hero .button', '.tour-figure a',
      '.appearance input:checked + span', '.appearance input:not(:checked) + span',
      '.floor-option input:checked + label', '.floor-description', '.setup-commands'];
    return targets.map(selector => {
      const el = document.querySelector(selector);
      const fg = getComputedStyle(el).color;
      let bg = 'rgba(0, 0, 0, 0)';
      for (let parent = el; parent && bg === 'rgba(0, 0, 0, 0)'; parent = parent.parentElement) {
        bg = getComputedStyle(parent).backgroundColor;
      }
      return [selector, fg, bg];
    });
  });
  function luminance(css) {
    const rgb = css.match(/^rgb\((\d+), (\d+), (\d+)\)$/)?.slice(1).map(Number);
    assert.ok(rgb, css);
    return rgb.map(n => n / 255).map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
      .reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
  }
  for (const [name, fg, bg] of pairs) {
    const [low, high] = [luminance(fg), luminance(bg)].sort((a, b) => a - b);
    assert.ok((high + 0.05) / (low + 0.05) >= 4.5, `${name}: ${fg} on ${bg}`);
  }
}

async function checkVariants(browser, url, width) {
  const systemMode = width <= 760 ? 'dark' : 'light';
  const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: width <= 760,
    colorScheme: systemMode, reducedMotion: 'reduce' });
  // Keep this test deterministic and independent of API/network access.
  await page.route('https://api.github.com/**', route => route.fulfill({
    status: 200, contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*' },
    body: route.request().url().endsWith('/releases/latest')
      ? JSON.stringify({ tag_name: 'v1.0.0' }) : JSON.stringify({ stargazers_count: 1234 }),
  }));
  const requests = new Map();
  const errors = [];
  page.on('response', response => {
    requests.set(response.url(), Number(response.headers()['content-length'] || 0));
    if (response.status() >= 400) errors.push(response.url());
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  try {
    await page.goto(url);
    await checkHero(page, 'retro', systemMode, width);
    await page.waitForLoadState('networkidle');
    const firstViewBytes = Array.from(requests.values()).reduce((total, bytes) => total + bytes, 0);
    assert.ok(firstViewBytes > 0 && firstViewBytes < 1_500_000);
    // Native lazy loading prefetches nearer screens (the threshold depends
    // on the browser); the distant phone tour should be left until scrolling.
    if (width <= 760) assert.ok(!Array.from(requests.keys()).some(path => path.includes('tour-usage')));
    assert.equal(await page.locator('[name="site-mode"]:checked').inputValue(), 'system');

    await page.locator('.nav-links li:last-child a').focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.locator(':focus').inputValue(), 'retro');
    await page.keyboard.press('ArrowRight');
    await checkHero(page, 'cyber', systemMode, width);
    assert.ok(await page.locator('[value="cyber"] + span').evaluate(el => getComputedStyle(el).outlineWidth === '3px'));
    await page.keyboard.press('Tab');
    assert.equal(await page.locator(':focus').inputValue(), 'system');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator(':focus').inputValue(), 'light');

    for (const style of ['cyber', 'retro']) {
      const choose = async value => {
        const label = page.locator(`.appearance label:has(input[value="${value}"])`);
        if (width <= 760) await label.tap();
        else await label.click();
      };
      await choose(style);
      for (const mode of ['light', 'dark']) {
        await choose(mode);
        await checkHero(page, style, mode, width);
        await checkContrast(page);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        for (const control of await page.locator('.appearance label span').all()) {
          const rect = await control.boundingBox();
          assert.ok(rect.x >= 0 && rect.x + rect.width <= width && rect.height >= 44);
        }
        assert.equal(await page.locator('html').evaluate(el => getComputedStyle(el).scrollBehavior), 'auto');
        await page.evaluate(() => scrollTo(0, 0));
        if ([320, 1440].includes(width)) await page.screenshot({ path: `${screenshots}/${style}-${mode}-${width}.png` });
        await page.locator('#building').scrollIntoViewIfNeeded();
        await page.locator('#room-floor img').scrollIntoViewIfNeeded();
        await page.waitForFunction(({ style, mode }) => [...document.querySelectorAll('.floor-room img')]
          .every(img => img.complete && img.naturalWidth === 704 && img.currentSrc.endsWith(`-${style}-${mode}.webp`)), { style, mode });
        for (const figure of await page.locator('.tour-figure').all()) {
          const image = figure.locator('img');
          await image.scrollIntoViewIfNeeded();
          const path = await figure.locator('a').getAttribute('href');
          assert.ok(path.endsWith(`-${style}-${mode}.webp`));
          await page.waitForFunction(path => Array.from(document.querySelectorAll('.tour-figure img'))
            .some(img => img.complete && img.naturalWidth > 0 && img.currentSrc.endsWith(path)), path);
        }
      }
    }
    await page.locator('.appearance label:has([value="cyber"])').click();
    await page.reload();
    assert.equal(await page.locator('[name="site-style"]:checked').inputValue(), 'cyber');
    assert.equal(await page.locator('[name="site-mode"]:checked').inputValue(), 'dark');
    await checkHero(page, 'cyber', 'dark', width);
    await page.locator('.appearance label:has([value="system"])').click();
    const next = systemMode === 'dark' ? 'light' : 'dark';
    await page.emulateMedia({ colorScheme: next });
    await checkHero(page, 'cyber', next, width);
    await page.evaluate(() => {
      localStorage.setItem('ai.office.site-style', 'unknown');
      localStorage.setItem('ai.office.site-mode', 'unknown');
    });
    await page.reload();
    assert.equal(await page.locator('[name="site-mode"]:checked').inputValue(), 'system');
    await checkHero(page, 'retro', next, width);
    assert.deepEqual(errors, []);
    console.log(`${width}px: four palettes, keyboard and pointer controls, screenshots, contrast, persistence and system preference; first view ${firstViewBytes} bytes`);
  } finally { await page.close(); }
}

async function checkFallback(browser, url) {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 }, colorScheme: 'dark', javaScriptEnabled: false });
  try {
    await page.goto(url);
    assert.ok(!await page.locator('.appearance').isVisible());
    const hero = await page.locator('.hero-preview img').evaluate(img => img.currentSrc);
    assert.ok(hero.endsWith('hero-floor-room-retro-dark.webp'));
    assert.equal(await page.locator('body').evaluate(el => getComputedStyle(el).color), 'rgb(233, 220, 201)');
    assert.ok(await page.getByRole('heading', { name: 'Explore the office building' }).isVisible());
    assert.ok(await page.getByRole('heading', { name: 'Take a look around the web UI' }).isVisible());
    console.log('Scripts off: dark system palette and phone crop; content and section links remain available');
  } finally { await page.close(); }
}

async function main() {
  const server = createServer(serve);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await mkdir(screenshots, { recursive: true });
    const url = `http://127.0.0.1:${server.address().port}/office/`;
    const browser = await chromium.launch({ args: ['--no-sandbox'] });
    try {
      for (const width of [320, 390, 820, 1440]) await checkVariants(browser, url, width);
      await checkFallback(browser, url);
    } finally { await browser.close(); }
  } finally { server.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
