// Rasterises public/icon.svg into the PNG icons the manifest and apple-touch-icon need, using the
// preinstalled Playwright Chromium (no image deps). Usage: node scripts/icons.cjs
// - icon-192.png / icon-512.png: the rounded-square icon on transparency
// - icon-maskable-512.png: full-bleed background (Android crops it to its own mask shape); the
//   badge artwork already sits inside the 80% safe zone.
const fs = require('node:fs');
const path = require('node:path');
let playwright;
try {
  playwright = require('playwright');
} catch {
  playwright = require('/opt/node-tools/node_modules/playwright');
}

const PUB = path.resolve(__dirname, '../public');
const svg = fs.readFileSync(path.join(PUB, 'icon.svg'), 'utf8');
const maskable = svg.replace(/<rect width="512" height="512" rx="112"/, '<rect width="512" height="512"');

async function shot(page, markup, size, file) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${markup.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({ path: path.join(PUB, file), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  console.log(`wrote public/${file}`);
}

(async () => {
  const browser = await playwright.chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  try {
    await shot(page, svg, 192, 'icon-192.png');
    await shot(page, svg, 512, 'icon-512.png');
    await shot(page, maskable, 512, 'icon-maskable-512.png');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
