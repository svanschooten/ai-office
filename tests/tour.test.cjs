const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');

const docs = join(__dirname, '../docs');
const html = readFileSync(join(docs, 'index.html'), 'utf8');
const views = ['inbox', 'approve-team', 'approve-plan', 'board', 'workers', 'usage'];
const themes = ['retro-light', 'retro-dark', 'cyber-light', 'cyber-dark'];

function tour() {
  const section = html.match(/<section id="tour"[^>]*>([\s\S]*?)<\/section>/);
  assert.ok(section, 'Expected a tour section');
  return section[1];
}

test('the nav leads to a tour with six distinct, captioned examples', () => {
  assert.match(html, /<nav\b[\s\S]*href="#tour"[\s\S]*?<\/nav>/);
  const section = tour();
  const figures = [...section.matchAll(/<figure\b[^>]*>([\s\S]*?)<\/figure>/g)];
  assert.equal(figures.length, views.length);
  const alts = new Set();
  for (const [i, [, figure]] of figures.entries()) {
    const image = figure.match(/<img\b[^>]*>/)?.[0];
    assert.ok(image);
    const src = `assets/ui/tour-${views[i]}-retro-light.webp`;
    assert.ok(image.includes(`src="${src}"`));
    assert.match(image, /loading="lazy"/);
    assert.match(image, /width="[1-9]\d*" height="[1-9]\d*"/);
    const alt = image.match(/alt="([^"]+)"/)?.[1];
    assert.ok(alt?.trim());
    alts.add(alt);
    assert.match(figure, /<figcaption>\s*<h3>[^<]+<\/h3>\s*<p>[^<]+<\/p>/);
    assert.ok(figure.includes(`href="${src}"`), 'Enlarge only the cropped local image');
  }
  assert.equal(alts.size, views.length);
});

test('each tour crop has matching WebP assets for four product themes', () => {
  const section = tour();
  for (const view of views) {
    const size = section.match(new RegExp(`tour-${view}-retro-light\\.webp" width="(\\d+)" height="(\\d+)"`));
    assert.ok(size);
    for (const theme of themes) {
      const image = readFileSync(join(docs, `assets/ui/tour-${view}-${theme}.webp`));
      assert.equal(image.toString('ascii', 8, 12), 'WEBP');
      const format = image.toString('ascii', 12, 16);
      assert.ok(['VP8 ', 'VP8X'].includes(format));
      const dimensions = format === 'VP8X'
        ? [image.readUIntLE(24, 3) + 1, image.readUIntLE(27, 3) + 1]
        : [image.readUInt16LE(26) & 0x3fff, image.readUInt16LE(28) & 0x3fff];
      assert.deepEqual(dimensions, size.slice(1).map(Number));
    }
  }
});
