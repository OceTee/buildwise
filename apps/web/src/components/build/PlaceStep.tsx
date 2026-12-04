'use client';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Move, Sparkles, Wand2 } from 'lucide-react';
import { engine } from '@/lib/engine';
import { BUILDING_TYPES, buildingLines, groundRects, isHouse, suggestedSite, type Design, type DesignBrief, type DesignConfig, type Plot, type Rect } from '@bw/domain';
import { StepHead, type StepRef } from './ui';

const SNAP = 0.25; const MIN = 5;
const snap = (v: number) => Math.round(v / SNAP) * SNAP;
const r2 = (v: number) => Math.round(v * 100) / 100;
/** Which way each handle pulls when the land lies on its side. */
const TURNED: Record<string, string> = { n: 'e', s: 'w', e: 's', w: 'n', ne: 'se', nw: 'ne', se: 'sw', sw: 'nw' };
type Grip = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** Keeps a rectangle on the buildable ground, at a size someone can live in. */
function keep(r: Rect, lines: Rect): Rect {
  const w = Math.min(lines.w, Math.max(Math.min(MIN, lines.w), r.w)), d = Math.min(lines.d, Math.max(Math.min(MIN, lines.d), r.d));
  return { x: r2(Math.min(lines.x + lines.w - w, Math.max(lines.x, r.x))), y: r2(Math.min(lines.y + lines.d - d, Math.max(lines.y, r.y))), w: r2(w), d: r2(d) };
}
function pull(r: Rect, g: Grip, dx: number, dy: number, lines: Rect): Rect {
  if (g === 'move') return keep({ ...r, x: snap(r.x + dx), y: snap(r.y + dy) }, lines);
  let x0 = r.x, x1 = r.x + r.w, y0 = r.y, y1 = r.y + r.d;
  if (g.includes('w')) x0 = Math.min(x1 - MIN, Math.max(lines.x, snap(x0 + dx))); if (g.includes('e')) x1 = Math.max(x0 + MIN, Math.min(lines.x + lines.w, snap(x1 + dx)));
  if (g.includes('s')) y0 = Math.min(y1 - MIN, Math.max(lines.y, snap(y0 + dy))); if (g.includes('n')) y1 = Math.max(y0 + MIN, Math.min(lines.y + lines.d, snap(y1 + dy)));
  return { x: r2(x0), y: r2(y0), w: r2(x1 - x0), d: r2(y1 - y0) };
}

/**
 * The last step before designing: the land laid flat across the page, and the building as a square above it to drag into
 * place and pull to size. Cars, garden and fence are designed on whatever is left.
 */
export function PlaceStep({ stepRef, plot, brief, cfg, costPerM2, money, example, onBack, onGenerate, onSkip }: {
  stepRef: StepRef; plot: Plot; brief: DesignBrief; cfg: DesignConfig; costPerM2: number; money: (minor: number) => string; example: boolean;
  onBack: (site: Rect) => void; onGenerate: (site: Rect) => void; onSkip: () => void;
}) {
  const lines = useMemo(() => buildingLines(plot, cfg), [plot, cfg]);
  const first = useMemo(() => suggestedSite(plot, brief, cfg), [plot, cfg]); // eslint-disable-line react-hooks/exhaustive-deps
  const [site, setSite] = useState<Rect>(() => (brief.site ? keep(brief.site, lines) : first));
  const svg = useRef<SVGSVGElement>(null); const drag = useRef<{ g: Grip; x: number; y: number; from: Rect; id: number } | null>(null);
  // A plot deeper than it is wide lies on its side on a wide screen, the street at the left, so it fills the page.
  const [wide, setWide] = useState(false);
  useEffect(() => { const q = window.matchMedia('(min-width: 760px)'); const f = () => setWide(q.matches); f(); q.addEventListener('change', f); return () => q.removeEventListener('change', f); }, []);
  const W = plot.widthM, D = plot.depthM; const turn = wide && D > W * 1.15; const pad = 1.6, road = 4.2;
  /** A plan rectangle, and a plan point, on the page. */
  const R = (r: Rect) => (turn ? { x: r.y, y: r.x, width: r.d, height: r.w } : { x: r.x, y: D - r.y - r.d, width: r.w, height: r.d });
  const P = (x: number, y: number): [number, number] => (turn ? [y, x] : [x, D - y]);
  const VB = turn ? [-pad - road, -pad, D + 2 * pad + road, W + 2 * pad] as const : [-pad, -pad, W + 2 * pad, D + 2 * pad + road] as const;
  const at = (e: ReactPointerEvent) => { const m = svg.current!.getScreenCTM(); if (!m) return { x: 0, y: 0 }; const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()); return turn ? { x: q.y, y: q.x } : { x: q.x, y: D - q.y }; };
  const down = (g: Grip) => (e: ReactPointerEvent<SVGElement>) => { e.preventDefault(); e.stopPropagation(); (e.currentTarget as SVGElement).setPointerCapture(e.pointerId); const p = at(e); drag.current = { g, ...p, from: site, id: e.pointerId }; };
  const move = (e: ReactPointerEvent) => { const d = drag.current; if (!d || d.id !== e.pointerId) return; const p = at(e); setSite(pull(d.from, d.g, p.x - d.x, p.y - d.y, lines)); };
  const up = (e: ReactPointerEvent) => { if (drag.current?.id === e.pointerId) drag.current = null; };
  const key = (e: KeyboardEvent) => {
    const dir = (turn ? { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] } : { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] })[e.key]; if (!dir) return; e.preventDefault();
    setSite((s) => (e.shiftKey ? pull(s, dir[0] ? 'e' : 'n', dir[0]! * SNAP, dir[1]! * SNAP, lines) : pull(s, 'move', dir[0]! * SNAP, dir[1]! * SNAP, lines)));
  };
  const field = (k: keyof Rect, v: number) => { if (!Number.isFinite(v)) return; setSite((s) => keep({ ...s, [k]: v }, lines)); };

  // Does the home fit here? Tried for real (a moment after the last change), and its parking shown on the land.
  const [fit, setFit] = useState<{ key: string; design: Design | null } | null>(null); const siteKey = JSON.stringify(site);
  useEffect(() => {
    let live = true; const t = setTimeout(() => {
      void engine('fit', { plot, brief: { ...brief, site }, cfg }).then((d) => { if (live) setFit({ key: siteKey, design: d }); });
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [siteKey, plot, brief, cfg]); // eslint-disable-line react-hooks/exhaustive-deps
  const known = fit?.key === siteKey; const ok = known ? !!fit!.design : null; const ghost = fit?.design ?? null;
  const m2 = site.w * site.d; const what = isHouse(brief.type) ? `${brief.bedrooms}-bedroom ${BUILDING_TYPES[brief.type].label.toLowerCase()}` : BUILDING_TYPES[brief.type].label.toLowerCase();
  const floor = m2 * brief.storeys * (isHouse(brief.type) ? 0.72 : 0.85);
  const grips: [Grip, number, number][] = [['nw', site.x, site.y + site.d], ['n', site.x + site.w / 2, site.y + site.d], ['ne', site.x + site.w, site.y + site.d], ['e', site.x + site.w, site.y + site.d / 2], ['se', site.x + site.w, site.y], ['s', site.x + site.w / 2, site.y], ['sw', site.x, site.y], ['w', site.x, site.y + site.d / 2]];
  const box = R(site); const k = Math.max(W, D) / 40; // sizes of things drawn on the land follow its scale

  return (
    <section className="place" aria-labelledby="step-h">
      <StepHead stepRef={stepRef} kicker="Last step before we design" title="Place your building on the land">Drag the square to where you want it, and pull its edges to the size you want. This is the building only: parking, garden, paths and fence are designed on the rest of your land.</StepHead>
      <div className="place-board" style={{ aspectRatio: `${VB[2]} / ${VB[3]}`, ['--land-ratio' as string]: VB[2] / VB[3] }}>
        <svg ref={svg} viewBox={VB.join(' ')} onPointerMove={move} onPointerUp={up} onPointerCancel={up} role="group" aria-label={`Your land, ${W} by ${D} metres, seen from above with the street ${turn ? 'at the left' : 'at the bottom'}`}>
          <defs>
            <pattern id="pl-grass" width={1.2 * k} height={1.2 * k} patternUnits="userSpaceOnUse"><rect width={1.2 * k} height={1.2 * k} fill="#8fb36a" /><path d={`M${0.2 * k} ${0.5 * k}l${0.1 * k} ${-0.25 * k}M${0.7 * k} ${0.95 * k}l${0.08 * k} ${-0.22 * k}M${0.95 * k} ${0.35 * k}l${0.08 * k} ${-0.2 * k}`} stroke="#7ba157" strokeWidth={0.06 * k} /></pattern>
            <pattern id="pl-grid" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" stroke="#fff" strokeOpacity=".16" strokeWidth=".03" /></pattern>
            <filter id="pl-lift" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy={0.5 * k} stdDeviation={0.5 * k} floodColor="#1c2a10" floodOpacity=".45" /></filter>
          </defs>
          {turn ? <><rect x={VB[0]} y={VB[1]} width={pad + road - 0.5} height={VB[3]} fill="#5b5c60" /><path d={`M${-0.5 - road * 0.7} ${VB[1]}V${VB[1] + VB[3]}`} stroke="#e9e5da" strokeWidth={0.14} strokeDasharray="1.6 1.2" /></> : <><rect x={VB[0]} y={D + 0.5} width={VB[2]} height={road + pad} fill="#5b5c60" /><path d={`M${VB[0]} ${D + 0.5 + road * 0.75}H${VB[0] + VB[2]}`} stroke="#e9e5da" strokeWidth={0.14} strokeDasharray="1.6 1.2" /></>}
          <text x={turn ? -0.5 - road * 0.12 : W / 2} y={turn ? W / 2 : D + 0.5 + road * 0.36} textAnchor="middle" fontSize={0.95 * k} fill="#fff" className="place-t" transform={turn ? `rotate(-90 ${-0.5 - road * 0.12} ${W / 2})` : undefined}>Street</text>
          {['url(#pl-grass)', 'url(#pl-grid)'].map((f) => <rect key={f} {...R({ x: 0, y: 0, w: W, d: D })} fill={f} />)}<rect {...R({ x: 0, y: 0, w: W, d: D })} fill="none" stroke="#4d6b34" strokeWidth={0.18} />
          <rect {...R(lines)} fill="#fff" fillOpacity=".1" stroke="#fff" strokeWidth={0.1} strokeDasharray=".6 .4" />
          <text x={(turn ? D : W) / 2} y={-0.45} textAnchor="middle" fontSize={0.85 * k} className="place-t place-dim">{turn ? D : W} m</text>
          {turn ? <text x={D + 0.95} y={W / 2} textAnchor="middle" fontSize={0.85 * k} transform={`rotate(90 ${D + 0.95} ${W / 2})`} className="place-t place-dim">{W} m</text> : <text x={-0.45} y={D / 2} textAnchor="middle" fontSize={0.85 * k} transform={`rotate(-90 -0.45 ${D / 2})`} className="place-t place-dim">{D} m</text>}
          {known && ghost?.parking.map((p, i) => { const q = R(p); return <g key={i} className="place-park"><rect {...q} rx={0.2} fill="#d9d2c4" stroke="#8d8778" strokeWidth={0.08} /><text x={q.x + q.width / 2} y={q.y + q.height / 2} textAnchor="middle" dominantBaseline="middle" fontSize={0.62 * k} fill="#3f3b33" className="place-t">Parking</text></g>; })}
          <g className="place-house" tabIndex={0} role="slider" aria-label="Your building. Arrow keys move it; hold Shift to change its size." aria-valuetext={`${site.w} by ${site.d} metres, ${site.x} metres from the left, ${site.y} metres from the street`} aria-valuenow={Math.round(m2)} aria-valuemin={Math.round(MIN * MIN)} aria-valuemax={Math.round(lines.w * lines.d)} onKeyDown={key}>
            <rect {...box} rx={0.12} fill={ok === false ? '#f3d3c7' : '#fbf7ee'} stroke={ok === false ? '#b23a12' : '#1f1b16'} strokeWidth={0.16} filter="url(#pl-lift)" onPointerDown={down('move')} style={{ cursor: 'move' }} />
            {known && ghost && groundRects(ghost).filter((b) => b.kind === 'house').map((b, i) => <rect key={`${b.id}${i}`} {...R(b)} fill="#c9bfae" fillOpacity=".55" pointerEvents="none" />)}
            <text x={box.x + box.width / 2} y={box.y + box.height / 2 - 0.2 * k} textAnchor="middle" fontSize={1.15 * k} className="place-t place-size">{site.w} × {site.d} m</text>
            <text x={box.x + box.width / 2} y={box.y + box.height / 2 + 1.05 * k} textAnchor="middle" fontSize={0.75 * k} className="place-t" fill="#57503f">Your building</text>
          </g>
          {grips.map(([g, x, y]) => { const [cx, cy] = P(x, y); return <g key={g} className="place-grip" style={{ cursor: `${turn ? TURNED[g] : g}-resize` }} onPointerDown={down(g)}><circle cx={cx} cy={cy} r={1.15 * k} fill="transparent" /><circle cx={cx} cy={cy} r={0.38 * k} fill="#fff" stroke="#1f1b16" strokeWidth={0.12} /></g>; })}
          {site.y > 2 && (() => { const [cx, cy] = P(site.x + site.w / 2, site.y / 2); return <text x={cx} y={cy + 0.25 * k} textAnchor="middle" fontSize={0.66 * k} fill="#fff" className="place-t place-sh">{r2(site.y)} m</text>; })()}
        </svg>
      </div>
      <div className="place-side card-inset">
        <div className="place-fields" role="group" aria-label="Size and place in metres">
          {([['w', 'Width', lines.w], ['d', 'Depth', lines.d], ['x', 'From the left', lines.x + lines.w], ['y', 'From the street', lines.y + lines.d]] as const).map(([f, label, max]) => <label key={f} className="field"><span className="small">{label} (m)</span><input className="num" type="number" inputMode="decimal" step={SNAP} min={f === 'w' || f === 'd' ? MIN : lines[f]} max={max} value={site[f]} onChange={(e) => field(f, Number(e.target.value))} /></label>)}
        </div>
        <p className="small" role="status">
          {/* The floor area is the one the options will show: measured on a design that fits here, the same way. Before it is
              known, the ground's room for floor is given, and called that. */}
          <strong>{Math.round(m2)} m² of ground</strong>{brief.storeys > 1 ? ` on ${brief.storeys} floors` : ''}{ghost && ok
            ? `: a design with your rooms fits in about ${Math.round(ghost.metrics.grossFloorM2)} m² of floor, roughly ${money(ghost.metrics.grossFloorM2 * costPerM2)} to build (each option differs a little).`
            : `: room for up to about ${Math.round(floor)} m² of floor.`}{' '}
          {ok === null ? 'Checking that it fits…' : ok ? `A ${what} fits here.` : `A ${what} does not fit in this space. Make it larger (about ${first.w} × ${first.d} m is comfortable), or choose fewer rooms or another floor.`}
        </p>
        {example && <p className="small muted">This is an example plot: fit on your own land is unverified.</p>}
        <div className="build-nav">
          <button type="button" className="btn btn-ghost" onClick={() => onBack(site)}>Back</button>
          <span className="row wrap">
            <button type="button" className="btn" onClick={() => setSite(first)}><Move size={16} aria-hidden="true" /> Suggested size</button>
            <button type="button" className="btn" onClick={onSkip}><Wand2 size={16} aria-hidden="true" /> Let Kọ́léNest place it</button>
            <button type="button" className="btn btn-primary btn-big" disabled={ok === false} onClick={() => onGenerate(site)}><Sparkles size={18} aria-hidden="true" /> Design it for me</button>
          </span>
        </div>
      </div>
    </section>
  );
}
