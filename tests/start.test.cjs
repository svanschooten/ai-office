const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');

const page = readFileSync(join(__dirname, '../docs/index.html'), 'utf8');
const copy = readFileSync(join(__dirname, '../content/copy.md'), 'utf8');
const repo = 'https://github.com/svanschooten/ai-office';

function section(id) {
  const match = page.match(new RegExp(`<section id="${id}"[^>]*>([\\s\\S]*?)</section>`));
  assert.ok(match, `Missing #${id}`);
  return match[1];
}

function links(markup) {
  return [...markup.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map(([, href]) => href);
}

test('setup shows the exact approved commands and only the three reference guide links', () => {
  const setup = section('get-started');
  const commandBlocks = [...setup.matchAll(/<pre[^>]*><code>([\s\S]*?)<\/code><\/pre>/g)].map(([, code]) => code);
  const approved = [...copy.matchAll(/```bash\n([\s\S]*?)\n```/g)].map(([, code]) => code);
  assert.equal(approved.length, 5);
  assert.deepEqual(commandBlocks, approved);
  assert.deepEqual(links(setup), [
    `${repo}/blob/HEAD/docs/tutorial.md`, `${repo}#quick-start`, `${repo}/blob/HEAD/docs/positions.md`,
  ]);
});

test('MIT, repository and releases are present in static HTML; contact only links to GitHub Issues', () => {
  const source = section('open-source');
  assert.match(source, /free and open source under the MIT License/);
  assert.ok(links(source).includes(repo));
  assert.ok(links(source).includes(`${repo}/releases`));
  assert.deepEqual(links(section('contact')), [`${repo}/issues`]);
  assert.doesNotMatch(page, /<form\b|href="(?:mailto|tel):/i);
});

test('navigation links to every handbook section and the hero opens the local setup', () => {
  const nav = page.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/)[1];
  assert.deepEqual(links(nav).filter(href => href.startsWith('#')), [
    '#top', '#building', '#tour', '#workflow', '#team', '#controls', '#open-source', '#get-started', '#contact',
  ]);
  const hero = page.match(/<header class="hero">([\s\S]*?)<\/header>/)[1];
  assert.deepEqual(links(hero), ['#get-started']);
});
