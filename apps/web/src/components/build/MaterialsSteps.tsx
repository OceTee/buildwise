'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { ShoppingCart } from 'lucide-react';
import { CONCEPT_NOTICE, GOODS_PAYMENT_NOTE, PRICE_PENDING_LABEL, type Design, type MaterialLine } from '@bw/domain';
import { ApiFailure, call, errorText } from '@/lib/client';
import { dateText, money } from '@/lib/format';
import { track } from '@/lib/track';
import { Nav, StepHead, type StepRef } from './ui';

/**
 * The materials list and "where to buy" (Phase 5): quantities are estimates; each line's cost is the typical local
 * price from the price book (median and range from every live listing and price check, with sample size, dates and
 * freshness), and the matched sellers, with paid placements labelled "Sponsored" in their own slot. "Get quotes" asks
 * 3 to 5 sellers the customer picks, and is the only thing that shares their phone number with sellers.
 */

const SECTION_LABEL: Record<MaterialLine['section'], string> = {
  substructure: 'Foundations and ground floor', frame: 'Concrete frame and steel', walls: 'Walls', roof: 'Roof',
  openings: 'Doors and windows', finishes: 'Finishes', services: 'Electrical and plumbing', external: 'Landscaping and external works',
};

type Money = { amountMinor: string; currency: string };
interface Seller {
  listingId: string; path: string; title: string; sellerName: string | null; area: string | null; distanceKm: number | null;
  price: Money | null; unitLabel: string; packSize: { value: number; unit: string } | null; need: { count: number; unit: string } | null; lineTotal: Money | null;
  rating: { average: number; count: number } | null; deliveryOffered: boolean; verified: boolean; priceConfirmedAt: string | null; stale: boolean;
  sponsored: boolean; label?: string; quotable: boolean;
}
interface Estimate {
  scope: 'town' | 'region' | 'market'; sampleSize: number; listings: number; checks: number; oldest: string; newest: string;
  staleCount: number; stale: boolean; enough: boolean; basis: string;
  perUnit: { median: Money; low: Money; high: Money }; line: { median: Money; low: Money; high: Money };
}
interface Line { key: string; name: string; unit: string; quantity: number; searchPath: string; locked: boolean; estimate: Estimate | null; sellers: Seller[]; sponsored: Seller[] }
interface Sourcing {
  currency: string; illustrative: boolean; notice: string; goodsNote: string;
  area: { code: string; label: string; region: string } | null; areas: { code: string; label: string; region: string }[];
  priceBook: { staleAfterDays: number; minSample: number; asOf: string }; quotePick: { min: number; max: number };
  lines: Line[]; estimate: { median: Money; low: Money; high: Money; lines: number; staleLines: number };
  materialsList: { state: string; entitled: boolean; locked: number; previewLines: number; price: string };
}

export function fmtQty(n: number) { return Number.isInteger(n) ? n.toLocaleString('en') : n.toLocaleString('en', { maximumFractionDigits: 1 }); }
/** What the line buys from this seller: "1,214 × 25 kg bags", "4 trips of 20 tonnes", "68.5 tonnes". */
function buyQty(need: { count: number; unit: string }, pack?: { value: number; unit: string } | null) {
  const n = need.count; const many = n !== 1;
  const name = need.unit === 'trip' ? (many ? 'trips' : 'trip') : need.unit === 'piece' ? (many ? 'pieces' : 'piece') : need.unit === 'bag' ? (many ? 'bags' : 'bag') : need.unit === 'tonne' ? (many ? 'tonnes' : 'tonne') : need.unit === 'm2' ? 'm²' : need.unit === 'm3' ? 'm³' : need.unit;
  if (pack && need.unit === 'trip') return `${fmtQty(n)} ${name} of ${fmtQty(pack.value)} ${pack.unit === 'tonne' ? 'tonnes' : pack.unit}`;
  if (pack) return `${fmtQty(n)} × ${fmtQty(pack.value)} ${pack.unit} ${name}`;
  return `${fmtQty(n)} ${name}`;
}

/** The beta line every cost and quantity page carries. */
export function ConceptNotice() {
  return <p className="notice notice-warn small" role="note" style={{ margin: 0 }}><strong>{CONCEPT_NOTICE}</strong> Quantities and costs are estimates.</p>;
}

export function MaterialsStep({ stepRef, design, bom, onBack, onNext }: { stepRef: StepRef; design: Design; bom: MaterialLine[]; onBack: () => void; onNext: () => void }) {
  const sections = [...new Set(bom.map((l) => l.section))];
  return (
    <div className="stack">
      <StepHead stepRef={stepRef} kicker="Your design · Materials" title="Everything you need to build it">Estimated quantities for this design, {design.metrics.grossFloorM2} m², from the foundations up. Each line shows how it was worked out.</StepHead>
      <ConceptNotice />
      {sections.map((sec) => (
        <section key={sec} aria-labelledby={`sec-${sec}`} className="stack-sm">
          <h2 id={`sec-${sec}`} className="h-sub">{SECTION_LABEL[sec]}</h2>
          <div className="table-wrap">
            <table className="table bom">
              <thead><tr><th scope="col">Item</th><th scope="col" className="num">Estimated quantity</th></tr></thead>
              <tbody>
                {bom.filter((l) => l.section === sec).map((l) => (
                  <tr key={l.key}>
                    <td>{l.name}{l.provisional && <span className="tag-soft">Provisional</span>}<span className="basis">{l.basis}</span></td>
                    <td className="num"><strong>{fmtQty(l.quantity)}</strong> {l.unit}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <p className="small muted">Quantities are estimates with typical waste allowances. Labour, transport and items marked provisional depend on your site and trades; confirm with a quantity surveyor before ordering in bulk.</p>
      <p className="small muted">The full materials list, drawings and three months of re-estimates are free during the beta. {PRICE_PENDING_LABEL}.</p>
      <p className="small muted">{GOODS_PAYMENT_NOTE}</p>
      <Nav onBack={onBack} onNext={onNext} next="Find where to buy" />
    </div>
  );
}

const SCOPE: Record<Estimate['scope'], string> = { town: 'in your town', region: 'in your region', market: 'across the market' };

function EstimateLine({ e, unit, staleDays }: { e: Estimate; unit: string; staleDays: number }) {
  return (
    <div className="small">
      <span>Estimated cost <strong>{money(e.line.median)}</strong> <span className="muted">(typically {money(e.line.low)} to {money(e.line.high)})</span></span>
      <br />
      <span className="muted">
        Typical {money(e.perUnit.median)} per {unit} {SCOPE[e.scope]} · {e.sampleSize} price{e.sampleSize === 1 ? '' : 's'} ({e.listings} listing{e.listings === 1 ? '' : 's'}{e.checks ? `, ${e.checks} price check${e.checks === 1 ? '' : 's'}` : ''}) · {dateText(e.oldest) === dateText(e.newest) ? dateText(e.newest) : `${dateText(e.oldest)} to ${dateText(e.newest)}`}
      </span>
      {(e.stale || e.staleCount > 0) && <span className="tag-soft" title={`${e.staleCount} of these prices are older than ${staleDays} days`}>{e.stale ? `Prices older than ${staleDays} days` : `${e.staleCount} older than ${staleDays} days`}</span>}
      {!e.enough && <span className="tag-soft">Few prices</span>}
    </div>
  );
}

function SellerCard({ o, picking, picked, toggle }: { o: Seller; picking: boolean; picked: boolean; toggle: () => void }) {
  const id = `pick-${o.listingId}`;
  return (
    <li className="row" style={{ alignItems: 'stretch', gap: '.5rem' }}>
      {picking && (
        <label htmlFor={id} className="row" style={{ alignItems: 'center' }}>
          <input id={id} type="checkbox" checked={picked} onChange={toggle} disabled={!o.quotable} aria-label={`Ask ${o.sellerName ?? 'this seller'} for a quote`} />
        </label>
      )}
      <Link href={o.path} className="offer" style={{ flex: 1 }}>
        <span className="offer-title">{o.title}{o.sponsored && <span className="tag-soft">{o.label ?? 'Sponsored'}</span>}</span>
        <span className="small muted">
          {o.sellerName ?? 'Seller'}{o.area ? ` · ${o.area}` : ''}{o.distanceKm !== null ? ` · ${fmtQty(o.distanceKm)} km` : ''}
          {o.rating ? ` · ${o.rating.average.toFixed(1)}★ (${o.rating.count})` : ''}{o.deliveryOffered ? ' · Delivers' : ''}{o.verified ? ' · Verified' : ''}
        </span>
        <span className="offer-price">
          {o.price ? `${money(o.price)} / ${o.unitLabel}` : 'Quote on request'}{o.lineTotal && <strong> = {money(o.lineTotal)}</strong>}{o.need && o.lineTotal && <span className="small muted"> for {buyQty(o.need, o.packSize)}</span>}
          {o.stale && <span className="tag-soft">Price not confirmed recently</span>}
        </span>
      </Link>
    </li>
  );
}

function GetQuotes({ line, sellers, area, pick, onDone }: { line: Line; sellers: Seller[]; area: string; pick: { min: number; max: number }; onDone: () => void }) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [needSignIn, setNeedSignIn] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const bomLine = line as Line & { pack?: { value: number; unit: string } };
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length >= pick.max ? c : [...c, id]));
  const send = async () => {
    setBusy(true); setError('');
    try {
      const r = await call<{ phoneSharedWith: number }>('/v1/build/quotes', { body: { listingIds: chosen, deliveryArea: area, line: { name: line.name, unit: line.unit, quantity: line.quantity, ...(bomLine.pack ? { pack: bomLine.pack } : {}) }, sharePhone: true } });
      setSent(r.phoneSharedWith);
      track('quote_requested');
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 401) setNeedSignIn(true);
      else setError(errorText(e));
    } finally { setBusy(false); }
  };
  if (sent !== null) return <p className="notice notice-good small" role="status">Quote requests sent to {sent} sellers. Their answers arrive in <Link href="/messages">Messages</Link>.</p>;
  return (
    <fieldset className="stack-sm card-inset">
      <legend className="small"><strong>Get quotes for {line.name}</strong></legend>
      <p className="small" style={{ margin: 0 }}>Pick {pick.min} to {pick.max} sellers. <strong>Your phone number is shared with the sellers you pick, and with no one else.</strong></p>
      <ul className="plain offers">{sellers.map((o) => <SellerCard key={o.listingId} o={o} picking picked={chosen.includes(o.listingId)} toggle={() => toggle(o.listingId)} />)}</ul>
      {error && <p className="notice notice-bad small" role="alert">{error}</p>}
      {needSignIn && <p className="notice small" role="status"><Link href="/sign-in?next=/build">Sign in</Link> to get quotes. Your materials list is kept.</p>}
      <div className="row">
        <button type="button" className="btn btn-primary btn-small" disabled={busy || chosen.length < pick.min || chosen.length > pick.max} onClick={send}>
          {busy ? 'Sending…' : `Ask ${chosen.length} seller${chosen.length === 1 ? '' : 's'} and share my number`}
        </button>
        <button type="button" className="btn btn-ghost btn-small" onClick={onDone}>Cancel</button>
      </div>
    </fieldset>
  );
}

export function BuyStep({ stepRef, bom, type, town, projectKey, onBack, onNext }: {
  stepRef: StepRef; bom: MaterialLine[]; type?: string; town?: string; projectKey?: string; onBack: () => void; onNext: () => void;
}) {
  const [data, setData] = useState<Sourcing | null>(null);
  const [error, setError] = useState('');
  const [area, setArea] = useState<string>('');
  const [quoting, setQuoting] = useState<string | null>(null);
  const packOf = useMemo(() => new Map(bom.map((l) => [l.key, l.shop.pack])), [bom]);
  useEffect(() => {
    let alive = true;
    call<Sourcing>('/v1/build/sourcing', { body: { items: bom.map(({ key, name, unit, quantity, shop }) => ({ key, name, unit, quantity, shop })), ...(area ? { area } : {}), ...(type ? { type } : {}), ...(projectKey ? { projectKey } : {}) } })
      .then((r) => {
        if (!alive) return;
        setData(r);
        // The project's town, when it names one of the market's areas, is the first guess.
        if (!area && town) { const hit = r.areas.find((a) => a.label.toLowerCase() === town.trim().toLowerCase()); if (hit) setArea(hit.code); }
      }).catch((e) => { if (alive) setError(errorText(e)); });
    return () => { alive = false; };
  }, [bom, area, type, town, projectKey]);
  const staleDays = data?.priceBook.staleAfterDays ?? 14;
  return (
    <div className="stack">
      <StepHead stepRef={stepRef} kicker="Your design · Where to buy" title="Where to buy, and what it costs">Typical local prices for each item, from every listing and price check on Kọ́léNest, and the nearby sellers who stock it.</StepHead>
      <ConceptNotice />
      {data?.illustrative && <p className="small muted" role="note" style={{ margin: 0 }}>Prices are illustrative: the demo market's listings and checks are sample data.</p>}
      <div className="field" style={{ maxWidth: '22rem' }}>
        <label htmlFor="buy-area" className="label">Your town</label>
        <select id="buy-area" value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="">Anywhere</option>
          {data?.areas.map((a) => <option key={a.code} value={a.code}>{a.label} ({a.region})</option>)}
        </select>
      </div>
      {error && <p className="notice notice-bad" role="alert">{error}</p>}
      {!data && !error && <p className="muted" role="status">Finding prices and sellers…</p>}
      {data && (
        <>
          <div className="buy-total card-inset" role="status">
            <ShoppingCart size={20} aria-hidden="true" />
            <div>
              <span className="small muted">Estimated cost of materials</span>
              <strong className="big">{money(data.estimate.median)}</strong>
              <span className="small muted">
                Typically {money(data.estimate.low)} to {money(data.estimate.high)}, for the {data.estimate.lines} of {data.lines.length} items with prices{data.area ? ` near ${data.area.label}` : ''}. Others need a quote or are not listed yet.
                {data.estimate.staleLines > 0 && ` ${data.estimate.staleLines} item${data.estimate.staleLines === 1 ? ' leans' : 's lean'} on prices older than ${staleDays} days.`}
              </span>
            </div>
          </div>
          {data.materialsList.locked > 0 && (
            <p className="notice small" role="status">{data.materialsList.locked} more items are in the full materials list ({data.materialsList.price}).</p>
          )}
          <ul className="plain stack buy-list">
            {[...data.lines].sort((a, b) => Number(!!b.estimate || b.sellers.length > 0) - Number(!!a.estimate || a.sellers.length > 0)).map((l) => (
              <li key={l.key} className="buy-line stack-sm">
                <div className="buy-head"><strong>{l.name}</strong><span className="muted">Estimated {fmtQty(l.quantity)} {l.unit}</span></div>
                {l.locked
                  ? <p className="small muted" style={{ margin: 0 }}>In the full materials list.</p>
                  : (
                    <>
                      {l.estimate ? <EstimateLine e={l.estimate} unit={l.unit} staleDays={staleDays} /> : <p className="small muted" style={{ margin: 0 }}>No prices yet. <Link href={l.searchPath}>Search the marketplace</Link> or post a request later.</p>}
                      {l.sponsored.length > 0 && <ul className="plain offers" aria-label="Sponsored">{l.sponsored.map((o) => <SellerCard key={`s-${o.listingId}`} o={o} picking={false} picked={false} toggle={() => undefined} />)}</ul>}
                      {l.sellers.length > 0 && (quoting === l.key
                        ? <GetQuotes line={{ ...l, pack: packOf.get(l.key) } as Line} sellers={[...l.sellers, ...l.sponsored.filter((x) => !l.sellers.some((y) => y.listingId === x.listingId))]} area={area || data.area?.code || ''} pick={data.quotePick} onDone={() => setQuoting(null)} />
                        : (
                          <>
                            <ul className="plain offers" aria-label="Sellers near you">{l.sellers.map((o) => <SellerCard key={o.listingId} o={o} picking={false} picked={false} toggle={() => undefined} />)}</ul>
                            {l.sellers.length + l.sponsored.length >= data.quotePick.min && (
                              area
                                ? <div><button type="button" className="btn btn-small" onClick={() => setQuoting(l.key)}>Get quotes</button></div>
                                : <p className="small muted" style={{ margin: 0 }}>Choose your town to get quotes from {data.quotePick.min} to {data.quotePick.max} sellers.</p>
                            )}
                          </>
                        ))}
                    </>
                  )}
              </li>
            ))}
          </ul>
          <p className="small muted">Sellers are ranked by distance, price and rating. Sponsored sellers paid to be shown; they are always labelled and never change the typical price or anyone else's place. Prices are what sellers list and can change.</p>
          <p className="small muted">{data.goodsNote} Agree delivery and inspect before you pay.</p>
        </>
      )}
      <Nav onBack={onBack} onNext={onNext} next="Open the project record" />
    </div>
  );
}
