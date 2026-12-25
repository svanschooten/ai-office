const assert = require('node:assert/strict');
const { readFileSync, statSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');

const docs = join(__dirname, '../docs');
const html = readFileSync(join(docs, 'index.html'), 'utf8');

test('appearance has separate native radio groups and a local external script', () => {
  assert.match(html, /<script src="appearance\.js" defer><\/script>/);
  assert.match(html, /<div class="appearance" hidden>/);
  for (const [name, values] of Object.entries({ 'site-style': ['retro', 'cyber'], 'site-mode': ['system', 'light', 'dark'] })) {
    const group = [...html.matchAll(new RegExp(`<input type="radio" name="${name}" value="([^"]+)"`, 'g'))];
    assert.deepEqual(group.map(match => match[1]), values);
  }
});

test('responsive pictures have a dark system fallback and all crops resolve locally', () => {
  const pictures = [...html.matchAll(/<picture data-theme-image>([\s\S]*?)<\/picture>/g)];
  assert.equal(pictures.length, 11);
  for (const [, picture] of pictures) {
    assert.match(picture, /<source media="[^"\n]*\(prefers-color-scheme: dark\)[^"]*" srcset="[^"\n]+-retro-dark\.webp"/);
    for (const [, path] of picture.matchAll(/(?:src|srcset)="(assets\/[^" ]+\.webp)"/g)) {
      for (const palette of ['retro-light', 'retro-dark', 'cyber-light', 'cyber-dark']) {
        assert.ok(statSync(join(docs, path.replace(/retro-(light|dark)(?=\.webp$)/, palette))).size > 0);
      }
    }
  }
  assert.match(pictures[0][1], /max-width: 760px[^"\n]*" srcset="[^"\n]+hero-floor-room-retro-dark\.webp"/);
  for (const [, picture] of pictures.slice(1)) assert.match(picture, /loading="lazy"/);
});

test('Cyber typography is locally hosted with its licences', () => {
  const css = readFileSync(join(docs, 'appearance.css'), 'utf8');
  for (const family of ['space-grotesk', 'inter', 'jetbrains-mono']) {
    const url = css.match(new RegExp(`url\\("(assets/fonts/${family}-[^" ]+\\.woff2)"\\)`));
    assert.ok(url, family);
    assert.ok(statSync(join(docs, url[1])).size > 0);
    assert.ok(statSync(join(docs, `assets/fonts/LICENSE-${family}.txt`)).size > 0);
  }
});
