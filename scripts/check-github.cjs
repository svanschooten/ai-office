// Chromium smoke test with deterministic GitHub responses (no API quota needed).
// Run: node scripts/check-github.cjs (requires workspace Playwright).
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const pageUrl = pathToFileURL(resolve(__dirname, '../docs/index.html')).href;
const repo = 'https://github.com/svanschooten/ai-office';
const api = 'https://api.github.com/repos/svanschooten/ai-office';
const longTag = '<b>' + 'v'.repeat(180) + '</b>';

async function check(browser, width, starsSuccess, releaseSuccess) {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  page.setDefaultTimeout(5000);
  const externalRequests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error));
  await page.addInitScript(() => {
    window.policyViolations = [];
    document.addEventListener('securitypolicyviolation', event => {
      window.policyViolations.push([event.effectiveDirective, event.blockedURI]);
    });
  });
  await page.route(/^https?:\/\//, route => {
    const url = route.request().url();
    externalRequests.push(url);
    const ok = { headers: { 'access-control-allow-origin': '*' } };
    if (url === api && starsSuccess) return route.fulfill({ ...ok, json: { stargazers_count: 1234 } });
    if (url === `${api}/releases/latest`) {
      return releaseSuccess
        ? route.fulfill({ ...ok, json: { tag_name: longTag } })
        : route.fulfill({ ...ok, status: 404, json: { message: 'Not Found' } });
    }
    return route.abort('internetdisconnected');
  });
  try {
    await page.goto(pageUrl);
    await page.waitForLoadState('networkidle');
    const stars = page.locator('#github-stars');
    const release = page.locator('#github-release');
    if (starsSuccess) await stars.waitFor({ state: 'visible' });
    if (releaseSuccess) await release.waitFor({ state: 'visible' });
    assert.equal(await stars.isVisible(), starsSuccess);
    assert.equal(await release.isVisible(), releaseSuccess);
    assert.equal(await stars.textContent(), starsSuccess ? '1,234 GitHub stars' : '');
    assert.equal(await release.textContent(), releaseSuccess ? `Latest release: ${longTag}` : '');
    assert.equal(await release.locator('*').count(), 0, 'GitHub tag stays plain text');

    const nav = page.getByRole('navigation').getByRole('link', { name: 'Open source' });
    await nav.focus();
    await page.keyboard.press('Enter');
    assert.equal(new URL(page.url()).hash, '#open-source');
    assert.equal(await page.locator(':focus').getAttribute('id'), 'open-source');
    const section = page.locator('#open-source');
    assert.ok(await section.getByText(/MIT License/).isVisible());
    assert.deepEqual(await section.getByRole('link').evaluateAll(links => links.map(link => link.href)), [repo, `${repo}/releases`]);
    await page.keyboard.press('Tab');
    assert.equal(await page.locator(':focus').getAttribute('href'), repo);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    assert.deepEqual(await page.evaluate(() => window.policyViolations), []);
    // Deliberately attempt a connection to a non-allowlisted origin. CSP must
    // block it before the browser sends a request.
    const forbidden = 'https://example.invalid/csp-check';
    await page.evaluate(url => fetch(url).catch(() => {}), forbidden);
    await page.waitForFunction(url => window.policyViolations.some(([directive, uri]) => (
      directive === 'connect-src' && uri === url
    )), forbidden);
    assert.deepEqual(externalRequests.sort(), [api, `${api}/releases/latest`].sort());
    assert.deepEqual(errors, []);
    console.log(`${width}px: stars ${starsSuccess ? 'shown' : 'omitted'}, release ${releaseSuccess ? 'shown' : 'omitted'}; static links, focus and CSP verified`);
  } finally {
    await page.close();
  }
}

async function main() {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  try {
    for (const width of [320, 1440]) {
      for (const [stars, release] of [[true, true], [true, false], [false, true], [false, false]]) {
        await check(browser, width, stars, release);
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
