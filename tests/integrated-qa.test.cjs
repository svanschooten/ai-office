const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const { resolve, join } = require('node:path');
const docs = resolve(__dirname, '../docs');
const html = readFileSync(join(docs, 'index.html'), 'utf8');

test('all same-site HTML image, script, stylesheet and screenshot-link paths resolve relative to a project subpath', () => {
  const paths = [...html.matchAll(/\b(?:href|src|srcset)="([^"]+)"/g)].map(m => m[1])
    .filter(p => !p.startsWith('#') && !/^https?:/.test(p));
  assert.ok(paths.length > 30);
  for (const path of paths) {
    assert.ok(!path.startsWith('/'), `${path} must be relative`);
    assert.ok(existsSync(join(docs, path)), `${path} is missing`);
    assert.equal(new URL(path, 'https://example.invalid/project/').pathname, `/project/${path}`);
  }
});

test('static site content does not expose example project filesystem paths or long UUIDs', () => {
  assert.doesNotMatch(html, /\/tmp\/projects\/|project-[a-f0-9]{8}-[a-f0-9-]{27,}/i);
});

test('all nine content areas remain in static HTML without script-generated text', () => {
  for (const id of ['building', 'tour', 'workflow', 'team', 'controls', 'open-source', 'get-started', 'contact']) {
    assert.match(html, new RegExp(`<section id="${id}"(?![^>]*\\shidden)[^>]*>`));
  }
  assert.match(html, /<h1>You lead\./);
  assert.match(html, /Coming soon:<\/strong> Roof terrace, Accounting, HR, Test lab and Archive/);
  assert.match(html, /Pages only:<\/strong> Library and Engine room/);
});
