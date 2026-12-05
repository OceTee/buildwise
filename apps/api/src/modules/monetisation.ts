import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  GOODS_PAYMENT_NOTE, PAID_PRODUCT_CODES, PRICE_PENDING_LABEL, experimentArm, findArea, formatMoney, isPaidProductCode, priceFor, priceLabel, productState, taxOn, uuidv7,
  type PaidProductCode, type PriceLevel, type ProductState,
} from '@bw/domain';
import { iso, many, one, type Sql } from '../db/database.js';
import { route, type Actor, type Services } from '../http/route.js';
import { audit, badRequest, conflict, notFound, notify, publish, unprocessable } from '../platform/platform.js';
import type { CheckoutEvent } from '../platform/providers.js';
import { canPay, devCheckout, nextInvoiceNumber } from './promotions.js';

/**
 * Phase 5 payment hooks: Kọ́léNest's own products beyond promotions (the full materials list, the "Get quotes" pool, a
 * verified profile, per-lead fees). All off in the public beta: a product is for sale only when payments are on
 * (`PAYMENTS_ENABLED`), its flag is on (`PAID_PRODUCTS`) and its price is approved in the market pack. Until a price is
 * approved, no number is shown ("Price published before launch"). Checkout follows the promotions pattern: a hosted
 * checkout (Paystack; bank transfer is one of its channels), and only the provider's signed webhook marks a purchase
 * paid and grants the entitlement. Kọ́léNest never takes payment for goods between buyers and sellers.
 */

export function productStateOf(s: Services, code: PaidProductCode): ProductState {
  return productState(code, s.pack.monetisation, { paymentsOn: s.config.paymentsOn, enabled: s.config.paidProducts, approvedForTesting: s.config.testApprovedPrices });
}
export const productOpen = (s: Services, code: PaidProductCode) => productStateOf(s, code) === 'open';

const STATE_ERROR: Record<Exclude<ProductState, 'open'>, [string, string]> = {
  payments_off: ['PAYMENTS_OFF', 'Kọ́léNest takes no payments during the public beta.'],
  off: ['PRODUCT_OFF', 'This product is not available yet.'],
  price_pending: ['PRICE_NOT_APPROVED', `This product's price is not published yet. ${PRICE_PENDING_LABEL}.`],
};

/** Throws unless the product can be bought now. */
export function requireOpen(s: Services, code: PaidProductCode) {
  const st = productStateOf(s, code);
  if (st !== 'open') { const [c, m] = STATE_ERROR[st]; throw unprocessable(c, m); }
}

/** An entitlement running now for this product and subject, held by the user or one of the given organizations. */
export async function hasEntitlement(sql: Sql, want: { product: PaidProductCode; subject: string; userId?: string | null; orgIds?: string[] }): Promise<boolean> {
  if (!want.userId && !want.orgIds?.length) return false;
  const r = await one(sql, `select 1 from entitlements where product_code = $1 and subject = $2 and starts_at <= now() and (ends_at is null or ends_at > now())
      and (user_id = $3::uuid or org_id = any($4::uuid[])) limit 1`, [want.product, want.subject, want.userId ?? null, want.orgIds ?? []]);
  return !!r;
}

/** The person's own personal organization (a customer's purchases are billed to it). */
async function personalOrg(sql: Sql, userId: string): Promise<string> {
  const o = await one<{ id: string }>(sql, `select o.id from organizations o join org_members m on m.org_id = o.id where m.user_id = $1 and o.kind = 'personal' and m.role = 'owner' order by o.created_at limit 1`, [userId]);
  if (!o) throw unprocessable('NO_ACCOUNT', 'Your account has no billing details yet.');
  return o.id;
}

/** Per-lead fee: records a charge for a quote request to a tradesperson or professional, only while the fee is switched on. */
export async function recordLeadCharge(sql: Sql, s: Services, q: { quoteRequestId: string; sellerOrgId: string; listingType: string }) {
  if (!productOpen(s, 'lead_fee')) return null;
  const key = q.listingType === 'professional' ? 'professional' : q.listingType === 'service' ? 'trade' : null;
  if (!key) return null;
  const id = uuidv7();
  await sql.query(`insert into lead_charges (id, quote_request_id, org_id, price_key) values ($1, $2, $3, $4)`, [id, q.quoteRequestId, q.sellerOrgId, key]);
  return id;
}

/** A pending checkout of either kind (promotion or product), for the hosted checkout page and the development stand-in. */
export async function checkoutByRef(sql: Sql, s: Services, ref: string): Promise<{ status: string; gross_minor: string; currency: string; created_at: unknown; productName: string; title: string } | null> {
  const p = await one<Record<string, any>>(sql, `select p.status, p.gross_minor, p.currency, p.created_at, p.product_code, p.price_key from product_purchases p where p.checkout_ref = $1`, [ref]);
  if (!p) return null;
  const def = s.pack.monetisation.products[p.product_code as PaidProductCode];
  return { status: p.status, gross_minor: String(p.gross_minor), currency: p.currency, created_at: p.created_at, productName: def?.name ?? p.product_code, title: def?.prices.find((x) => x.key === p.price_key)?.label ?? '' };
}

/** Applies a verified provider event to a product purchase (the webhook has already recorded the event id). */
export async function applyProductEvent(sql: Sql, s: Services, evt: CheckoutEvent): Promise<string | null> {
  const p = await one<Record<string, any>>(sql, `select * from product_purchases where checkout_ref = $1 for update`, [evt.data.ref]);
  if (!p) return null;
  if (p.status !== 'pending_payment') return 'not_pending';
  if (evt.type === 'checkout.failed') {
    await sql.query(`update product_purchases set status = 'cancelled' where id = $1`, [p.id]);
    return 'failed';
  }
  if (String(evt.data.amountMinor) !== String(p.gross_minor) || evt.data.currency !== p.currency) {
    await audit(sql, { actorUserId: null, action: 'payment.amount_mismatch', targetType: 'ProductPurchase', targetId: p.id, metadata: { expected: String(p.gross_minor), got: evt.data.amountMinor, currency: evt.data.currency } });
    return 'amount_mismatch';
  }
  const code = p.product_code as PaidProductCode;
  const def = s.pack.monetisation.products[code];
  await sql.query(`update product_purchases set status = 'paid', paid_at = now() where id = $1`, [p.id]);
  const invoice = await nextInvoiceNumber(sql);
  await sql.query(`insert into platform_fees (id, product_purchase_id, org_id, invoice_number, net_minor, tax_minor, gross_minor, currency, tax_code, tax_rate_percent) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [uuidv7(), p.id, p.org_id, invoice, p.net_minor, p.tax_minor, p.gross_minor, p.currency, s.pack.tax.code, s.pack.tax.ratePercent]);
  if (code === 'lead_fee') {
    await sql.query(`update lead_charges set status = 'paid', purchase_id = $2 where id = $1 and status = 'due'`, [p.subject, p.id]);
  } else {
    const forUser = def.buyer === 'customer';
    await sql.query(`insert into entitlements (id, product_code, user_id, org_id, subject, purchase_id, ends_at) values ($1, $2, $3, $4, $5, $6, ${def.entitlementDays ? `now() + make_interval(days => $7)` : 'null'})`,
      [uuidv7(), code, forUser ? p.buyer_user_id : null, forUser ? null : p.org_id, p.subject, p.id, ...(def.entitlementDays ? [def.entitlementDays] : [])]);
  }
  await publish(sql, 'ProductPurchased', { purchaseId: p.id, product: code, orgId: p.org_id, invoice, experimentId: p.experiment_id, priceLevel: p.price_level });
  await notify(sql, [p.buyer_user_id], { kind: 'purchase', title: 'Payment received', body: `${def.name}. Invoice ${invoice}.`, link: '/account' });
  await audit(sql, { actorUserId: null, action: 'product.paid', targetType: 'ProductPurchase', targetId: p.id, metadata: { invoice, eventId: evt.id, product: code } });
  return 'paid';
}

function productView(s: Services, code: PaidProductCode, viewer: Actor | null) {
  const def = s.pack.monetisation.products[code];
  const arm: PriceLevel = viewer ? experimentArm(viewer.id, s.pack.monetisation.experimentId) : 'a';
  const fmt = (minor: number) => formatMoney({ amountMinor: String(minor), currency: s.pack.currency }, s.pack.locale);
  return {
    code, name: def.name, buyer: def.buyer, summary: def.summary, state: productStateOf(s, code), approved: def.approved,
    prices: def.prices.map((p) => {
      const at = priceFor(def, p.key, arm)!;
      // Until the owner approves a price, no number leaves the server.
      return { key: p.key, label: p.label, billing: p.billing, display: priceLabel(def, p, at.minor, fmt), ...(def.approved ? { amountMinor: String(at.minor), currency: s.pack.currency, from: !!p.from } : {}) };
    }),
  };
}

const checkoutBody = z.object({
  priceKey: z.string().max(40).optional(),
  /** Project key (materials list), area code (pool), organization id (verified profile) or lead charge id (lead fee). */
  subject: z.string().trim().min(1).max(120).regex(/^[A-Za-z0-9:_.-]+$/),
  orgId: z.uuid().optional(),
});

export function registerMonetisation(app: FastifyInstance, s: Services) {
  route(app, s, {
    method: 'GET', url: '/v1/products', auth: 'public',
    handler: async ({ user }) => ({
      paymentsOn: s.config.paymentsOn, illustrative: s.pack.illustrative, goodsNote: GOODS_PAYMENT_NOTE, pricePending: PRICE_PENDING_LABEL,
      experimentId: s.pack.monetisation.experimentId,
      items: PAID_PRODUCT_CODES.map((c) => productView(s, c, user)),
    }),
  });

  route(app, s, {
    method: 'GET', url: '/v1/me/entitlements', auth: 'user',
    handler: async ({ sql, user }) => {
      const rows = await many<Record<string, any>>(sql, `select * from entitlements where user_id = $1 or org_id in (select org_id from org_members where user_id = $1) order by created_at desc limit 200`, [user.id]);
      return { items: rows.map((r) => ({ id: r.id, product: r.product_code, subject: r.subject, orgId: r.org_id, startsAt: iso(r.starts_at), endsAt: iso(r.ends_at), active: (!r.ends_at || new Date(String(r.ends_at)).getTime() > Date.now()) })) };
    },
  });

  route(app, s, {
    method: 'POST', url: '/v1/products/:code/checkout', auth: 'user',
    params: z.object({ code: z.string().max(40) }),
    body: checkoutBody,
    handler: async ({ sql, params, body, user }) => {
      if (!isPaidProductCode(params.code) || params.code === 'seller_boost') throw notFound('Product');
      const code = params.code;
      requireOpen(s, code);
      if (s.payments.kind === 'dev' && !devCheckout(s)) throw unprocessable('PAYMENTS_UNAVAILABLE', 'Payments are not open yet.');
      const def = s.pack.monetisation.products[code];
      let orgId: string;
      let priceKey = body.priceKey ?? def.prices[0]!.key;
      if (code === 'materials_list') {
        orgId = await personalOrg(sql, user.id);
        if (await hasEntitlement(sql, { product: code, subject: body.subject, userId: user.id })) throw conflict('ALREADY_ENTITLED', 'You already have the full materials list for this project.');
      } else {
        if (!body.orgId || !(await canPay(sql, body.orgId, user.id))) throw notFound('Business');
        orgId = body.orgId;
        if (code === 'quotes_pool' && !findArea(s.pack, body.subject)) throw badRequest('INVALID_AREA', 'Choose an area.');
        if (code === 'verified_profile' && body.subject !== orgId) throw badRequest('VALIDATION_FAILED', 'A verified profile is for the business paying for it.');
        if (code === 'lead_fee') {
          const c = await one<{ org_id: string; status: string; price_key: string }>(sql, `select org_id, status, price_key from lead_charges where id::text = $1`, [body.subject]);
          if (!c || c.org_id !== orgId) throw notFound('Lead charge');
          if (c.status !== 'due') throw conflict('NOT_DUE', 'This lead is already settled.');
          priceKey = c.price_key;
        } else if (await hasEntitlement(sql, { product: code, subject: body.subject, orgIds: [orgId] })) {
          throw conflict('ALREADY_ENTITLED', 'This is already running for that business.');
        }
      }
      const arm = experimentArm(user.id, s.pack.monetisation.experimentId);
      const at = priceFor(def, priceKey, arm);
      if (!at) throw badRequest('VALIDATION_FAILED', 'Choose a price.');
      const net = at.minor; const tax = taxOn(net, s.pack.tax.ratePercent);
      const id = uuidv7();
      const ref = `chk_${randomBytes(12).toString('hex')}`;
      await sql.query(`insert into product_purchases (id, product_code, price_key, buyer_user_id, org_id, subject, experiment_id, price_level, net_minor, tax_minor, gross_minor, currency, checkout_ref)
                       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [id, code, priceKey, user.id, orgId, body.subject, s.pack.monetisation.experimentId, at.level, net, tax, net + tax, s.pack.currency, ref]);
      await audit(sql, { actorUserId: user.id, action: 'product.checkout_started', targetType: 'ProductPurchase', targetId: id, metadata: { product: code, priceKey, level: at.level } });
      const buyer = await one<{ email: string | null }>(sql, `select email from users where id = $1`, [user.id]);
      const { url } = await s.payments.start({
        ref, amountMinor: BigInt(net + tax), currency: s.pack.currency, returnUrl: `${s.config.publicWebUrl}/checkout/${ref}`,
        email: buyer?.email ?? `u-${user.id}@${s.config.providers.receiptEmailDomain}`, description: `${def.name}: ${at.price.label}`.slice(0, 200),
      });
      const fmt = (minor: number) => formatMoney({ amountMinor: String(minor), currency: s.pack.currency }, s.pack.locale);
      return { id, checkoutRef: ref, checkoutUrl: url, priceLevel: at.level, gross: { amountMinor: String(net + tax), currency: s.pack.currency, display: fmt(net + tax) } };
    },
  });
}
