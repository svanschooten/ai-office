// Regenerate the tour assets from the supplied screenshots (offline, no site build).
// Run: node scripts/crop-tour.cjs. Requires the workspace's Playwright.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const { resolve } = require('node:path');
const { chromium } = require('playwright');

const root = resolve(__dirname, '..');
const themes = ['retro-light', 'retro-dark', 'cyber-light', 'cyber-dark'];
const input = (view, theme) => resolve(root, `assets/ui/${view}-${theme}.webp`);
const output = (view, theme) => resolve(root, `docs/assets/ui/tour-${view}-${theme}.webp`);
const crops = {
  inbox: [224, 64, 520, 296],
  'approve-team': [226, 232, 780, 464],
  'approve-plan': [226, 232, 780, 274],
  board: [228, 236, 1184, 220],
  usage: [226, 64, 1188, 394],
};

async function main() {
  const jobs = themes.flatMap(theme => Object.entries(crops).flatMap(([view, bounds]) =>
    [input(view, theme), output(view, theme), ...bounds.map(String)]));
  execFileSync(process.execPath, [resolve(__dirname, 'crop-webp.cjs'), ...jobs], { stdio: 'inherit' });

  // Worker identifiers appear between names and role badges, so trim to four
  // complete cards and mask just the three ID lines on those cards.
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    for (const theme of themes) {
      const source = await fs.readFile(input('workers', theme), 'base64');
      const webp = await page.evaluate(async source => {
        const img = new Image();
        img.src = `data:image/webp;base64,${source}`;
        await img.decode();
        const left = 226;
        const top = 185;
        const canvas = document.createElement('canvas');
        canvas.width = 792;
        canvas.height = 417;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, left, top, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
        for (const [x, y, width] of [[694, 231, 219], [297, 441, 229], [694, 441, 222]]) {
          const [r, g, b] = ctx.getImageData(x + width - left, y + 15 - top, 1, 1).data;
          ctx.fillStyle = `rgb(${r} ${g} ${b})`;
          ctx.fillRect(x - left, y - top, width, 14);
        }
        const uri = canvas.toDataURL('image/webp', 0.94);
        if (!uri.startsWith('data:image/webp;base64,')) throw new Error('WebP encoding failed');
        return uri.split(',')[1];
      }, source);
      await fs.writeFile(output('workers', theme), Buffer.from(webp, 'base64'));
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
