'use client';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, CircleDot, CloudRain, Eye, Footprints, Layers, Maximize, Palette, Plug, RotateCcw, RotateCw, Ruler, Slice, Sun, Wind, X } from 'lucide-react';
import {
  COMPASS_POINTS, MATERIALS, ROOF_COLOURS, ROOF_FINISHES, SERVICE_LABEL, SERVICE_SYSTEMS, bearingOf, engineeringPlans, servicesLayout, sunOnPlot,
  type BlockFinish, type CompassPoint, type Design, type DesignBrief, type FinishChanges, type FinishPart, type MaterialKey, type PlanningConfig, type ProjectPlans, type ProjectRecord, type RoofColour, type RoofFinish, type ServiceSystem, type ServicesLayout,
} from '@bw/domain';
import { softwareGl } from '@/lib/gpu';
import type { SceneProps, SimProps, View } from './Scene';
import type { Picked } from './scene/house';
import { SYSTEM_COLOUR } from './scene/shared';
import type { WalkApi, WalkInput } from './scene/walk';

export type ViewerMode = 'look' | 'walk' | 'floor' | 'section' | 'systems' | 'sun' | 'wind' | 'rain' | 'materials' | 'measure';
const MODES: { key: ViewerMode; label: string; icon: ReactNode; hint: string }[] = [
  { key: 'look', label: 'Look', icon: <Eye size={17} />, hint: 'Drag to turn, scroll or pinch to zoom.' },
  { key: 'walk', label: 'Walk inside', icon: <Footprints size={17} />, hint: 'Choose a room, or use the arrow keys or W A S D. Drag to look round; doors open as you reach them.' },
  { key: 'floor', label: 'Floor', icon: <Layers size={17} />, hint: 'The furnished floor from above.' },
  { key: 'section', label: 'Cut open', icon: <Slice size={17} />, hint: 'Slide the cut through the building.' },
  { key: 'systems', label: 'HVAC and MEP', icon: <Plug size={17} />, hint: 'Where cooling, water, drains and power run. Tap equipment to see what it is.' },
  { key: 'sun', label: 'Sun', icon: <Sun size={17} />, hint: 'The real path of the sun over this plot.' },
  { key: 'wind', label: 'Wind', icon: <Wind size={17} />, hint: 'Air moving through the rooms, worked out as a fluid on the plan.' },
  { key: 'rain', label: 'Rain', icon: <CloudRain size={17} />, hint: 'Rain running off the roof under gravity.' },
  { key: 'materials', label: 'Materials', icon: <Palette size={17} />, hint: 'Tap a wall, its base or the roof, then choose a material.' },
  { key: 'measure', label: 'Measure', icon: <Ruler size={17} />, hint: 'Tap two points.' },
];
const COMPASS: Record<CompassPoint, string> = { n: 'north', ne: 'north-east', e: 'east', se: 'south-east', s: 'south', sw: 'south-west', w: 'west', nw: 'north-west' };
const DAYS = [{ day: 80, label: 'March' }, { day: 172, label: 'June' }, { day: 266, label: 'September' }, { day: 355, label: 'December' }];
const clock = (h: number) => `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
/** Rooms nobody sits in: left out of what the wind is like. */
const QUIET = /hall|lobby|landing|store|pantry|wardrobe|cloaks|passage|lift/i;
const floorName = (s: number) => (s === 0 ? 'Ground floor' : s === 1 ? 'First floor' : s === 2 ? 'Second floor' : `Floor ${s}`);

export interface ViewerProps {
  design: Design; scene: Pick<SceneProps, 'plot' | 'setbacks' | 'landscape' | 'buildKey' | 'dark' | 'facing' | 'captureRef'>; Scene: React.ComponentType<SceneProps>;
  view: View; setView: (v: View) => void;
  project: ProjectRecord; setProject: (f: (p: ProjectRecord) => ProjectRecord) => void; plans: ProjectPlans | null; planning: PlanningConfig;
  brief: DesignBrief; setRoof: (p: Partial<Pick<DesignBrief, 'roofColour' | 'roofFinish'>>) => void;
  finishes: FinishChanges; setFinishes: (f: FinishChanges) => void;
  /** What the house would cost with these changes, for saying what one does to it. */
  costOf: (f: FinishChanges) => number; money: (minor: number) => string;
  /** The drawn plan is in front. */
  hidden?: boolean; onMode?: (m: ViewerMode) => void;
  /** Changes when a button outside asks for an outside view again. */
  lookKey: string;
}

/** The design page's 3D view with everything that can be done in it. */
export function Viewer(p: ViewerProps) {
  const { design, Scene } = p;
  const [mode, setMode] = useState<ViewerMode>('look');
  const go = (m: ViewerMode) => { setMode(m); p.onMode?.(m); if (m === 'floor' || m === 'wind') { if (typeof p.view !== 'number') p.setView(0); } else p.setView('outside'); };
  useEffect(() => { setMode('look'); }, [p.lookKey]);
  useEffect(() => { if (p.view === 'outside' && (mode === 'floor' || mode === 'wind')) setMode('look'); if (typeof p.view === 'number' && !['floor', 'wind', 'sun'].includes(mode)) setMode('floor'); }, [p.view]); // eslint-disable-line react-hooks/exhaustive-deps
  const front = p.project.systems.site.frontFaces;
  const latitude = p.planning.energy.latitudeDeg ?? 7.5;
  const software = useMemo(() => softwareGl(), []);

  // Walking.
  const input = useRef<WalkInput>({ forward: 0, side: 0, turn: 0, run: false }); const api = useRef<WalkApi | null>(null); const [place, setPlace] = useState<{ roomId: string | null; name: string; storey: number }>({ roomId: null, name: 'Outside', storey: 0 });
  const walk = useMemo(() => ({ input, api, onPlace: setPlace }), []);
  // Sun.
  const [hour, setHour] = useState(10); const [day, setDay] = useState(80); const [map, setMap] = useState(false); const [sunRooms, setSunRooms] = useState<{ name: string; hours: number; afternoon: number }[]>([]);
  const sunAt = useMemo(() => sunOnPlot(latitude, day, hour, front), [latitude, day, hour, front]);
  // Wind.
  const [from, setFrom] = useState(225); const [open, setOpen] = useState(true); const [airRooms, setAirRooms] = useState<{ name: string; verdict: string; speed: number }[]>([]);
  useEffect(() => { setAirRooms([]); }, [from, open, p.view, design]);
  // Rain, section, measuring.
  const [runoff, setRunoff] = useState<{ totalLps: number; edges: { lps: number }[] } | null>(null);
  const [axis, setAxis] = useState<'x' | 'y'>('y'); const [at, setAt] = useState(0.45); const [measured, setMeasured] = useState<{ m: number; level: number; rise: number } | null>(null);
  const ext = useMemo(() => { const b = design.blocks; return axis === 'x' ? [Math.min(...b.map((k) => k.x)), Math.max(...b.map((k) => k.x + k.w))] : [Math.min(...b.map((k) => k.y)), Math.max(...b.map((k) => k.y + k.d))]; }, [design, axis]) as [number, number];
  const cut = useMemo(() => (mode === 'section' ? { axis, at: Math.round((ext[0] + (ext[1] - ext[0]) * at) * 20) / 20 } : null), [mode, axis, at, ext]);
  // Systems.
  const [on, setOn] = useState<ReadonlySet<ServiceSystem>>(new Set(['cooling', 'cold', 'hot', 'waste'])); const [item, setItem] = useState<string | null>(null); const [flow, setFlow] = useState(true);
  const layout: ServicesLayout | null = useMemo(() => {
    if (mode !== 'systems' || !p.plans) return null; const s = p.plans.energy.result.solar;
    return servicesLayout(design, engineeringPlans(design, p.project, p.plans, p.planning), { ...(s ? { solarPanels: s.panels, inverterKw: s.inverterKw, batteryKwh: s.batteryNominalKwh } : {}), generatorKva: p.plans.energy.result.generatorKva || undefined, borehole: p.project.systems.borehole }, p.scene.landscape);
  }, [mode, design, p.plans, p.project, p.planning, p.scene.landscape]);
  const systems = useMemo(() => (layout ? { layout, show: on, flow: flow && !software, picked: item, onPick: setItem } : null), [layout, on, flow, item, software]);
  const chosen = layout?.items.find((i) => i.id === item) ?? null;
  // Materials.
  const [picked, setPicked] = useState<Picked | null>(null);
  const onPick = useCallback((t: Picked) => setPicked(t), []);
  const finishOf = (b: string): BlockFinish | undefined => design.finishes.find((f) => f.block === b) ?? design.finishes[0];
  const base = useMemo(() => (mode === 'materials' ? p.costOf(p.finishes) : 0), [mode, p.finishes, design]); // eslint-disable-line react-hooks/exhaustive-deps

  const sim: SimProps | null = useMemo(() => (mode === 'sun' && map && typeof p.view === 'number' ? { kind: 'sun', day, latitude, front, onRooms: setSunRooms } : mode === 'wind' ? { kind: 'wind', from, front, windowsOpen: open, onRooms: setAirRooms } : mode === 'rain' ? { kind: 'rain', onRunoff: setRunoff } : null), [mode, map, p.view, day, latitude, front, from, open]);
  const floorOn = typeof p.view === 'number';
  const frame = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState(false);
  useEffect(() => { setFolded(false); }, [mode]);
  const hold = (k: 'forward' | 'turn', v: number) => ({ onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => { e.currentTarget.setPointerCapture(e.pointerId); input.current[k] = v; window.dispatchEvent(new Event('bw-walk')); }, onPointerUp: () => { input.current[k] = 0; }, onPointerCancel: () => { input.current[k] = 0; }, onClick: (e: React.MouseEvent) => { if (e.detail === 0) { input.current[k] = v; window.dispatchEvent(new Event('bw-walk')); setTimeout(() => { input.current[k] = 0; }, 450); } } });
  const rooms = design.rooms.filter((r) => r.kind !== 'stair' && r.kind !== 'lift');
  const facingPick = (
    <label className="vw-field">The street side faces
      <select value={front ?? ''} onChange={(e) => p.setProject((x) => ({ ...x, systems: { ...x.systems, site: { ...x.systems.site, frontFaces: (COMPASS_POINTS.find((c) => c === e.target.value) ?? null) } } }))}>
        <option value="">not known (south assumed)</option>{COMPASS_POINTS.map((c) => <option key={c} value={c}>{COMPASS[c]}</option>)}
      </select>
    </label>
  );
  const floors = design.storeys > 1 && <div className="segs vw-segs" role="group" aria-label="Floor">{Array.from({ length: design.storeys }, (_, s) => <button key={s} type="button" className={`seg${p.view === s ? ' on' : ''}`} aria-pressed={p.view === s} onClick={() => p.setView(s)}>{floorName(s)}</button>)}</div>;

  return (
    <div className="vw" ref={frame}>
      <Scene {...p.scene} design={design} mode="photo" view={mode === 'walk' || mode === 'section' || mode === 'systems' || mode === 'rain' || mode === 'materials' ? 'outside' : p.view} dark={mode === 'look' || mode === 'walk' || mode === 'materials' ? p.scene.dark : false} furnished={floorOn} showRoomLabels={mode !== 'wind' && !(mode === 'sun' && map)}
        quality={software ? 'live' : 'still'} renderOnDemand={floorOn || software} {...(mode === 'sun' && !map ? { sun: sunAt } : {})} walk={mode === 'walk' && !p.hidden ? walk : null} sim={p.hidden ? null : sim} cut={cut} measure={mode === 'measure' ? setMeasured : null} onPick={mode === 'materials' ? onPick : null} systems={p.hidden ? null : systems} />
      {!p.hidden && <>
        <button type="button" className="vw-full" aria-label="Full screen" title="Full screen" onClick={() => { const el = frame.current?.closest('.scene-frame') as HTMLElement | null; if (document.fullscreenElement) void document.exitFullscreen(); else void el?.requestFullscreen?.().catch(() => undefined); }}><Maximize size={16} aria-hidden="true" /></button>
        {mode !== 'look' && (
          <section className={`vw-panel${folded ? ' folded' : ''}`} aria-label={MODES.find((m) => m.key === mode)!.label}>
            <header><h2>{MODES.find((m) => m.key === mode)!.label}</h2><button type="button" className="vw-x" style={{ marginLeft: 'auto' }} aria-expanded={!folded} aria-label={folded ? 'Show the controls' : 'Hide the controls'} onClick={() => setFolded(!folded)}>{folded ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronUp size={15} aria-hidden="true" />}</button><button type="button" className="vw-x" aria-label="Close and look from outside" onClick={() => go('look')}><X size={15} aria-hidden="true" /></button></header>
            {mode === 'walk' && <>
              <p role="status" className="vw-here"><strong>{place.name}</strong>{design.storeys > 1 && place.roomId ? `, ${floorName(place.storey).toLowerCase()}` : ''}</p>
              <label className="vw-field">Walk to
                <select value="" onChange={(e) => { if (e.target.value === 'out') api.current?.outside(); else if (e.target.value) api.current?.goTo(e.target.value); (document.activeElement as HTMLElement | null)?.blur(); }}>
                  <option value="">Choose a room</option><option value="out">Outside, at the front door</option>
                  {Array.from({ length: design.storeys }, (_, s) => <optgroup key={s} label={floorName(s)}>{rooms.filter((r) => r.storey === s).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</optgroup>)}
                </select>
              </label>
              <button type="button" className="btn btn-small" onClick={() => api.current?.throwBall()}><CircleDot size={14} aria-hidden="true" /> Roll a ball</button>
            </>}
            {mode === 'floor' && (floors || <p className="vw-note">{floorName(0)}</p>)}
            {mode === 'section' && <>
              <div className="segs vw-segs" role="group" aria-label="Direction of the cut"><button type="button" className={`seg${axis === 'y' ? ' on' : ''}`} aria-pressed={axis === 'y'} onClick={() => setAxis('y')}>Side to side</button><button type="button" className={`seg${axis === 'x' ? ' on' : ''}`} aria-pressed={axis === 'x'} onClick={() => setAxis('x')}>Front to back</button></div>
              <label className="vw-field">Where <input type="range" min={0.02} max={0.98} step={0.01} value={at} onChange={(e) => setAt(Number(e.target.value))} /></label>
            </>}
            {mode === 'systems' && (layout ? <>
              <div className="vw-keys" role="group" aria-label="Systems shown">{SERVICE_SYSTEMS.map((s) => <button key={s} type="button" aria-pressed={on.has(s)} className={`vw-key${on.has(s) ? ' on' : ''}`} onClick={() => { const n = new Set(on); if (n.has(s)) n.delete(s); else n.add(s); setOn(n); setItem(null); }}><i style={{ background: SYSTEM_COLOUR[s] }} aria-hidden="true" />{SERVICE_LABEL[s]}</button>)}</div>
              <div className="row wrap"><button type="button" className="btn btn-small" onClick={() => setOn(new Set(on.size === SERVICE_SYSTEMS.length ? [] : SERVICE_SYSTEMS))}>{on.size === SERVICE_SYSTEMS.length ? 'None' : 'All'}</button><label className="check"><input type="checkbox" checked={flow} onChange={(e) => setFlow(e.target.checked)} /> Show flow</label></div>
              {chosen && <p className="vw-pick" role="status"><strong>{chosen.label}</strong>{chosen.detail && <span>{chosen.detail}</span>}</p>}
              <details><summary>What is there</summary><ul className="vw-list">{[...new Map(layout.items.filter((i) => on.has(i.system) && !['stand', 'socket', 'light', 'panel', 'chamber'].includes(i.kind)).map((i) => [i.label, i])).values()].slice(0, 40).map((i) => <li key={i.id}><button type="button" onClick={() => setItem(i.id)}>{i.label}</button></li>)}</ul></details>
              {layout.notes.map((n) => <p key={n} className="vw-note">{n}</p>)}
              <p className="vw-note">A concept for your engineers: sizes come from the Engineering tab.</p>
            </> : <p className="vw-note">Working it out…</p>)}
            {mode === 'sun' && <>
              <div className="segs vw-segs" role="group" aria-label="What to show"><button type="button" className={`seg${!map ? ' on' : ''}`} aria-pressed={!map} onClick={() => { setMap(false); p.setView('outside'); }}>Time of day</button><button type="button" className={`seg${map ? ' on' : ''}`} aria-pressed={map} onClick={() => { setMap(true); p.setView(0); }}>Sun on the floors</button></div>
              <label className="vw-field">Time of year<select value={day} onChange={(e) => setDay(Number(e.target.value))}>{DAYS.map((d) => <option key={d.day} value={d.day}>{d.label}</option>)}</select></label>
              {!map && <label className="vw-field">Time {clock(hour)}<input type="range" min={5.5} max={19} step={0.25} value={hour} aria-valuetext={clock(hour)} onChange={(e) => setHour(Number(e.target.value))} /></label>}
              {!map && <p className="vw-note">{sunAt.elev > 0 ? `The sun is ${Math.round(sunAt.elev)}° up.` : 'The sun is down.'}</p>}
              {map && <>{floors}<ul className="vw-list">{[...sunRooms].filter((r) => r.hours > 0).sort((a, b) => b.hours - a.hours).slice(0, 8).map((r) => <li key={r.name}>{r.name}: up to {r.hours} h{r.afternoon > 0.6 ? ', hot afternoon sun' : r.afternoon < 0.4 ? ', morning sun' : ''}</li>)}</ul><p className="vw-scale"><span style={{ background: '#465a82' }} /> none <span style={{ background: '#fadc82' }} /> under 1 h <span style={{ background: '#fcb446' }} /> 1 to 2.5 h <span style={{ background: '#f68228' }} /> to 4 h <span style={{ background: '#dc3c1e' }} /> more</p></>}
              {facingPick}
            </>}
            {mode === 'wind' && <>
              {floors}
              <label className="vw-field">Wind from<select value={from} onChange={(e) => setFrom(Number(e.target.value))}>{COMPASS_POINTS.map((c) => <option key={c} value={bearingOf(c)}>the {COMPASS[c]}{c === 'sw' ? ' (rains)' : c === 'ne' ? ' (harmattan)' : ''}</option>)}</select></label>
              <label className="check"><input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} /> Windows open</label>
              {airRooms.length > 0 ? <ul className="vw-list">{(['airy', 'gentle', 'still'] as const).map((v) => { const l = [...new Set(airRooms.filter((r) => r.verdict === v && !QUIET.test(r.name)).map((r) => r.name))]; return l.length ? <li key={v}><strong>{v === 'airy' ? 'Airy' : v === 'gentle' ? 'A gentle breeze' : 'Still air'}:</strong> {l.join(', ')}</li> : null; })}</ul> : <p className="vw-note" role="status">The air is settling…</p>}
              {facingPick}
            </>}
            {mode === 'rain' && <p className="vw-note">{runoff ? `In a heavy storm (150 mm an hour) the roof sheds ${runoff.totalLps.toFixed(1)} litres a second, most at ${Math.min(4, runoff.edges.length)} places along its eaves (up to ${runoff.edges[0]?.lps.toFixed(1) ?? 0} l/s at one). Gutters and downpipes go there.` : 'Working it out…'}</p>}
            {mode === 'materials' && (picked ? (picked.part === 'roof' ? <>
              <p className="vw-here"><strong>The roof</strong></p>
              <label className="vw-field">Covering<select value={p.brief.roofFinish} onChange={(e) => p.setRoof({ roofFinish: e.target.value as RoofFinish })}>{(Object.keys(ROOF_FINISHES) as RoofFinish[]).map((k) => <option key={k} value={k}>{ROOF_FINISHES[k].label}</option>)}</select></label>
              <div className="vw-swatches" role="group" aria-label="Roof colour">{(Object.keys(ROOF_COLOURS) as Exclude<RoofColour, 'auto'>[]).map((k) => <button key={k} type="button" aria-pressed={p.brief.roofColour === k} className={p.brief.roofColour === k ? 'on' : ''} title={ROOF_COLOURS[k].label} aria-label={ROOF_COLOURS[k].label} style={{ background: ROOF_COLOURS[k].hex }} onClick={() => p.setRoof({ roofColour: k })} />)}</div>
            </> : <>
              <p className="vw-here"><strong>{picked.part === 'walls' ? 'Walls' : picked.part === 'base' ? 'Base' : 'Accents'}</strong> of {design.blocks.find((b) => b.id === picked.block)?.name.toLowerCase() ?? 'the house'}</p>
              <div className="segs vw-segs" role="group" aria-label="Part">{(['walls', 'base', 'accent'] as FinishPart[]).map((k) => <button key={k} type="button" className={`seg${picked.part === k ? ' on' : ''}`} aria-pressed={picked.part === k} onClick={() => setPicked({ ...picked, part: k })}>{k === 'walls' ? 'Walls' : k === 'base' ? 'Base' : 'Accents'}</button>)}</div>
              <ul className="vw-mats">{(Object.keys(MATERIALS) as MaterialKey[]).map((k) => {
                const part = picked.part as FinishPart; const isOn = finishOf(picked.block)?.[part] === k; const next: FinishChanges = { ...p.finishes, [picked.block]: { ...p.finishes[picked.block], [part]: k } };
                const diff = part === 'walls' && !isOn ? p.costOf(next) - base : 0;
                return <li key={k}><button type="button" aria-pressed={isOn} className={isOn ? 'on' : ''} onClick={() => p.setFinishes(next)}><i style={{ background: MATERIALS[k].hex }} aria-hidden="true" /><span>{MATERIALS[k].label}</span>{diff !== 0 && <em>{diff > 0 ? '+' : '−'}{p.money(Math.abs(diff))}</em>}</button></li>;
              })}</ul>
              <div className="row wrap"><button type="button" className="btn btn-small" onClick={() => { const f = finishOf(picked.block); if (f) p.setFinishes(Object.fromEntries(design.blocks.map((b) => [b.id, { walls: f.walls, ...(f.base ? { base: f.base } : {}), ...(f.accent ? { accent: f.accent } : {}) }]))); }}>Use on the whole house</button>{Object.keys(p.finishes).length > 0 && <button type="button" className="btn btn-small btn-ghost" onClick={() => p.setFinishes({})}>As designed</button>}</div>
              <p className="vw-note">Costs are illustrative, for walls supplied and fixed.</p>
            </>) : <>
              <p className="vw-note">Tap a part of the house, or choose one:</p>
              <div className="row wrap">{design.blocks.slice(0, 4).map((b) => <button key={b.id} type="button" className="btn btn-small" onClick={() => setPicked({ part: 'walls', block: b.id })}>{b.name}</button>)}<button type="button" className="btn btn-small" onClick={() => setPicked({ part: 'roof', block: design.blocks[0]!.id })}>Roof</button></div>
            </>)}
            {mode === 'measure' && <p className="vw-note" role="status">{measured ? <><strong>{measured.m.toFixed(2)} m</strong> apart ({measured.level.toFixed(2)} m along, {measured.rise.toFixed(2)} m up)</> : 'Tap one point, then another.'}</p>}
          </section>
        )}
        {mode === 'walk' && (
          <div className="vw-pad" role="group" aria-label="Walk">
            <button type="button" aria-label="Turn left" {...hold('turn', -1)}><RotateCcw size={18} aria-hidden="true" /></button>
            <button type="button" aria-label="Walk forward" {...hold('forward', 1)}><ArrowUp size={18} aria-hidden="true" /></button>
            <button type="button" aria-label="Turn right" {...hold('turn', 1)}><RotateCw size={18} aria-hidden="true" /></button>
            <button type="button" aria-label="Walk back" {...hold('forward', -1)}><ArrowDown size={18} aria-hidden="true" /></button>
          </div>
        )}
        <div className="vw-bar" role="toolbar" aria-label="What to do in 3D">{MODES.map((m) => <button key={m.key} type="button" aria-pressed={mode === m.key} className={mode === m.key ? 'on' : ''} onClick={() => go(m.key)} title={m.hint}><span aria-hidden="true">{m.icon}</span><span>{m.label}</span></button>)}</div>
      </>}
    </div>
  );
}
