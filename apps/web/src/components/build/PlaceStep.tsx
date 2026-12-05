'use client';
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Eraser, Maximize2, Minimize2, Sparkles, Undo2, Wand2 } from 'lucide-react';
import { engine } from '@/lib/engine';
import { BUILDING_TYPES, GARDEN_SIDES, buildingLines, groundRects, isHouse, type Design, type DesignBrief, type DesignConfig, type GardenSide, type Plot, type Rect } from '@bw/domain';
import { StepHead, type StepRef } from './ui';

type Pt = [number, number];
const r2 = (v: number) => Math.round(v * 100) / 100;
const SNAP = 0.5;
const snap = (v: number) => Math.round(v / SNAP) * SNAP;
/** A length for the scale bar that reads as a round number, about a fifth of what is on screen. */
function scaleBar(viewM: number): number { const target = viewM / 5; return [1, 2, 5, 10, 20, 25, 50, 100, 200].reduce((b, x) => (Math.abs(x - target) < Math.abs(b - target) ? x : b), 1); }
const area = (p: Pt[]) => Math.abs(p.reduce((s, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]!; return s + x * y2 - x2 * y; }, 0)) / 2;

export interface PlaceChoice { region?: Pt[]; areaM2?: [number, number] }

/**
 * The last step before designing (brief 4): where the building may go, and how big. The region is any shape the person
 * marks on the land (or the whole buildable area); it is a boundary, never the building's outline: each design keeps
 * its own footprint inside it. The size is a range of floor area; a single number means about ±10% of it. Large plots
 * (two plots, ten acres) zoom out to the whole land or in to the buildable ground, with a scale bar that stays true.
 */
export function PlaceStep({ stepRef, plot, brief, cfg, costPerM2, money, example, gardenSide = null, onGardenSide, onBack, onGenerate, onSkip }: {
  stepRef: StepRef; plot: Plot; brief: DesignBrief; cfg: DesignConfig; costPerM2: number; money: (minor: number) => string; example: boolean;
  /** Where they would like the garden: ranks the options, never drops one. */ gardenSide?: GardenSide | null; onGardenSide?: (g: GardenSide | null) => void;
  onBack: (c: PlaceChoice) => void; onGenerate: (c: PlaceChoice) => void; onSkip: () => void;
}) {
  const lines = useMemo(() => buildingLines(plot, cfg), [plot, cfg]);
  const [mode, setMode] = useState<'anywhere' | 'draw'>(brief.region ? 'draw' : 'anywhere');
  const [points, setPoints] = useState<Pt[]>(brief.region ?? []);
  const [lo, setLo] = useState(brief.areaM2 ? String(brief.areaM2[0]) : ''); const [hi, setHi] = useState(brief.areaM2 ? String(brief.areaM2[1]) : '');
  const [zoom, setZoom] = useState<'land' | 'close'>('land');
  const svg = useRef<SVGSVGElement>(null);
  const W = plot.widthM, D = plot.depthM;
  const region = mode === 'draw' && points.length >= 3 ? points : undefined;
  const range = ((): [number, number] | undefined => {
    const a = Number(lo), b = Number(hi);
    if (a > 0 && b > 0) return [Math.min(a, b), Math.max(a, b)];
    const one = a > 0 ? a : b > 0 ? b : 0;
    return one ? [Math.round(one * 0.9), Math.round(one * 1.1)] : undefined;
  })();
  const choice: PlaceChoice = { ...(region ? { region } : {}), ...(range ? { areaM2: range } : {}) };

  // What is on screen: the whole land, or close in on the ground the building may use.
  const focus = useMemo(() => {
    if (zoom === 'land') return { x: 0, y: 0, w: W, d: D };
    const xs = region ? region.map((p) => p[0]) : [lines.x, lines.x + lines.w]; const ys = region ? region.map((p) => p[1]) : [lines.y, lines.y + lines.d];
    const pad = 4; const x0 = Math.max(0, Math.min(...xs) - pad), y0 = Math.max(0, Math.min(...ys) - pad);
    return { x: x0, y: y0, w: Math.min(W, Math.max(...xs) + pad) - x0, d: Math.min(D, Math.max(...ys) + pad) - y0 };
  }, [zoom, region, lines, W, D]);
  const pad = Math.max(1.2, Math.max(focus.w, focus.d) * 0.04); const road = Math.max(3, Math.min(8, focus.d * 0.1));
  const nearStreet = focus.y < 0.5;
  const VB = [focus.x - pad, -(focus.y + focus.d) - pad, focus.w + 2 * pad, focus.d + 2 * pad + (nearStreet ? road : 0)] as const;
  const k = Math.max(focus.w, focus.d) / 40;
  const R = (r: Rect) => ({ x: r.x, y: -(r.y + r.d), width: r.w, height: r.d });
  const at = (e: ReactPointerEvent): Pt => { const m = svg.current!.getScreenCTM(); if (!m) return [0, 0]; const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()); return [q.x, -q.y]; };
  const clampPt = ([x, y]: Pt): Pt => [r2(Math.min(lines.x + lines.w, Math.max(lines.x, snap(x)))), r2(Math.min(lines.y + lines.d, Math.max(lines.y, snap(y))))];
  const click = (e: ReactPointerEvent<SVGSVGElement>) => { if (mode !== 'draw') return; const p = clampPt(at(e)); setPoints((ps) => (ps.length >= 40 ? ps : [...ps, p])); };

  // Does it fit? Tried for real (a moment after the last change), drawn on the land where it would stand.
  const fitKey = JSON.stringify(choice);
  const [fit, setFit] = useState<{ key: string; design: Design | null } | null>(null);
  useEffect(() => {
    if (mode === 'draw' && points.length > 0 && points.length < 3) return;
    let live = true; const t = setTimeout(() => {
      const { site: _site, region: _region, areaM2: _area, ...rest } = brief;
      void engine('fit', { plot, brief: { ...rest, ...choice } as DesignBrief, cfg }).then((d) => { if (live) setFit({ key: fitKey, design: d }); });
    }, 400);
    return () => { live = false; clearTimeout(t); };
  }, [fitKey, plot, brief.type, brief.storeys, brief.bedrooms, cfg]); // eslint-disable-line react-hooks/exhaustive-deps
  const known = fit?.key === fitKey; const ghost = known ? fit!.design : null; const ok = known ? !!ghost : null;
  const what = isHouse(brief.type) ? `${brief.bedrooms}-bedroom ${BUILDING_TYPES[brief.type].label.toLowerCase()}` : BUILDING_TYPES[brief.type].label.toLowerCase();
  const ground = region ? area(region) : lines.w * lines.d;
  const bar = scaleBar(focus.w);
  const suggested = ghost ? Math.round(ghost.metrics.grossFloorM2 / 5) * 5 : null;
  const grid = Math.max(1, bar / 5);

  return (
    <section className="place" aria-labelledby="step-h">
      <StepHead stepRef={stepRef} kicker="Last step before we design" title="Where may it go, and how big?">
        Mark the part of your land the building may stand on, any shape, or leave it to the whole buildable area. Give the floor area you want as a range. Each design keeps its own shape inside what you mark; parking, garden, paths and fence go on the rest.
      </StepHead>
      <div className="row wrap" role="group" aria-label="Where on the land">
        <label className={`seg${mode === 'anywhere' ? ' on' : ''}`}><input type="radio" name="place-mode" checked={mode === 'anywhere'} onChange={() => setMode('anywhere')} />Anywhere it can be built</label>
        <label className={`seg${mode === 'draw' ? ' on' : ''}`}><input type="radio" name="place-mode" checked={mode === 'draw'} onChange={() => setMode('draw')} />Mark an area on the land</label>
        <button type="button" className="btn btn-small btn-ghost" onClick={() => setZoom((z) => (z === 'land' ? 'close' : 'land'))}>{zoom === 'land' ? <><Minimize2 size={14} aria-hidden="true" /> Close up</> : <><Maximize2 size={14} aria-hidden="true" /> Whole land</>}</button>
      </div>
      {mode === 'draw' && (
        <p className="small muted">
          Tap the land to put down the corners of the area, in order round it (three or more).{' '}
          <button type="button" className="btn btn-small" disabled={!points.length} onClick={() => setPoints((p) => p.slice(0, -1))}><Undo2 size={14} aria-hidden="true" /> Undo corner</button>{' '}
          <button type="button" className="btn btn-small" disabled={!points.length} onClick={() => setPoints([])}><Eraser size={14} aria-hidden="true" /> Clear</button>
        </p>
      )}
      <div className="place-board" style={{ aspectRatio: `${VB[2]} / ${VB[3]}` }}>
        <svg ref={svg} viewBox={VB.join(' ')} onPointerDown={click} role="img" aria-label={`Your land, ${W} by ${D} metres, seen from above with the street at the bottom${region ? `; the area marked covers about ${Math.round(ground)} square metres` : ''}`} style={{ cursor: mode === 'draw' ? 'crosshair' : 'default', touchAction: mode === 'draw' ? 'none' : 'auto' }}>
          <defs>
            <pattern id="pl-grid" width={grid} height={grid} patternUnits="userSpaceOnUse"><path d={`M${grid} 0H0V${grid}`} fill="none" stroke="#fff" strokeOpacity=".16" strokeWidth={0.12 * k} /></pattern>
          </defs>
          {nearStreet && <><rect x={VB[0]} y={0.3} width={VB[2]} height={road + pad} fill="#5b5c60" /><text x={focus.x + focus.w / 2} y={0.3 + road * 0.5} textAnchor="middle" fontSize={0.95 * k} fill="#fff" className="place-t">Street</text></>}
          <rect {...R({ x: 0, y: 0, w: W, d: D })} fill="#8fb36a" /><rect {...R({ x: 0, y: 0, w: W, d: D })} fill="url(#pl-grid)" /><rect {...R({ x: 0, y: 0, w: W, d: D })} fill="none" stroke="#4d6b34" strokeWidth={0.18 * k} />
          <rect {...R(lines)} fill="#fff" fillOpacity=".1" stroke="#fff" strokeWidth={0.1 * k} strokeDasharray={`${0.6 * k} ${0.4 * k}`} />
          {mode === 'draw' && points.length > 0 && (
            <g>
              <path d={`M${points.map(([x, y]) => `${x} ${-y}`).join('L')}${points.length >= 3 ? 'Z' : ''}`} fill={points.length >= 3 ? '#fbf7ee' : 'none'} fillOpacity=".55" stroke="#1f1b16" strokeWidth={0.16 * k} strokeDasharray={points.length >= 3 ? undefined : `${0.5 * k} ${0.3 * k}`} />
              {points.map(([x, y], i) => <circle key={i} cx={x} cy={-y} r={0.35 * k} fill="#fff" stroke="#1f1b16" strokeWidth={0.1 * k} />)}
            </g>
          )}
          {ghost?.parking.map((p, i) => <rect key={`p${i}`} {...R(p)} fill="#d9d2c4" stroke="#8d8778" strokeWidth={0.06 * k} />)}
          {ghost && groundRects(ghost).filter((b) => b.kind === 'house').map((b, i) => <rect key={`${b.id}${i}`} {...R(b)} fill="#c9bfae" fillOpacity=".85" stroke="#57503f" strokeWidth={0.06 * k} pointerEvents="none" />)}
          {/* The scale bar: true at any zoom. */}
          <g transform={`translate(${focus.x + 0.6 * k} ${-focus.y - 0.6 * k})`} pointerEvents="none">
            <rect x={0} y={-0.25 * k} width={bar} height={0.25 * k} fill="#1f1b16" /><rect x={0} y={-0.25 * k} width={bar / 2} height={0.25 * k} fill="#fff" />
            <text x={bar + 0.4 * k} y={0} fontSize={0.75 * k} fill="#fff" className="place-t">{bar} m</text>
          </g>
        </svg>
      </div>
      <div className="place-side card-inset">
        <div className="place-fields" role="group" aria-label="Floor area wanted, square metres">
          <label className="field"><span className="small">Floor area from (m²)</span><input className="num" type="number" inputMode="numeric" min={20} step={5} value={lo} placeholder={suggested ? String(Math.round(suggested * 0.9)) : ''} onChange={(e) => setLo(e.target.value)} /></label>
          <label className="field"><span className="small">Garden (a wish, not a rule)</span><select value={gardenSide ?? ''} onChange={(e) => onGardenSide?.((e.target.value || null) as GardenSide | null)}><option value="">No preference</option>{GARDEN_SIDES.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}</select></label>
          <label className="field"><span className="small">to (m²)</span><input className="num" type="number" inputMode="numeric" min={20} step={5} value={hi} placeholder={suggested ? String(Math.round(suggested * 1.1)) : ''} onChange={(e) => setHi(e.target.value)} /></label>
        </div>
        <p className="small" role="status">
          <strong>{Math.round(ground)} m² of ground {region ? 'marked' : 'that can be built on'}</strong>
          {ghost ? `: a ${what} fits here in about ${Math.round(ghost.metrics.grossFloorM2)} m² of floor over ${brief.storeys} storey${brief.storeys > 1 ? 's' : ''}, roughly ${money(ghost.metrics.grossFloorM2 * costPerM2)} to build (each option differs).` : '.'}{' '}
          {mode === 'draw' && points.length > 0 && points.length < 3 ? 'Put down at least three corners.' : ok === null ? 'Checking that it fits…' : ok ? '' : `A ${what} does not fit ${region ? 'in the area marked' : 'here'} as it stands; Kọ́léNest will say what it changes to fit.`}
          {!range && suggested ? ` Leave the floor area empty and the designs size themselves to your rooms (about ${suggested} m²).` : ''}
        </p>
        {example && <p className="small muted">This is an example plot: fit on your own land is unverified.</p>}
        <div className="build-nav">
          <button type="button" className="btn btn-ghost" onClick={() => onBack(choice)}>Back</button>
          <span className="row wrap">
            <button type="button" className="btn" onClick={onSkip}><Wand2 size={16} aria-hidden="true" /> Let Kọ́léNest place it</button>
            <button type="button" className="btn btn-primary btn-big" disabled={mode === 'draw' && points.length > 0 && points.length < 3} onClick={() => onGenerate(choice)}><Sparkles size={18} aria-hidden="true" /> Design it for me</button>
          </span>
        </div>
      </div>
    </section>
  );
}
