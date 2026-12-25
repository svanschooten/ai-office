const { readFileSync, statSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const test = require('node:test');

const docs = join(__dirname, '..', 'docs');
const html = () => readFileSync(join(docs, 'index.html'), 'utf8');

test('loads English handbook landmarks, headline, start link and labelled preview', () => {
  const page = html();
  assert.match(page, /<html\s[^>]*lang="en"/);
  assert.match(page, /<nav aria-label="[^\"]+">/);
  assert.match(page, /<main id="main-content"/);
  assert.match(page, /<h1>You lead\. <em>AI agents work\.<\/em><\/h1>/);
  assert.match(page, /<a\b[^>]*class="button"[^>]*href="(?:#get-started|https:\/\/github\.com\/svanschooten\/ai-office#quick-start)"[^>]*>Get started/);
  assert.match(page, /<figcaption>Building preview/);
  assert.match(page, /<img\b[^>]*alt="[^\"]+"/);
});

test('declares a restrictive policy before loading any assets', () => {
  const page = html();
  const meta = page.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(meta);
  assert.ok(meta.index < page.search(/<(?:link|script|img)\b/));
  const clauses = new Map(meta[1].split(';').filter(clause => clause.trim()).map(clause => {
    const [directive, ...values] = clause.trim().split(/\s+/);
    return [directive, values.join(' ')];
  }));
  for (const key of ['default-src', 'object-src', 'base-uri', 'form-action']) {
    assert.equal(clauses.get(key), "'none'");
  }
  for (const key of ['script-src', 'style-src', 'font-src', 'img-src']) {
    assert.equal(clauses.get(key), "'self'");
  }
  assert.equal(clauses.get('connect-src'), 'https://api.github.com');
  assert.doesNotMatch(page, /<script\b(?![^>]*\bsrc=)|\s(?:on[a-z]+|style)=/i);
});

test('hero and fonts resolve at a project subpath and cropped hero files are local', () => {
  const page = html();
  const productionURL = 'https://example.github.io/project-name/index.html';
  const stylesheet = page.match(/<link rel="stylesheet" href="([^"]+)">/)[1];
  const css = readFileSync(join(docs, stylesheet), 'utf8');
  const fonts = [...css.matchAll(/url\("?([^"\s)]+\.woff2)"?\)/g)].map(match => match[1]);
  const hero = page.match(/<figure\b[^>]*class="hero-preview"[^>]*>[\s\S]*?<\/figure>/)[0];
  const images = [...hero.matchAll(/\b(?:src|srcset)="([^" ]+)"/g)].map(match => match[1]);
  assert.ok(fonts.length >= 3);
  assert.ok(images.some(path => path.includes('-room-')));
  for (const path of [stylesheet, ...fonts, ...images]) {
    assert.equal(new URL(path, productionURL).href, `https://example.github.io/project-name/${path}`);
    assert.ok(statSync(join(docs, path)).size > 0, path);
  }
  for (const family of ['ibm-plex-serif', 'ibm-plex-sans', 'courier-prime']) {
    assert.ok(statSync(join(docs, 'assets', 'fonts', `LICENSE-${family}.txt`)).size > 0);
  }
});
