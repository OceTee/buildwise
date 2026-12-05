import { describe, expect, it } from 'vitest';
import { runExpiries, runRetention, runWorkerCycle } from '../src/worker.js';
import { harness } from './helpers.js';

/**
 * Sellers are asked to list real products before launch, so nothing that runs in the background may lose them. This
 * runs every job that deletes or rewrites data (the worker cycle, expiries, the retention clean-up), a year on, and
 * checks the seller's account, listing and photo are all still there. The demo seed refuses to run outside development;
 * the one reset (test data only) is proved in test-data-reset.test.ts.
 */
describe('real sellers survive every background job', () => {
  it('keeps the account, the listing and its photo', async () => {
    const h = await harness();
    try {
      const mod = await h.signIn('Moderator', { staff: 'moderator' });
      const seller = await h.veteranBusiness(await h.signIn('Founding seller'), 'Real Blocks Ltd');
      const listing = await h.liveListing(seller, mod);
      const photoId = listing.photos?.[0]?.id ?? listing.photoIds?.[0];
      expect(photoId).toBeTruthy();
      const keys = (['thumb', 'card', 'full'] as const).map((size) => `photos/${photoId}/${size}.webp`);
      for (const k of keys) expect(await h.services.storage.exists(k), k).toBe(true);
      // A year passes for everything the jobs look at.
      await h.services.db.tx({ kind: 'system' }, async (sql) => {
        await sql.query(`update listings set created_at = created_at - interval '400 days', expires_at = now() - interval '1 day'`);
        await sql.query(`update users set created_at = created_at - interval '400 days'`);
        await sql.query(`update sessions set created_at = created_at - interval '400 days'`);
      });
      await runWorkerCycle(h.services); await runExpiries(h.services); await runRetention(h.services); await runWorkerCycle(h.services);
      const left = await h.services.db.tx({ kind: 'system' }, async (sql) => ({
        user: (await sql.query(`select status from users where id = $1`, [seller.id])).rows[0],
        org: (await sql.query(`select id from organizations where id = $1`, [seller.orgId])).rows[0],
        listing: (await sql.query(`select title, price_minor from listings where id = $1`, [listing.id])).rows[0],
        photo: (await sql.query(`select status from listing_photos where id = $1`, [photoId])).rows[0],
      }));
      expect(left.user).toMatchObject({ status: 'active' });
      expect(left.org).toBeTruthy();
      expect(left.listing).toMatchObject({ title: listing.title });
      expect(left.photo).toMatchObject({ status: 'ready' });
      for (const k of keys) expect(await h.services.storage.exists(k)).toBe(true);
    } finally { await h.close(); }
  }, 60_000);
});
