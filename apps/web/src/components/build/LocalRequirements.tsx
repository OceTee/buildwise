'use client';

import { useState } from 'react';
import { call } from '@/lib/client';

export interface SourceReview {
  sourceStatus: 'unavailable' | 'not_configured' | 'discovered';
  scope?: 'global' | 'local';
  region?: 'west-africa' | 'worldwide';
  candidates?: { title: string; url: string; host: string; excerpt: string | null }[];
}

export function LocalRequirements({ discovered, type, taste }: { discovered?: SourceReview; type: string; taste: string | null }) {
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<SourceReview | null>(null);
  const shown = review ?? discovered;
  const check = async () => {
    setBusy(true);
    try {
      setReview(await call<SourceReview>(`/v1/build/sources?${new URLSearchParams({
        type, ...(taste ? { taste } : {}),
      })}`));
    } catch {
      setReview({ sourceStatus: 'unavailable' });
    } finally {
      setBusy(false);
    }
  };

  return <section className="stack-sm card" aria-labelledby="local-requirements">
    <h2 id="local-requirements" className="h-sub">{shown?.scope === 'local' ? 'Planning sources for your area' : shown?.region === 'worldwide' ? 'Design references from around the world' : 'Design references from Nigeria and West Africa'}</h2>
    <p className="small">Kọ́léNest checks concept geometry. Site fit and local approvals are assessed separately.</p>
    <button className="btn" type="button" disabled={busy} onClick={() => void check()}>
      {busy ? 'Looking up planning sources…' : 'Look up planning sources'}
    </button>
    <div aria-live="polite">
      {shown?.sourceStatus === 'not_configured' && <p className="small">Global planning search needs an API key on the Kọ́léNest server.</p>}
      {shown?.sourceStatus === 'discovered' && <>
        <p className="small">{shown.candidates?.length
          ? 'Architectural precedents for the brief.'
          : 'No references found for this brief.'}</p>
        <ul>{shown.candidates?.map((candidate) => <li key={candidate.url}>
          <a href={candidate.url} target="_blank" rel="noreferrer">{candidate.title}</a> <span className="muted">{candidate.host}</span>
          {/* One line in our own words, never text copied from the page. */}
          <p className="small muted">{shown.scope === 'local' ? 'Planning or building rules that may apply to your land: check them with the local authority.' : `A ${type.replace('-', ' ')} project to look at for its plan, its entrance and how it uses the outdoors.`}</p>
        </li>)}</ul>
      </>}
      {shown?.sourceStatus === 'unavailable' && <p className="small">The official guidance could not be checked. Try again later.</p>}
    </div>
  </section>;
}
