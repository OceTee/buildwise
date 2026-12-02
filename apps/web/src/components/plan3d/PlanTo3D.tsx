'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { FileUp, Ruler } from 'lucide-react';
import { planSummary, type PlanPoint, type PlanReading } from '@bw/domain';
import { engine } from '@/lib/engine';
import { readPdfPage, readPicture, type Sheet } from './sheet';

const PlanModel3D = dynamic(() => import('./PlanModel3D'), { ssr: false, loading: () => <p role="status">Opening the 3D view…</p> });
const MAX_MB = 25;
const TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

/**
 * Upload a floor-plan drawing and see it in 3D: the walls, doors and windows are measured from the drawing itself (no
 * AI). The drawing never leaves the browser.
 */
export function PlanTo3D() {
  const [file, setFile] = useState<File | null>(null); const [page, setPage] = useState(1);
  const [sheet, setSheet] = useState<Sheet | null>(null); const [reading, setReading] = useState<PlanReading | null>(null);
  const [state, setState] = useState<'idle' | 'opening' | 'reading' | 'done'>('idle'); const [error, setError] = useState('');
  const [measure, setMeasure] = useState<{ points: PlanPoint[]; length: string; unit: 'm' | 'ft' } | null>(null);

  // Open the drawing, then read it (in the background, so the page stays responsive).
  useEffect(() => {
    if (!file) return; let live = true;
    setState('opening'); setError(''); setReading(null); setMeasure(null);
    (isPdf(file) ? readPdfPage(file, page) : readPicture(file)).then(async (s) => {
      if (!live) return; setSheet(s); setState('reading');
      const r = await engine('plan', { bitmap: s.bitmap, given: s.stated ? { scale: s.stated, from: 'drawing' } : undefined });
      if (live) { setReading(r); setState('done'); }
    }).catch(() => { if (live) { setError('This file could not be opened. Try an unlocked PDF, or a PNG or JPEG picture of the plan.'); setState('idle'); } });
    return () => { live = false; };
  }, [file, page]);

  const remeasure = async (scale: number) => {
    if (!sheet) return; setState('reading');
    setReading(await engine('plan', { bitmap: sheet.bitmap, given: { scale, from: 'measured' } })); setState('done'); setMeasure(null);
  };
  const sum = reading ? planSummary(reading) : null;

  return (
    <section className="plan3d stack" aria-labelledby="plan3d-h">
      <header className="stack-sm">
        <p className="small muted">Your own plan</p>
        <h1 id="plan3d-h">See your plan in 3D</h1>
        <p className="lede">Upload a floor-plan drawing, a PDF or a picture of it. Kọ́léNest finds the walls, doors and windows in the drawing and stands them up in 3D, measured from the drawing itself.</p>
      </header>
      <div className="card stack-sm">
        <label htmlFor="plan3d-file" className="plan3d-pick"><FileUp size={20} aria-hidden="true" /> <strong>{file ? 'Choose another drawing' : 'Choose your floor plan'}</strong></label>
        <input id="plan3d-file" type="file" accept=".pdf,application/pdf,image/png,image/jpeg,image/webp" aria-describedby="plan3d-note" onChange={(e) => {
          const f = e.currentTarget.files?.[0]; if (!f) return;
          if (!TYPES.includes(f.type) && !/\.(pdf|png|jpe?g|webp)$/i.test(f.name)) { setError('Choose a PDF, PNG, JPEG or WebP file.'); return; }
          if (f.size > MAX_MB * 1024 * 1024) { setError(`Choose a file up to ${MAX_MB} MB.`); return; }
          setPage(1); setFile(f);
        }} />
        <p id="plan3d-note" className="small muted">One floor plan per page or picture, drawn from above, as straight as you can. PDFs exported from drawing software read best. Your drawing stays in this browser: it is not uploaded anywhere.</p>
        {sheet && sheet.pages > 1 && <label className="row">Page <select value={page} onChange={(e) => setPage(Number(e.target.value))}>{Array.from({ length: sheet.pages }, (_, i) => <option key={i} value={i + 1}>Page {i + 1} of {sheet.pages}</option>)}</select></label>}
        {error && <p role="alert">{error}</p>}
        {(state === 'opening' || state === 'reading') && <p role="status">{state === 'opening' ? 'Opening your drawing…' : 'Finding the walls, doors and windows…'}</p>}
      </div>

      {sheet && <div className="plan3d-grid">
        <section className="card stack-sm" aria-labelledby="plan3d-sheet-h">
          <h2 id="plan3d-sheet-h">Your drawing</h2>
          <SheetView sheet={sheet} reading={reading} marks={measure?.points ?? null} onMark={measure ? (p) => setMeasure((m) => m && { ...m, points: m.points.length >= 2 ? [p] : [...m.points, p] }) : undefined} />
          <p className="small muted"><span className="key-wall" aria-hidden="true" /> walls <span className="key-door" aria-hidden="true" /> doors <span className="key-window" aria-hidden="true" /> windows, as read from the drawing.</p>
        </section>
        <section className="card stack-sm" aria-labelledby="plan3d-3d-h">
          <h2 id="plan3d-3d-h">In 3D</h2>
          {reading && reading.walls.length ? <div className="plan3d-view"><PlanModel3D reading={reading} /></div> : reading ? <p>No walls were found in this drawing.</p> : <p role="status">Reading…</p>}
          {reading && <p className="small muted">Drag to turn, scroll or pinch to zoom. Walls stand 3 m high, doors 2.1 m high, windows from 0.9 to 2.1 m.</p>}
        </section>
      </div>}

      {reading && sum && <section className="card stack-sm" aria-labelledby="plan3d-sum-h">
        <h2 id="plan3d-sum-h">What was read</h2>
        <ul className="plain stack-sm">
          <li><strong>{reading.walls.length} walls</strong>, {sum.wallM} m of wall in all, most about {Math.round(reading.wallPx * reading.scale * 1000)} mm thick</li>
          <li><strong>{sum.doors} doors</strong> and <strong>{sum.windows} windows</strong> ({sum.openingM} m of openings)</li>
          <li>About <strong>{sum.footprint.w} × {sum.footprint.d} m</strong> outside</li>
          <li>Sizes {reading.scaleFrom === 'drawing' ? 'from the scale printed on the drawing' : reading.scaleFrom === 'measured' ? 'from the length you marked' : 'assume the walls are 225 mm thick'}.</li>
        </ul>
        {reading.notes.filter((n) => !n.startsWith('Sizes assume')).map((n) => <p key={n} className="small muted">{n}</p>)}
        {!measure ? <button type="button" className="btn" onClick={() => setMeasure({ points: [], length: '', unit: 'm' })}><Ruler size={16} aria-hidden="true" /> {reading.scaleFrom === 'assumed' ? 'Set the exact size' : 'Correct the size'}</button>
          : <div className="stack-sm" role="group" aria-label="Mark a length you know">
            <p className="small">Click both ends of a length you know on the drawing, such as a printed dimension or a wall you have measured. Then enter it.</p>
            <p className="small muted" role="status">{measure.points.length} of 2 points marked</p>
            <div className="row wrap">
              <label>Length <input inputMode="decimal" value={measure.length} onChange={(e) => setMeasure({ ...measure, length: e.target.value })} size={6} /></label>
              <label>Unit <select value={measure.unit} onChange={(e) => setMeasure({ ...measure, unit: e.target.value as 'm' | 'ft' })}><option value="m">metres</option><option value="ft">feet</option></select></label>
              <button type="button" className="btn btn-primary" disabled={measure.points.length !== 2 || !(Number(measure.length) > 0)} onClick={() => {
                const [a, b] = measure.points as [PlanPoint, PlanPoint]; const px = Math.hypot(b.x - a.x, b.y - a.y);
                const m = Number(measure.length) * (measure.unit === 'ft' ? 0.3048 : 1); if (px > 4) void remeasure(m / px);
              }}>Use this length</button>
              <button type="button" className="btn btn-ghost" onClick={() => setMeasure(null)}>Cancel</button>
            </div>
          </div>}
      </section>}
    </section>
  );
}

/** The drawing with what was read drawn over it; while measuring, clicks mark points. */
function SheetView({ sheet, reading, marks, onMark }: { sheet: Sheet; reading: PlanReading | null; marks: PlanPoint[] | null; onMark?: (p: PlanPoint) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const at = (e: PointerEvent<SVGSVGElement>): PlanPoint | null => { const m = svg.current?.getScreenCTM(); if (!m) return null; const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()); return { x: p.x, y: p.y }; };
  const [whole, setWhole] = useState(false);
  // Close in on the plan (the walls read and a margin), unless the whole sheet is asked for.
  const box = (() => {
    if (whole || !reading?.walls.length) return [0, 0, sheet.width, sheet.height] as const;
    const xs = reading.walls.flatMap((w) => [w.a.x, w.b.x]), ys = reading.walls.flatMap((w) => [w.a.y, w.b.y]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); const m = 0.12 * Math.max(x1 - x0, y1 - y0) + 2 * reading.wallPx;
    return [Math.max(0, x0 - m), Math.max(0, y0 - m), Math.min(sheet.width, x1 + m) - Math.max(0, x0 - m), Math.min(sheet.height, y1 + m) - Math.max(0, y0 - m)] as const;
  })();
  const dot = Math.max(box[2], box[3]) / 120;
  // The reading is of the drawing turned level: drawn over the original, it is turned back.
  const back = reading?.angle ? `rotate(${-reading.angle} ${sheet.width / 2} ${sheet.height / 2})` : undefined;
  return (
    <div className="plan3d-sheet">
      <svg ref={svg} viewBox={box.join(' ')} role="img" aria-label={onMark ? 'Your drawing: click both ends of a length you know' : 'Your drawing, with the walls, doors and windows read from it'}
        className={onMark ? 'marking' : undefined} onPointerUp={onMark ? (e) => { const p = at(e); if (p) onMark(p); } : undefined}>
        <image href={sheet.url} width={sheet.width} height={sheet.height} />
        <g transform={back}>
        {reading?.walls.map((w) => <line key={w.id} x1={w.a.x} y1={w.a.y} x2={w.b.x} y2={w.b.y} className="read-wall" strokeWidth={w.t} />)}
        {reading?.openings.map((o) => {
          const w = reading.walls.find((x) => x.id === o.wall)!; const horiz = w.a.y === w.b.y; const p = (k: number) => (horiz ? { x: w.a.x + k, y: w.a.y } : { x: w.a.x, y: w.a.y + k });
          const a = p(o.from), b = p(o.to);
          return <line key={o.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={o.kind === 'door' ? 'read-door' : 'read-window'} strokeWidth={w.t * 1.4} />;
        })}
        </g>
        {marks && marks.length === 2 && <line x1={marks[0]!.x} y1={marks[0]!.y} x2={marks[1]!.x} y2={marks[1]!.y} className="read-measure" strokeWidth={dot / 3} />}
        {marks?.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={dot} className="read-mark" />)}
      </svg>
      {reading?.walls.length ? <button type="button" className="btn btn-small btn-ghost" onClick={() => setWhole(!whole)}>{whole ? 'Close in on the plan' : 'Show the whole sheet'}</button> : null}
    </div>
  );
}
