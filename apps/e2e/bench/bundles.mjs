// JavaScript each page loads, measured in Chromium against a running production build (`pnpm --filter @bw/web start`).
// Reports transferred (compressed) and decoded script bytes per route, request counts, and main-thread long tasks.
//
//   node apps/e2e/bench/bundles.mjs http://localhost:3100 [listing-path]
//
// The /build design states are restored from localStorage (bw-build-v1), as a returning visitor would.
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? 'http://localhost:3000';
const listingPath = process.argv[3] ?? null;
const plot = { widthM: 15, depthM: 30 };
const brief = { type: 'bungalow', storeys: 1, units: 0, features: [], bedrooms: 3, bathrooms: 1, ensuite: true, kitchen: 'closed', study: false, guestWc: true, store: true, parking: 1, style: 'modern', roof: 'hip', roofFinish: 'aluminium', roofColour: 'auto', roofPitch: 25, bq: false };
const saved = (step) => JSON.stringify({ step, plot, unit: 'm', brief, picked: true, designId: null, chat: [], edits: {}, landscape: null, aiLayouts: null, ideas: { seed: 12345, seen: [] } });

const pages = [
  { name: '/', path: '/' },
  { name: '/market', path: '/market' },
  { name: '/search?q=cement', path: '/search?q=cement' },
  ...(listingPath ? [{ name: '/listing/…', path: listingPath }] : []),
  { name: '/sign-in', path: '/sign-in' },
  { name: '/build (start)', path: '/build' },
  { name: '/build (choose your design)', path: '/build', state: saved('reveal'), wait: '.concept-options' },
  { name: '/build (your design)', path: '/build', state: saved('overview'), wait: 'canvas' },
  { name: '/build/drawings', path: '/build/drawings', state: saved('overview') },
  { name: '/studio', path: '/studio', state: saved('overview') },
];

const browser = await chromium.launch();
const rows = [];
for (const p of pages) {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true });
  if (p.state) await ctx.addInitScript((s) => { try { localStorage.setItem('bw-build-v1', s); } catch {} }, p.state);
  await ctx.addInitScript(() => {
    window.__longTasks = [];
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__longTasks.push(e.duration); }).observe({ type: 'longtask', buffered: true }); } catch {}
  });
  const page = await ctx.newPage();
  const scripts = [];
  page.on('response', async (res) => {
    if (res.request().resourceType() !== 'script') return;
    try {
      const sizes = await res.request().sizes();
      const body = await res.body();
      scripts.push({ url: res.url(), transferred: sizes.responseBodySize, decoded: body.length });
    } catch { /* aborted */ }
  });
  await page.goto(base + p.path, { waitUntil: 'networkidle' });
  if (p.wait) await page.waitForSelector(p.wait, { timeout: 60_000 }).catch(() => undefined);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
  const long = await page.evaluate(() => window.__longTasks);
  const kb = (n) => n / 1024;
  rows.push({
    page: p.name, scripts: scripts.length,
    transferredKB: kb(scripts.reduce((a, s) => a + s.transferred, 0)), decodedKB: kb(scripts.reduce((a, s) => a + s.decoded, 0)),
    longTasks: long.length, longTaskMs: long.reduce((a, b) => a + b, 0), blockingMs: long.reduce((a, b) => a + Math.max(0, b - 50), 0),
    largest: scripts.sort((a, b) => b.decoded - a.decoded).slice(0, 3).map((s) => `${s.url.split('/').pop()} ${kb(s.decoded).toFixed(0)}KB`),
  });
  await ctx.close();
}
await browser.close();

const w = Math.max(...rows.map((r) => r.page.length));
console.log(`${'page'.padEnd(w)}  scripts  transferred KB  decoded KB  long tasks  total ms  blocking ms`);
for (const r of rows) console.log(`${r.page.padEnd(w)}  ${String(r.scripts).padStart(7)}  ${r.transferredKB.toFixed(0).padStart(13)}  ${r.decodedKB.toFixed(0).padStart(10)}  ${String(r.longTasks).padStart(10)}  ${r.longTaskMs.toFixed(0).padStart(8)}  ${r.blockingMs.toFixed(0).padStart(11)}`);
for (const r of rows) console.log(`  ${r.page}: ${r.largest.join(', ')}`);
if (process.env.BENCH_JSON) console.log(JSON.stringify(rows));
