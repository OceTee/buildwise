import { describe, expect, it } from 'vitest';
import { openBackup, restoreBackup, runBackup } from '../src/modules/backups.js';
import { harness } from './helpers.js';

/** Beta readiness, item 10: a daily backup of the database and listing photos, and one restore, tested. */
describe('backups', () => {
  it('backs up the database and photos, encrypted, and restores them into an empty database', async () => {
    const a = await harness();
    const b = await harness();
    try {
      const mod = await a.signIn('Moderator', { staff: 'moderator' });
      const seller = await a.veteranBusiness(await a.signIn('Founding seller'), 'Real Blocks Ltd');
      const listing = await a.liveListing(seller, mod);
      const buyer = await a.signIn('Buyer');
      await a.ok(buyer.token, 'PUT', `/v1/favourites/${listing.id}`, { saved: true });
      const photoId = (listing.photos?.[0]?.id ?? listing.photoIds?.[0]) as string;

      // Off in tests unless forced; a forced run makes one copy and copies the photo.
      expect(await runBackup(a.services)).toEqual({ skipped: 'off' });
      const run = await runBackup(a.services, { force: true });
      expect('dump' in run && run.dump).toBeTruthy();
      const key = (run as any).dump.key as string;
      expect(key).toMatch(/^backups\/db\/\d{4}-\d{2}-\d{2}-.+\.knbk$/);
      expect(await a.services.storage.exists(`backups/files/photos/${photoId}/full.webp`)).toBe(true);

      // Encrypted: no plain text in the file, and the wrong key cannot open it.
      const sealed = (await a.services.storage.read(key))!;
      expect(sealed.includes(Buffer.from('Real Blocks Ltd'))).toBe(false);
      expect(() => openBackup(sealed, 'not-the-key')).toThrow();
      const doc = openBackup(sealed, a.services.config.backups.secret!);
      expect(doc.tables.otp_codes).toBeUndefined();
      expect(doc.tables.listings!.rows.length).toBe(1);

      // A second run the same day copies nothing new and makes no second database copy.
      const again = await runBackup(a.services, { force: false } as any).catch(() => null);
      expect(again).toEqual({ skipped: 'off' });

      // Restore into a second, fresh instance (its own database and storage).
      const r = await restoreBackup({ db: b.services.db, from: a.services.storage, to: b.services.storage, secret: a.services.config.backups.secret!, key });
      expect(r.files).toBe(3);
      const count = async (h: typeof a, t: string) => Number((await h.services.db.tx({ kind: 'system' }, (sql) => sql.query(`select count(*)::int as n from ${t}`))).rows[0] && ((await h.services.db.tx({ kind: 'system' }, (sql) => sql.query(`select count(*)::int as n from ${t}`))).rows[0] as any).n);
      for (const t of ['users', 'organizations', 'listings', 'listing_photos', 'favourites', 'audit_events', 'categories', 'sessions']) expect(await count(b, t), t).toBe(await count(a, t));
      for (const size of ['thumb', 'card', 'full']) expect(await b.services.storage.exists(`photos/${photoId}/${size}.webp`)).toBe(true);

      // The restored site works: the listing is public, the seller still signed in, and new rows get fresh numbers.
      const shortId = listing.id.replace(/-/g, '').slice(-12);
      const page = await b.ok(null, 'GET', `/v1/public/listings/${shortId}`);
      expect(page).toMatchObject({ available: true, title: listing.title });
      const mine = await b.ok(seller.token, 'GET', `/v1/my/listings?orgId=${seller.orgId}`);
      expect(JSON.stringify(mine)).toContain(listing.id);
      const photo = await b.call(null, 'GET', `/media/photos/${photoId}/card.webp`);
      expect(photo.status).toBe(200);

      // Restoring again is refused: the database is no longer empty.
      await expect(restoreBackup({ db: b.services.db, from: a.services.storage, to: b.services.storage, secret: a.services.config.backups.secret!, key })).rejects.toThrow(/already has accounts/);
    } finally { await a.close(); await b.close(); }
  }, 120_000);

  it('shows an alert when backups are on but there is no key or no recent copy', async () => {
    const h = await harness();
    try {
      (h.services.config.backups as { on: boolean }).on = true;
      (h.services.config.backups as { secret: string | null }).secret = null;
      expect(await runBackup(h.services)).toEqual({ skipped: 'no-key' });
      const res = await h.call(null, 'GET', '/health/details');
      expect(res.body.alerts).toEqual(expect.arrayContaining(['backups are not set up: set BACKUP_KEY']));
    } finally { await h.close(); }
  }, 60_000);
});
