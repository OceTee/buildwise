import { describe, expect, it } from 'vitest';
import { resetTestData } from '../src/modules/test-data.js';
import { runExpiries, runRetention, runWorkerCycle } from '../src/worker.js';
import { harness } from './helpers.js';

/**
 * Beta readiness, item 10: a reset removes test data and never a real seller's account, listing or photo. Must pass
 * before the waitlist's "List your products now" button goes live.
 */
describe('the test-data reset', () => {
  it('removes test sellers and their listings and photos, keeps the real seller, and marks founding listings', async () => {
    const h = await harness();
    try {
      const mod = await h.signIn('Moderator', { staff: 'moderator' });
      const real = await h.veteranBusiness(await h.signIn('Founding seller'), 'Real Blocks Ltd');
      const test = await h.veteranBusiness(await h.signIn('Demo seller'), 'Demo Blocks Ltd');
      await h.services.db.tx({ kind: 'system' }, async (sql) => {
        await sql.query(`update users set is_test = true where id = $1`, [test.id]);
        await sql.query(`update organizations set is_test = true where created_by = $1`, [test.id]);
      });
      // The public beta: payments off, so a real seller's listing is a founding seller's.
      (h.services.config as { paymentsOn: boolean }).paymentsOn = false;
      const realListing = await h.liveListing(real, mod);
      const testListing = await h.liveListing(test, mod);
      const photoOf = (l: any) => (l.photos?.[0]?.id ?? l.photoIds?.[0]) as string;
      const keys = (id: string) => (['thumb', 'card', 'full'] as const).map((size) => `photos/${id}/${size}.webp`);

      const marks = await h.services.db.tx({ kind: 'system' }, async (sql) => (await sql.query(`select id, is_test, prelaunch_seller from listings`)).rows as any[]);
      const markOf = (id: string) => marks.find((m) => m.id === id);
      expect(markOf(testListing.id)).toMatchObject({ is_test: true, prelaunch_seller: false });
      expect(markOf(realListing.id)).toMatchObject({ is_test: false, prelaunch_seller: true });

      // Every job that deletes or rewrites data, then the reset: a dry run first, which changes nothing.
      await runWorkerCycle(h.services); await runExpiries(h.services); await runRetention(h.services);
      const dry = await resetTestData(h.services, { dryRun: true });
      expect(dry).toMatchObject({ ok: true, deleted: false, problems: [] });
      expect(dry.rows.listings).toBe(1);
      expect(dry.rows.listing_photos).toBeGreaterThanOrEqual(1);
      const done = await resetTestData(h.services);
      expect(done).toMatchObject({ ok: true, deleted: true });

      const left = await h.services.db.tx({ kind: 'system' }, async (sql) => ({
        realUser: (await sql.query(`select status from users where id = $1`, [real.id])).rows[0],
        realOrg: (await sql.query(`select id from organizations where id = $1`, [real.orgId])).rows[0],
        realListing: (await sql.query(`select title from listings where id = $1`, [realListing.id])).rows[0],
        realPhoto: (await sql.query(`select status from listing_photos where id = $1`, [photoOf(realListing)])).rows[0],
        moderator: (await sql.query(`select id from users where id = $1`, [mod.id])).rows[0],
        testUser: (await sql.query(`select id from users where id = $1`, [test.id])).rows[0],
        testListing: (await sql.query(`select id from listings where id = $1`, [testListing.id])).rows[0],
        audit: (await sql.query(`select action from audit_events where action = 'test_data.reset'`)).rows.length,
      }));
      expect(left.realUser).toMatchObject({ status: 'active' });
      expect(left.realOrg).toBeTruthy();
      expect(left.realListing).toMatchObject({ title: realListing.title });
      expect(left.realPhoto).toMatchObject({ status: 'ready' });
      expect(left.moderator).toBeTruthy();
      expect(left.testUser).toBeUndefined();
      expect(left.testListing).toBeUndefined();
      expect(left.audit).toBe(1);
      for (const k of keys(photoOf(realListing))) expect(await h.services.storage.exists(k), k).toBe(true);
      for (const k of keys(photoOf(testListing))) expect(await h.services.storage.exists(k), k).toBe(false);
      // The real listing is still on its public page, tagged as a founding seller's.
      const page = await h.ok(null, 'GET', `/v1/public/listings/${realListing.id.replace(/-/g, '').slice(-12)}`);
      expect(page.foundingSeller).toBe(true);
    } finally { await h.close(); }
  }, 90_000);

  it('refuses, deleting nothing, when a real person would lose something', async () => {
    const h = await harness();
    try {
      const mod = await h.signIn('Moderator', { staff: 'moderator' });
      const test = await h.veteranBusiness(await h.signIn('Demo seller'), 'Demo Blocks Ltd');
      const buyer = await h.signIn('Real buyer');
      await h.services.db.tx({ kind: 'system' }, async (sql) => {
        await sql.query(`update users set is_test = true where id = $1`, [test.id]);
        await sql.query(`update organizations set is_test = true where created_by = $1`, [test.id]);
      });
      const listing = await h.liveListing(test, mod);
      // A real buyer saves the test listing: their favourite would go with it.
      await h.ok(buyer.token, 'PUT', `/v1/favourites/${listing.id}`, { saved: true });
      const r = await resetTestData(h.services);
      expect(r.ok).toBe(false);
      expect(r.deleted).toBe(false);
      expect(r.problems.join(' ')).toMatch(/favourites/);
      const still = await h.services.db.tx({ kind: 'system' }, async (sql) => (await sql.query(`select id from listings where id = $1`, [listing.id])).rows[0]);
      expect(still).toBeTruthy();
    } finally { await h.close(); }
  }, 90_000);
});
