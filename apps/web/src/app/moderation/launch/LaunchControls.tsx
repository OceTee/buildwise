'use client';
import { call } from '@/lib/client';
import { useRun } from '@/lib/use-run';

/** Sets (or, with 0, removes) a launch target for a metric and a place; audited. */
export function TargetForm({ metrics }: { metrics: { value: string; label: string }[] }) {
  const a = useRun();
  return (
    <form className="stack-sm" onSubmit={(e) => {
      e.preventDefault(); const f = new FormData(e.currentTarget);
      void a.run(async () => {
        const r = await call('/v1/moderation/launch/targets', { method: 'PUT', body: { metric: String(f.get('metric')), place: String(f.get('place') ?? ''), target: Number(f.get('target')) } });
        return r.target ? 'Target saved.' : 'Target removed.';
      });
    }}>
      <div className="row">
        <div><label htmlFor="lt-metric">What</label><select id="lt-metric" name="metric">{metrics.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></div>
        <div><label htmlFor="lt-place">Country or city <span className="hint">Empty = the total</span></label><input id="lt-place" name="place" maxLength={80} placeholder="e.g. Nigeria, Ikorodu" /></div>
        <div><label htmlFor="lt-target">Target <span className="hint">0 removes it</span></label><input id="lt-target" name="target" type="number" min={0} max={10000000} step={1} required /></div>
      </div>
      <button className="btn btn-small btn-primary" type="submit" disabled={a.busy}>Save target</button>
      {a.status}
    </form>
  );
}

/** Records the quantity surveyor's check: who, when, what was checked. */
export function QsCheckForm() {
  const a = useRun();
  return (
    <form className="stack-sm" onSubmit={(e) => {
      e.preventDefault(); const form = e.currentTarget; const f = new FormData(form);
      void a.run(async () => {
        await call('/v1/moderation/launch/qs-checks', { body: { checkedBy: String(f.get('checkedBy') ?? ''), checkedOn: String(f.get('checkedOn') ?? ''), scope: String(f.get('scope') || '') || undefined } });
        form.reset();
        return 'Check recorded.';
      });
    }}>
      <div className="row">
        <div><label htmlFor="qs-by">Checked by</label><input id="qs-by" name="checkedBy" required minLength={2} maxLength={120} placeholder="Name and qualification" /></div>
        <div><label htmlFor="qs-on">Date of the check</label><input id="qs-on" name="checkedOn" type="date" required /></div>
      </div>
      <div><label htmlFor="qs-scope">What was checked <span className="hint">Optional</span></label><input id="qs-scope" name="scope" maxLength={500} placeholder="e.g. materials lists for bungalows and duplexes" /></div>
      <button className="btn btn-small btn-primary" type="submit" disabled={a.busy}>Record the check</button>
      {a.status}
    </form>
  );
}

/** Removes a person from the waitlist when they ask (both tabs); the Google Sheet copy is removed by hand. */
export function RemoveFromWaitlist({ sheetConnected }: { sheetConnected: boolean }) {
  const a = useRun();
  return (
    <form className="stack-sm" onSubmit={(e) => {
      e.preventDefault(); const form = e.currentTarget; const f = new FormData(form);
      void a.run(async () => {
        const r = await call('/v1/moderation/launch/waitlist/remove', { body: { phone: String(f.get('phone') ?? ''), country: String(f.get('country') || 'Nigeria') } });
        form.reset();
        return r.removed ? `Removed ${r.removed} sign-up${r.removed > 1 ? 's' : ''}.${sheetConnected ? ' Delete the row from the Google Sheet too.' : ''}` : 'No sign-up with that number.';
      });
    }}>
      <div className="row">
        <div><label htmlFor="rm-phone">WhatsApp number</label><input id="rm-phone" name="phone" type="tel" required maxLength={30} /></div>
        <div><label htmlFor="rm-country">Country <span className="hint">For numbers without a country code</span></label><input id="rm-country" name="country" defaultValue="Nigeria" maxLength={60} /></div>
      </div>
      <button className="btn btn-small btn-danger" type="submit" disabled={a.busy}>Remove from the waitlist</button>
      {a.status}
    </form>
  );
}
