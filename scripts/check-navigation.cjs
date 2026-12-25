// Browser smoke test for native handbook navigation and setup text.
// Run: node scripts/check-navigation.cjs (requires workspace Playwright).
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const url = pathToFileURL(resolve(__dirname, '../docs/index.html')).href;
const copy = readFileSync(resolve(__dirname, '../content/copy.md'), 'utf8');
const commands = [...copy.matchAll(/```bash\n([\s\S]*?)\n```/g)].map(([, code]) => code);

async function activate(page, link) {
  const hash = await link.getAttribute('href');
  await link.focus();
  await page.keyboard.press('Enter');
  assert.equal(new URL(page.url()).hash, hash);
  assert.ok(await page.locator(hash).evaluate(el => el === document.activeElement));
  assert.ok(await page.locator(hash).evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.top < innerHeight && rect.bottom > 0;
  }), `${hash} is visible`);
}

async function checkSize(browser, width) {
  const page = await browser.newPage({ javaScriptEnabled: false, hasTouch: width < 761, viewport: { width, height: 800 } });
  try {
    await page.goto(url);
    await page.keyboard.press('Tab');
    assert.equal(await page.locator(':focus').textContent(), 'Skip to main content');
    await activate(page, page.locator('.skip-link'));

    const nav = page.locator('.site-header nav a');
    await page.goto(url);
    await page.keyboard.press('Tab'); // Skip link
    for (const link of await nav.all()) {
      await page.keyboard.press('Tab');
      assert.ok(await link.evaluate(el => el === document.activeElement && el.matches(':focus-visible')));
      assert.ok(await link.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && rect.height >= 44;
      }), `Navigation control has a full, unclipped target at ${width}px`);
    }
    for (const link of await nav.all()) await activate(page, link);
    await page.keyboard.press('Tab');
    assert.equal(await page.locator(':focus').textContent(), 'Open an issue on GitHub');
    await activate(page, page.locator('.hero .button'));
    await page.keyboard.press('Tab');
    assert.equal(await page.locator(':focus').textContent(), 'Read the full first-project guide');

    if (width < 761) {
      await page.locator('.nav-links [href="#open-source"]').tap();
      assert.equal(new URL(page.url()).hash, '#open-source');
    }
    assert.ok(await page.locator('#open-source').getByText(/MIT License/).isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(await page.locator('#get-started pre code').evaluateAll(blocks => blocks.map(block => {
      const selection = getSelection();
      const range = document.createRange();
      range.selectNodeContents(block);
      selection.removeAllRanges();
      selection.addRange(range);
      const text = selection.toString();
      selection.removeAllRanges();
      return text;
    })), commands);
    console.log(`${width}px: keyboard focus, anchors, selectable commands and no horizontal overflow (scripts off)`);
  } finally {
    await page.close();
  }
}

async function main() {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  try {
    for (const width of [320, 390, 820, 1440]) await checkSize(browser, width);
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
