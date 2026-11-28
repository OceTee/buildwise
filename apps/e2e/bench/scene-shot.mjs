// Screenshot of the design page's 3D hero on two servers, and the share of pixels that differ (software GL, same state).
//   node apps/e2e/bench/scene-shot.mjs http://localhost:3200 http://localhost:3100 out-dir
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const [a, b, out = '.'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const brief = { type: 'bungalow', storeys: 1, units: 0, features: [], bedrooms: 3, bathrooms: 1, ensuite: true, kitchen: 'closed', study: false, guestWc: true, store: true, parking: 1, style: 'modern', roof: 'hip', roofFinish: 'aluminium', roofColour: 'auto', roofPitch: 25, bq: false };
const state = JSON.stringify({ step: 'overview', plot: { widthM: 15, depthM: 30 }, unit: 'm', brief, picked: true, designId: null, chat: [], edits: {}, landscape: null, aiLayouts: null, ideas: { seed: 12345, seen: [] } });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const shots = [];
for (const [name, base] of [['before', a], ['after', b]]) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await ctx.addInitScript((s) => { try { localStorage.setItem('bw-build-v1', s); sessionStorage.setItem('bw-beta-banner', 'closed'); } catch {} }, state);
  const page = await ctx.newPage();
  await page.goto(`${base}/build`, { waitUntil: 'networkidle' });
  const canvas = page.locator('canvas').first();
  await canvas.waitFor({ timeout: 60_000 });
  await page.waitForTimeout(10_000);
  const png = await canvas.screenshot({ path: `${out}/hero-${name}.png` });
  shots.push(await page.evaluate(async (b64) => {
    const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    return { w: img.width, h: img.height, data: Array.from(g.getImageData(0, 0, img.width, img.height).data) };
  }, png.toString('base64')));
  await ctx.close();
}
await browser.close();
const [x, y] = shots;
let diff = 0;
for (let i = 0; i < Math.min(x.data.length, y.data.length); i += 4) {
  if (Math.abs(x.data[i] - y.data[i]) + Math.abs(x.data[i + 1] - y.data[i + 1]) + Math.abs(x.data[i + 2] - y.data[i + 2]) > 24) diff++;
}
console.log(`hero ${x.w}x${x.h} vs ${y.w}x${y.h}: ${((100 * diff) / (x.data.length / 4)).toFixed(2)}% of pixels differ`);
