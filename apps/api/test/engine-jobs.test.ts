import { describe, expect, it } from 'vitest';
import { DESIGN_ENGINE_VERSION, LIBRARY_PATTERNS } from '@bw/domain';
import { releaseHeldPatterns, runCatalogue, runMorningSummary, runPriceCheck, runSellerDemand } from '../src/modules/engine-jobs.js';
import { harness } from './helpers.js';

/** The design engine's background jobs (brief section 7). */
describe('engine jobs', () => {
  it('pre-solves designs for the catalogue, serves them, and counts the brief shapes people start', async () => {
    const h = await harness();
    try {
      const r = await runCatalogue(h.services, { force: true, budgetMs: 1 });
      expect(r).toMatchObject({ solved: 1 });
      const got = await h.ok(null, 'GET', '/v1/build/catalogue?type=bungalow&storeys=1&bedrooms=2&plotW=15.2&plotD=30.5');
      expect(got.engine).toBe(DESIGN_ENGINE_VERSION);
      expect(got.ids.length).toBeGreaterThan(0);
      expect(got.ids.every((id: string) => id.startsWith('free-') || /-\ds-/.test(id))).toBe(true);
      // A design start with its brief shape (numbers only).
      await h.call(null, 'POST', '/v1/events', { name: 'design_started', shape: { type: 'duplex', storeys: 2, bedrooms: 4, plotW: 18.3, plotD: 36.6 } });
      const rows = await h.services.db.tx({ kind: 'system' }, async (sql) => (await sql.query(`select key, n from brief_demand`)).rows as { key: string; n: number }[]);
      expect(rows).toEqual([{ key: 'duplex|2|4|18.3x36.6', n: 1 }]);
      // A made-up type is ignored.
      expect((await h.call(null, 'POST', '/v1/events', { name: 'design_started', shape: { type: 'castle', storeys: 2, bedrooms: 4, plotW: 18, plotD: 36 } })).status).toBe(204);
    } finally { await h.close(); }
  }, 120_000);

  it('holds new plan ideas until they draw a checked house', async () => {
    const h = await harness();
    try {
      const good = { ...LIBRARY_PATTERNS[0]!, id: 'web-good' };
      const bad = { ...LIBRARY_PATTERNS[0]!, id: 'web-bad', arrangement: 'pyramid' };
      await h.services.db.tx({ kind: 'system' }, async (sql) => {
        for (const p of [good, bad]) await sql.query(`insert into plan_patterns (id, source_kind, url, title, pattern, query_key, held) values ($1, 'web', null, null, $2::jsonb, 'k|1|3', true)`, [p.id, JSON.stringify(p)]);
      });
      expect(await releaseHeldPatterns(h.services)).toBe(1);
      const left = await h.services.db.tx({ kind: 'system' }, async (sql) => (await sql.query(`select id, held from plan_patterns order by id`)).rows);
      expect(left).toEqual([{ id: 'web-good', held: false }]);
    } finally { await h.close(); }
  }, 120_000);

  it('checks prices, tells sellers what lists in their area needed, and sends the morning summary', async () => {
    const h = await harness();
    try {
      const mod = await h.signIn('Moderator', { staff: 'moderator' });
      const ops = await h.signIn('Owner', { staff: 'ops_admin' });
      const seller = await h.veteranBusiness(await h.signIn('Seller'), 'Hilltop Cement');
      await h.liveListing(seller, mod);
      expect(await runPriceCheck(h.services, { force: true })).toMatchObject({ live: 1, stale: 0 });
      await h.ok(null, 'POST', '/v1/build/sourcing', { area: 'hilltop', items: [{ key: 'cement', name: 'Cement', unit: 'bag', quantity: 40, shop: { category: 'cement', q: 'cement' } }] });
      expect(await runSellerDemand(h.services, { force: true })).toMatchObject({ sent: 1 });
      const told = await h.ok(seller.token, 'GET', '/v1/notifications');
      expect(JSON.stringify(told)).toContain('materials list in');
      const sum = await runMorningSummary(h.services, { force: true });
      expect(sum).toMatchObject({ sent: 1 });
      const mine = await h.ok(ops.token, 'GET', '/v1/notifications');
      expect(JSON.stringify(mine)).toContain('Morning summary');
    } finally { await h.close(); }
  }, 120_000);
});
