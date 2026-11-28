// WebGL draw calls per frame on the design page's 3D hero (photo mode), counted in Chromium by wrapping the draw
// functions. Headless Chromium renders with software GL, so frame times here say little; draw calls are exact.
//
//   node apps/e2e/bench/scene.mjs http://localhost:3100
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? 'http://localhost:3000';
const brief = { type: 'bungalow', storeys: 1, units: 0, features: [], bedrooms: 3, bathrooms: 1, ensuite: true, kitchen: 'closed', study: false, guestWc: true, store: true, parking: 1, style: 'modern', roof: 'hip', roofFinish: 'aluminium', roofColour: 'auto', roofPitch: 25, bq: false };
const state = JSON.stringify({ step: 'overview', plot: { widthM: 15, depthM: 30 }, unit: 'm', brief, picked: true, designId: null, chat: [], edits: {}, landscape: null, aiLayouts: null, ideas: { seed: 12345, seen: [] } });

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.addInitScript((s) => {
  try { localStorage.setItem('bw-build-v1', s); } catch {}
  const counts = { draws: 0, instances: 0 };
  window.__gl = counts;
  for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
    if (!C) continue;
    for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const f = C.prototype[name];
      if (!f) continue;
      C.prototype[name] = function (...a) { counts.draws++; if (name.endsWith('Instanced')) counts.instances += a[a.length - 1]; return f.apply(this, a); };
    }
  }
  let frames = 0; let last = 0; const tick = () => { if (counts.draws !== last) { frames++; last = counts.draws; } window.__frames = frames; requestAnimationFrame(tick); }; requestAnimationFrame(tick);
}, state);
const page = await ctx.newPage();
await page.goto(`${base}/build`, { waitUntil: 'networkidle' });
await page.waitForSelector('canvas', { timeout: 60_000 });
await page.waitForTimeout(8000); // let the build-up animation settle
const sample = async () => {
  const b = await page.evaluate(() => ({ d: window.__gl.draws, f: window.__frames }));
  return { perFrame: b.d / Math.max(1, b.f), draws: b.d, frames: b.f };
};
const r = await sample();
const meshes = await page.evaluate(() => document.querySelectorAll('canvas').length);
console.log(`design page hero: ${r.draws} draw calls over ${r.frames} rendered frames since load (${r.perFrame.toFixed(1)} per frame), ${meshes} canvas`);
await browser.close();
