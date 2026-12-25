// Crop supplied screenshots offline using the workspace's preinstalled Playwright.
// Usage: node scripts/crop-webp.cjs INPUT OUTPUT LEFT TOP WIDTH HEIGHT [INPUT OUTPUT ...]
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const jobs = process.argv.slice(2);
  if (!jobs.length || jobs.length % 6) {
    throw new Error('Provide INPUT OUTPUT LEFT TOP WIDTH HEIGHT for each crop.');
  }

  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    while (jobs.length) {
      const [input, output, ...bounds] = jobs.splice(0, 6);
      const crop = bounds.map(Number);
      if (crop.some(n => !Number.isSafeInteger(n) || n < 0) || !crop[2] || !crop[3]) {
        throw new Error(`Invalid crop bounds for ${input}`);
      }
      const original = (await fs.readFile(input)).toString('base64');
      const encoded = await page.evaluate(async ({ original, crop: [x, y, w, h] }) => {
        const img = new Image();
        img.src = `data:image/webp;base64,${original}`;
        await img.decode();
        if (x + w > img.naturalWidth || y + h > img.naturalHeight) {
          throw new Error('The crop extends outside the original image.');
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(img, x, y, w, h, 0, 0, w, h);
        const url = canvas.toDataURL('image/webp', 0.94);
        if (!url.startsWith('data:image/webp;base64,')) throw new Error('WebP encoding failed');
        return url.split(',')[1];
      }, { original, crop });
      await fs.mkdir(path.dirname(output), { recursive: true });
      await fs.writeFile(output, Buffer.from(encoded, 'base64'));
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
