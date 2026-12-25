const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const docs = join(__dirname, '../docs');
const page = readFileSync(join(docs, 'index.html'), 'utf8');
const repo = 'https://api.github.com/repos/svanschooten/ai-office';
const endpoint = { stars: repo, release: `${repo}/releases/latest` };

function run() {
  const targets = Object.fromEntries(['stars', 'release'].map(key => [key, { hidden: true, textContent: '' }]));
  const requests = new Map();
  runInNewContext(readFileSync(join(docs, 'github.js'), 'utf8'), {
    document: { getElementById: id => targets[id.replace('github-', '')] },
    fetch: (url, options) => new Promise((resolve, reject) => requests.set(url, { options, resolve, reject })),
  });
  assert.deepEqual([...requests.keys()].sort(), Object.values(endpoint).sort(), 'both requests start immediately');
  return { targets, requests };
}

const settle = () => new Promise(resolve => setImmediate(resolve));
const ok = json => ({ ok: true, json: async () => json });

function visible(target, text) {
  assert.equal(target.hidden, false);
  assert.equal(target.textContent, text);
  assert.ok(!Object.hasOwn(target, 'innerHTML'));
}

function omitted(target) {
  assert.deepEqual(target, { hidden: true, textContent: '' });
}

test('the GitHub enhancement starts from hidden values with a deferred local script and only GitHub API connections', () => {
  assert.match(page, /<script src="github\.js" defer><\/script>/);
  for (const key of ['stars', 'release']) {
    assert.match(page, new RegExp(`<p id="github-${key}"[^>]* hidden></p>`));
  }
  const policy = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.equal(policy.match(/(?:^|;\s*)connect-src [^;]+/)[0].trim(), '; connect-src https://api.github.com');
});

test('both values are displayed as text, including zero stars and a tag containing markup', async () => {
  const { targets, requests } = run();
  for (const { options } of requests.values()) {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.redirect, 'error');
  }
  requests.get(endpoint.stars).resolve(ok({ stargazers_count: 0 }));
  requests.get(endpoint.release).resolve(ok({ tag_name: '<b>v2.0</b>', html_url: 'https://example.invalid' }));
  await settle();
  visible(targets.stars, '0 GitHub stars');
  visible(targets.release, 'Latest release: <b>v2.0</b>');
});

test('stars do not wait for a release and survive a missing release', async () => {
  const { targets, requests } = run();
  requests.get(endpoint.stars).resolve(ok({ stargazers_count: 1 }));
  await settle();
  visible(targets.stars, '1 GitHub star');
  omitted(targets.release);
  requests.get(endpoint.release).resolve({ ok: false, status: 404 });
  await settle();
  visible(targets.stars, '1 GitHub star');
  omitted(targets.release);
});

test('a release does not wait for stars and survives a stars network failure', async () => {
  const { targets, requests } = run();
  requests.get(endpoint.release).resolve(ok({ tag_name: 'v1.0.0' }));
  await settle();
  visible(targets.release, 'Latest release: v1.0.0');
  omitted(targets.stars);
  requests.get(endpoint.stars).reject(new TypeError('Failed to fetch'));
  await settle();
  visible(targets.release, 'Latest release: v1.0.0');
  omitted(targets.stars);
});

test('invalid counts, non-published releases, and invalid JSON are omitted without errors', async () => {
  for (const [stars, release] of [
    [ok({ stargazers_count: -1 }), ok({ tag_name: ' ' })],
    [ok({ stargazers_count: '12' }), ok({ tag_name: 'v2', draft: true })],
    [ok({ stargazers_count: 1.5 }), ok({ tag_name: 'v2-beta', prerelease: true })],
    [ok(null), { ok: true, json: async () => { throw new SyntaxError(); } }],
  ]) {
    const { targets, requests } = run();
    requests.get(endpoint.stars).resolve(stars);
    requests.get(endpoint.release).resolve(release);
    await settle();
    omitted(targets.stars);
    omitted(targets.release);
  }
});
