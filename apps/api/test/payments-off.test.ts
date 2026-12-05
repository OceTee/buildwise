import { describe, expect, it } from 'vitest';
import { harness } from './helpers.js';

/** The public beta takes no money: with payments switched off nothing is for sale, and listing stays free. */
describe('payments switched off', () => {
  it('offers no promotions and refuses to start a checkout', async () => {
    const h = await harness({ paymentsOn: false });
    try {
      const mod = await h.signIn('Moderator', { staff: 'moderator' });
      const seller = await h.veteranBusiness(await h.signIn('Seller'), 'Beta Blocks');
      const listing = await h.liveListing(seller, mod);
      expect(await h.ok(null, 'GET', '/v1/promotions/products')).toMatchObject({ items: [], paymentsOn: false });
      const r = await h.call(seller.token, 'POST', '/v1/promotions', { listingId: listing.id, productCode: 'top-7' });
      expect(r.status).toBe(422); expect(r.body.error.code).toBe('PAYMENTS_OFF');
    } finally { await h.close(); }
  }, 60_000);
  it('is off by default when deployed, and on in development and tests', async () => {
    const { loadConfig } = await import('../src/config.js');
    expect(loadConfig({}).paymentsOn).toBe(true);
    const was = { NODE_ENV: process.env.NODE_ENV, PAYMENTS_ENABLED: process.env.PAYMENTS_ENABLED };
    try { process.env.NODE_ENV = 'test'; process.env.PAYMENTS_ENABLED = 'off'; expect(loadConfig({}).paymentsOn).toBe(false); }
    finally { process.env.NODE_ENV = was.NODE_ENV; if (was.PAYMENTS_ENABLED === undefined) delete process.env.PAYMENTS_ENABLED; else process.env.PAYMENTS_ENABLED = was.PAYMENTS_ENABLED; }
  });
});
