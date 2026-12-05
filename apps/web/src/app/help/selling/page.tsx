import type { Metadata } from 'next';
import { GOODS_PAYMENT_NOTE, PRICE_PENDING_LABEL } from '@bw/domain';
import { money } from '@/lib/format';
import { api, getMarket } from '@/lib/server';

export const metadata: Metadata = { title: 'Selling and promotions', description: 'Free listing allowances, paid promotions and Kọ́léNest\'s own products.' };

type Product = { code: string; name: string; summary: string; state: string; prices: { key: string; label: string; display: string }[] };

export default async function Selling() {
  const [market, products, own] = await Promise.all([getMarket(), api<{ items: any[] }>('/v1/promotions/products'), api<{ items: Product[] }>('/v1/products')]);
  const promotions = products.data?.items ?? [];
  const sellerProducts = (own.data?.items ?? []).filter((p) => p.code !== 'materials_list');
  return (
    <article className="stack" style={{ maxWidth: '46rem' }}>
      <h1>Selling and promotions</h1>
      <p className="notice" role="note">{GOODS_PAYMENT_NOTE}</p>
      <p>Posting is free up to each category's allowance. Promotions are optional and never affect whether a listing is approved.</p>
      {promotions.length > 0 ? (
        <div className="table-wrap">
          <table>
            <caption className="sr-only">Promotion prices</caption>
            <thead><tr><th scope="col">Promotion</th><th scope="col">Price</th><th scope="col">Including {market.tax.label}</th></tr></thead>
            <tbody>
              {promotions.map((p) => (
                <tr key={p.code}><td>{p.name}{p.extraAllowance ? <div className="small muted">+{p.extraAllowance} free listings while active</div> : null}</td><td>{p.net.display}</td><td>{money(p.gross)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="muted">Paid promotions are not on sale during the public beta. {PRICE_PENDING_LABEL}.</p>}
      <section>
        <h2>How promotions are shown</h2>
        <p>Paid listings are always labelled “Top ad”, “Promoted” or “Sponsored”, and they only appear in searches they match. They are never mixed into price comparisons, and they never change the typical prices Kọ́léNest shows in cost estimates, which come from every listing and price check.</p>
        <p>If your listing goes back to review or is closed, the promotion pauses and the remaining time resumes when it is live again. If we remove it for something that was not your fault, unused time becomes a credit. Time is forfeited only for prohibited items or scams.</p>
      </section>
      <section>
        <h2>Kọ́léNest's own products for sellers</h2>
        <p>These are services Kọ́léNest provides, paid to Kọ́léNest, and separate from anything you sell. None is on sale during the public beta.</p>
        <ul>
          {sellerProducts.map((p) => (
            <li key={p.code}><strong>{p.name}</strong>: {p.summary} <span className="muted">{p.prices.map((x) => `${x.label}: ${x.display}`).join('; ')}</span></li>
          ))}
        </ul>
        <p className="small muted">“Get quotes” requests come from customers who chose to share their phone number with the few sellers they picked. Use it only to answer their request.</p>
      </section>
      {market.illustrative && <p className="small muted">Prices shown are for the demo market and are illustrative.</p>}
    </article>
  );
}
