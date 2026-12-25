const { readFileSync, statSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const test = require('node:test');

const docs = join(__dirname, '..', 'docs');
const html = readFileSync(join(docs, 'index.html'), 'utf8');
const floors = ['penthouse', 'floor', 'lounge', 'lobby'];

function building() {
  const section = html.match(/<section\b[^>]*id="building"[^>]*>[\s\S]*?<\/section>/);
  assert.ok(section, 'Building section exists');
  return section[0];
}

test('building links from navigation and offers four native controls in top-to-bottom order', () => {
  assert.match(html, /<nav\b[^>]*>[\s\S]*?<a href="#building">Building<\/a>[\s\S]*?<\/nav>/);
  const section = building();
  const controls = [...section.matchAll(/<input type="radio" name="office-floor" id="floor-([\w-]+)"([^>]*)>/g)];
  assert.deepEqual(controls.map(match => match[1]), floors);
  assert.deepEqual(controls.filter(match => match[2].includes('checked')).map(match => match[1]), ['floor']);
  assert.match(section, /Floor 3: Corner Bakery/);
  assert.match(section, /Desktop preview/);
  for (const floor of floors) assert.match(section, new RegExp(`<label for="floor-${floor}"`));
});

test('unavailable rooms and page-only destinations have distinct static status labels', () => {
  const section = building();
  assert.match(section, /<p class="building-status"><strong>Coming soon:<\/strong> Roof terrace, Accounting, HR, Test lab and Archive\.<\/p>/);
  assert.match(section, /<p class="building-status"><strong>Pages only:<\/strong> Library and Engine room open as pages, not rooms you can explore\.<\/p>/);
});

test('all floor facts and cropped local pictures are present in the static document', () => {
  const section = building();
  for (const floor of floors) {
    const panel = section.match(new RegExp(`<article[^>]*id="room-${floor}"[^>]*>[\\s\\S]*?<\\/article>`));
    assert.ok(panel, floor);
    assert.match(panel[0], /Available in preview/);
    assert.match(panel[0], /<p class="floor-description">[^<]+<\/p>/);
    const img = panel[0].match(/<img src="([^"]+)" width="704" height="466" loading="lazy"[^>]*alt="[^"]+"/);
    assert.ok(img, floor);
    assert.equal(img[1], `assets/building/${floor}-retro-light.webp`);
    for (const theme of ['cyber-dark', 'cyber-light', 'retro-dark', 'retro-light']) {
      assert.ok(statSync(join(docs, `assets/building/${floor}-${theme}.webp`)).size > 0);
    }
  }
});
