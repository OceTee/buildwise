import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { staffCan } from '@bw/domain';
import { ago } from '@/lib/format';
import { api, getMe } from '@/lib/server';
import { QsCheckForm, RemoveFromWaitlist, TargetForm } from './LaunchControls';

export const metadata: Metadata = { title: 'Launch gate' };

interface Count { place: string; label: string; n: number; target: number | null; met: boolean | null; founding?: number; listings?: number }
interface LaunchData {
  waitlist: {
    builders: { n: number; week: number; flagged: number; target: number | null; byCountry: Count[]; byCity: Count[] };
    sellers: { n: number; week: number; flagged: number; target: number | null; byCity: Count[] };
    sheet: { connected: boolean; pending: number | null };
    flagged: { id: string; tab: string; name: string; town: string | null; business: string | null; heard: string | null; flags: string[]; createdAt: string }[];
  };
  liveSellers: { total: number; founding: number; listings: number; target: number | null; byCity: Count[] };
  targets: { metric: string; metricLabel: string; place: string; target: number; updatedBy: string | null; updatedAt: string }[];
  metrics: { value: string; label: string }[];
  config: { total: number; unverified: { path: string; value: unknown; unit: string | null; reviewer: string; source: string }[] };
  qsChecks: { id: string; checkedBy: string; checkedOn: string; scope: string | null; recordedBy: string | null; recordedAt: string }[];
  analytics: {
    funnel: { name: string; label: string; last7: number; last30: number }[];
    growth: { week: string; source: string; n: number }[];
    cost: { days: number; lines: { kind: string; calls: number; unitCost: number | null; cost: number | null }[]; aiCost: number; hosting: number | null; hostingSet: boolean; total: number; designsStarted: number; perDesign: number | null; missing: string[]; currency: string };
  };
}

const FLAG_LABELS: Record<string, string> = { formula: 'Spreadsheet formula neutralised', link: 'Contains a link', scam_signals: 'Scam phrases', payment_instructions: 'Payment instructions' };
const usd = (n: number | null) => (n == null ? 'not set' : `$${n.toFixed(2)}`);

function Against({ title, rows, total, totalTarget, extra }: { title: string; rows: Count[]; total: number; totalTarget: number | null; extra?: boolean }) {
  return (
    <div className="stack-sm">
      <h3 style={{ margin: 0 }}>{title}</h3>
      <p className="small" style={{ margin: 0 }}>Total <strong>{total}</strong>{totalTarget != null && <> of a target of {totalTarget} ({total >= totalTarget ? 'met' : `${totalTarget - total} to go`})</>}</p>
      {rows.length === 0 ? <p className="small muted" style={{ margin: 0 }}>None yet.</p> : (
        <div className="table-wrap">
          <table className="small table">
            <caption className="sr-only">{title}</caption>
            <thead><tr><th scope="col">Place</th><th scope="col" className="num">Count</th>{extra && <><th scope="col" className="num">Founding</th><th scope="col" className="num">Listings</th></>}<th scope="col" className="num">Target</th><th scope="col">Status</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.place}>
                <td>{r.label}</td><td className="num">{r.n}</td>
                {extra && <><td className="num">{r.founding ?? 0}</td><td className="num">{r.listings ?? 0}</td></>}
                <td className="num">{r.target ?? '–'}</td>
                <td>{r.met == null ? <span className="muted">no target</span> : r.met ? <span className="pill">met</span> : <span className="pill pill-warn">{(r.target ?? 0) - r.n} to go</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * The launch gate (operations admins only): the waitlist and live sellers against the owner's targets, the
 * engineering values still unverified, the quantity surveyor's check, and the journey numbers with running costs.
 * Nothing on this page is public.
 */
export default async function LaunchGate() {
  const me = await getMe();
  if (!me || !staffCan(me.staffRole, 'launch')) notFound();
  const r = await api<LaunchData>('/v1/moderation/launch');
  if (r.status !== 200) notFound();
  const d = r.data;
  const w = d.waitlist;
  const c = d.analytics.cost;
  const exp = (what: string) => `/api/v1/moderation/launch/export?what=${what}`;
  return (
    <>
      <h1>Launch gate</h1>
      <p className="small muted" style={{ margin: 0 }}>Owner only. Counts leave out test accounts and test listings. Targets and the QS check are written to the audit log, and so is every export.</p>

      <section className="card stack" aria-labelledby="wl-h">
        <h2 id="wl-h" style={{ margin: 0 }}>Waitlist</h2>
        <p className="small" style={{ margin: 0 }}>
          {w.builders.n} builders ({w.builders.week} this week) and {w.sellers.n} sellers and professionals ({w.sellers.week} this week).{' '}
          {w.sheet.connected ? (w.sheet.pending ? `${w.sheet.pending} not yet copied to the Google Sheet.` : 'All copied to the Google Sheet.') : 'Google Sheet export not connected (WAITLIST_SHEET_URL).'}
          {' '}<a href={exp('waitlist')}>Download all sign-ups (CSV)</a>
        </p>
        <Against title="Builders by country" rows={w.builders.byCountry} total={w.builders.n} totalTarget={w.builders.target} />
        <Against title="Builders by city" rows={w.builders.byCity} total={w.builders.n} totalTarget={null} />
        <Against title="Sellers by city" rows={w.sellers.byCity} total={w.sellers.n} totalTarget={w.sellers.target} />
        {w.flagged.length > 0 && (
          <details>
            <summary className="small">{w.flagged.length} recent sign-up{w.flagged.length > 1 ? 's' : ''} flagged</summary>
            <ul className="plain stack-sm small">{w.flagged.map((f) => (
              <li key={f.id}><strong>{f.name}</strong> ({f.tab}{f.town ? `, ${f.town}` : ''}{f.business ? `, ${f.business}` : ''}) {ago(f.createdAt)} {f.flags.map((x) => <span key={x} className="pill pill-warn">{FLAG_LABELS[x] ?? x}</span>)}</li>
            ))}</ul>
          </details>
        )}
      </section>

      <section className="card stack" aria-labelledby="live-h">
        <h2 id="live-h" style={{ margin: 0 }}>Sellers with live listings</h2>
        <p className="small" style={{ margin: 0 }}>{d.liveSellers.total} sellers with {d.liveSellers.listings} live listings; {d.liveSellers.founding} of them founding sellers (listed before launch).</p>
        <Against title="By city" rows={d.liveSellers.byCity} total={d.liveSellers.total} totalTarget={d.liveSellers.target} extra />
      </section>

      <section className="card stack-sm" aria-labelledby="targets-h">
        <h2 id="targets-h" style={{ margin: 0 }}>Targets</h2>
        <p className="small muted" style={{ margin: 0 }}>Set the number you want before launch, per country (builders) or city. Leave the place empty for a total.</p>
        {d.targets.length > 0 && (
          <ul className="plain small stack-sm">{d.targets.map((t) => (
            <li key={`${t.metric}:${t.place}`}>{t.metricLabel}, {t.place || 'total'}: <strong>{t.target}</strong> <span className="muted">({t.updatedBy ?? 'someone'}, {ago(t.updatedAt)})</span></li>
          ))}</ul>
        )}
        <TargetForm metrics={d.metrics} />
      </section>

      <section className="card stack-sm" aria-labelledby="cfg-h">
        <h2 id="cfg-h" style={{ margin: 0 }}>Engineering values not yet verified</h2>
        <p className="small" style={{ margin: 0 }}>{d.config.unverified.length} of {d.config.total} values still need an engineer to sign them off.</p>
        {d.config.unverified.length > 0 && (
          <details>
            <summary className="small">Show them</summary>
            <div className="table-wrap">
              <table className="small table">
                <caption className="sr-only">Unverified engineering values</caption>
                <thead><tr><th scope="col">Value</th><th scope="col">Setting</th><th scope="col">Reviewer</th><th scope="col">Source</th></tr></thead>
                <tbody>{d.config.unverified.map((v) => (
                  <tr key={v.path}><td className="mono">{v.path}</td><td>{typeof v.value === 'object' ? JSON.stringify(v.value) : String(v.value)}{v.unit ? ` ${v.unit}` : ''}</td><td>{v.reviewer}</td><td>{v.source}</td></tr>
                ))}</tbody>
              </table>
            </div>
          </details>
        )}
      </section>

      <section className="card stack-sm" aria-labelledby="qs-h">
        <h2 id="qs-h" style={{ margin: 0 }}>Quantity surveyor check</h2>
        {d.qsChecks.length === 0 ? <p className="small notice" style={{ margin: 0 }}>No check recorded yet. The materials quantities have not been checked by a quantity surveyor.</p> : (
          <ul className="plain small stack-sm">{d.qsChecks.map((q) => (
            <li key={q.id}><strong>{q.checkedBy}</strong> checked on {q.checkedOn}{q.scope ? `: ${q.scope}` : ''} <span className="muted">(recorded by {q.recordedBy ?? 'someone'}, {ago(q.recordedAt)})</span></li>
          ))}</ul>
        )}
        <QsCheckForm />
      </section>

      <section className="card stack" aria-labelledby="an-h">
        <h2 id="an-h" style={{ margin: 0 }}>Journey</h2>
        <p className="small muted" style={{ margin: 0 }}>Anonymous: one count per device per day for each step, staff left out, nothing personal kept.</p>
        <div className="table-wrap">
          <table className="small table">
            <caption className="sr-only">Journey steps</caption>
            <thead><tr><th scope="col">Step</th><th scope="col" className="num">Last 7 days</th><th scope="col" className="num">Last 30 days</th></tr></thead>
            <tbody>{d.analytics.funnel.map((f) => <tr key={f.name}><td>{f.label}</td><td className="num">{f.last7}</td><td className="num">{f.last30}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="small" style={{ margin: 0 }}><a href={exp('funnel')}>Download by day (CSV)</a></p>

        <h3 style={{ margin: 0 }}>Waitlist growth by source</h3>
        {d.analytics.growth.length === 0 ? <p className="small muted" style={{ margin: 0 }}>No sign-ups in the last 12 weeks.</p> : (
          <div className="table-wrap">
            <table className="small table">
              <caption className="sr-only">Sign-ups per week by source</caption>
              <thead><tr><th scope="col">Week starting</th><th scope="col">Source</th><th scope="col" className="num">Sign-ups</th></tr></thead>
              <tbody>{d.analytics.growth.map((g) => <tr key={`${g.week}:${g.source}`}><td>{g.week}</td><td>{g.source}</td><td className="num">{g.n}</td></tr>)}</tbody>
            </table>
          </div>
        )}
        <p className="small" style={{ margin: 0 }}><a href={exp('growth')}>Download all weeks (CSV)</a></p>

        <h3 style={{ margin: 0 }}>Running cost per design (estimate)</h3>
        <p className="small notice" style={{ margin: 0 }}>Estimates, in US dollars, for the last {c.days} days: AI calls counted per kind times the unit costs set in AI_UNIT_COSTS_USD, plus HOSTING_MONTHLY_USD prorated. Not a bill.</p>
        <div className="table-wrap">
          <table className="small table">
            <caption className="sr-only">Running cost estimate</caption>
            <thead><tr><th scope="col">AI job</th><th scope="col" className="num">Calls</th><th scope="col" className="num">Per call</th><th scope="col" className="num">Cost</th></tr></thead>
            <tbody>
              {c.lines.map((l) => <tr key={l.kind}><td>{l.kind}</td><td className="num">{l.calls}</td><td className="num">{usd(l.unitCost)}</td><td className="num">{l.cost == null ? 'not counted' : usd(l.cost)}</td></tr>)}
              <tr><td>Hosting</td><td /><td className="num">{c.hostingSet ? 'per month' : ''}</td><td className="num">{c.hosting == null ? 'not set' : usd(c.hosting)}</td></tr>
              <tr><th scope="row">Total</th><td /><td /><td className="num"><strong>{usd(c.total)}</strong></td></tr>
            </tbody>
          </table>
        </div>
        <p className="small" style={{ margin: 0 }}>
          {c.designsStarted} designs started; <strong>{c.perDesign == null ? 'no cost per design yet' : `${usd(c.perDesign)} per design`}</strong>.
          {c.missing.length > 0 && <> No unit cost set for {c.missing.join(', ')}, so {c.missing.length > 1 ? 'they are' : 'it is'} left out.</>}
          {' '}<a href={exp('costs')}>Download (CSV)</a>
        </p>
      </section>

      <section className="card stack-sm" aria-labelledby="rm-h">
        <h2 id="rm-h" style={{ margin: 0 }}>Remove someone from the waitlist</h2>
        <p className="small muted" style={{ margin: 0 }}>When a person asks to be removed. Their sign-ups are deleted from both lists here; the audit log keeps only a hash of the number.</p>
        <RemoveFromWaitlist sheetConnected={w.sheet.connected} />
      </section>
    </>
  );
}
