'use client';
import { useMemo, useState } from 'react';
import { findDesign, type Design, type DesignBrief, type DesignConfig, type DesignEdit, type Plot } from '@bw/domain';

/**
 * "Keep this layout, change the size" (brief 5.8): the same design, rebuilt with every room a little larger or smaller.
 * Its idea (rooms, their order and links) stays; only sizes change. A size it cannot take on this land is said, not shown.
 */
export function ResizeLayout({ plot, brief, design, cfg, onResize }: { plot: Plot; brief: DesignBrief; design: Design; cfg: DesignConfig; onResize: (roomScale: number) => void }) {
  const now = brief.roomScale ?? 1;
  const [k, setK] = useState(now);
  const tried = useMemo(() => (Math.abs(k - now) < 0.01 ? design : findDesign(plot, { ...brief, roomScale: k }, design.id, cfg)), [k, now, plot, brief, design, cfg]);
  const ok = !!tried && tried.checks.every((c) => c.status !== 'fail');
  return (
    <section className="card stack-sm" aria-labelledby="resize-h">
      <h2 id="resize-h" className="h-sub">Keep this layout, change the size</h2>
      <label className="field">
        <span className="small">Room sizes: <strong>{Math.round(k * 100)}%</strong> of usual{tried ? `, about ${Math.round(tried.metrics.grossFloorM2)} m² of floor` : ''}</span>
        <input type="range" min={0.75} max={1.6} step={0.05} value={k} onChange={(e) => setK(Number(e.target.value))} aria-describedby="resize-note" />
      </label>
      <p id="resize-note" className="small muted" role="status">
        {Math.abs(k - now) < 0.01 ? `Now ${Math.round(design.metrics.grossFloorM2)} m². The rooms you chose and how they connect stay the same at every size.`
          : ok ? `This layout at ${Math.round(tried!.metrics.grossFloorM2)} m² (now ${Math.round(design.metrics.grossFloorM2)} m²).` : 'This layout does not fit your land at that size; try a smaller step.'}
      </p>
      {Math.abs(k - now) >= 0.01 && <div className="row wrap"><button type="button" className="btn btn-primary" disabled={!ok} onClick={() => onResize(k)}>Use this size</button><button type="button" className="btn btn-ghost" onClick={() => setK(now)}>Keep it as it was</button></div>}
    </section>
  );
}

/**
 * Moving the chosen design on the land, or turning it the other way round (brief 4.5): as edits, so they can be undone
 * like any other. A move past the building line is refused with how far it can go.
 */
export function PlaceOnLand({ edits, results, onEdits }: { edits: DesignEdit[]; results: (string | null)[]; onEdits: (e: DesignEdit[]) => void }) {
  const moves = edits.filter((e) => e.op === 'shift' || e.op === 'flip').length;
  const last = results.length ? results[results.length - 1] : null;
  const add = (e: DesignEdit) => onEdits([...edits, e]);
  return (
    <section className="card stack-sm" aria-labelledby="land-h">
      <h2 id="land-h" className="h-sub">Move it on your land</h2>
      <div className="row wrap" role="group" aria-label="Move the building">
        <button type="button" className="btn btn-small" onClick={() => add({ op: 'shift', dx: -0.5, dy: 0 })}>Left 0.5 m</button>
        <button type="button" className="btn btn-small" onClick={() => add({ op: 'shift', dx: 0.5, dy: 0 })}>Right 0.5 m</button>
        <button type="button" className="btn btn-small" onClick={() => add({ op: 'shift', dx: 0, dy: -0.5 })}>Towards the street</button>
        <button type="button" className="btn btn-small" onClick={() => add({ op: 'shift', dx: 0, dy: 0.5 })}>Further back</button>
        <button type="button" className="btn btn-small" onClick={() => add({ op: 'flip' })}>Turn it the other way round</button>
        {moves > 0 && <button type="button" className="btn btn-small btn-ghost" onClick={() => onEdits(edits.filter((e) => e.op !== 'shift' && e.op !== 'flip'))}>Put it back</button>}
      </div>
      <p className="small muted" role="status">{last && (edits.at(-1)?.op === 'shift' || edits.at(-1)?.op === 'flip') ? last : 'The street side stays the front. Parking, garden and checks follow the building wherever it stands.'}</p>
    </section>
  );
}
