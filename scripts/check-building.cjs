// Browser smoke test for the floor chooser. Requires workspace Playwright.
// Run: node scripts/check-building.cjs
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const url = pathToFileURL(resolve(__dirname, '../docs/index.html')).href;
const floors = ['penthouse', 'floor', 'lounge', 'lobby'];

async function assertSelected(page, floor) {
  for (const id of floors) {
    assert.equal(await page.locator(`#floor-${id}`).isChecked(), id === floor);
    assert.equal(await page.locator(`#room-${id}`).isVisible(), id === floor);
  }
  const selector = `#room-${floor} img`;
  const image = page.locator(selector);
  await image.scrollIntoViewIfNeeded();
  await page.waitForFunction(sel => document.querySelector(sel).naturalWidth > 0, selector);
  assert.deepEqual(await image.evaluate(img => [img.naturalWidth, img.naturalHeight]), [704, 466]);
}

async function checkSize(browser, width) {
  const mobile = width < 761;
  const page = await browser.newPage({ javaScriptEnabled: false, hasTouch: mobile, viewport: { width, height: 900 } });
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text());
    });

    await page.goto(url);
    await page.getByRole('link', { name: 'Building', exact: true }).click();
    assert.equal(new URL(page.url()).hash, '#building');
    await assertSelected(page, 'floor');

    const heights = await page.locator('.floor-option label').evaluateAll(labels =>
      labels.map(label => label.getBoundingClientRect().height));
    assert.equal(new Set(heights).size, 1);
    assert.ok(heights[0] >= 44);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    for (const id of floors) {
      const label = page.locator(`label[for="floor-${id}"]`);
      if (mobile) await label.tap();
      else await label.click();
      await assertSelected(page, id);
    }

    await page.locator('#floor-lobby').focus();
    for (const id of floors) {
      await page.keyboard.press('ArrowDown');
      await assertSelected(page, id);
      assert.ok(await page.locator(`#floor-${id}`).evaluate(input => input.matches(':focus-visible')));
    }
    await page.keyboard.press('ArrowUp');
    await assertSelected(page, 'lounge');
    await page.keyboard.press('ArrowLeft');
    await assertSelected(page, 'floor');
    await page.keyboard.press('ArrowRight');
    await assertSelected(page, 'lounge');
    assert.deepEqual(errors, []);
    console.log(`${width}px: ${mobile ? 'touch' : 'click'}, keyboard, equal controls and all rooms work with scripts off`);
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
