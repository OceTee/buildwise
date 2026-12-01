'use client';
import { isValidElement, memo, type ReactNode } from 'react';
import { bends, courtsOfDesign, splitSteps, groundBox, trueArea, WET, furnishFloor, loggiaColumns, type Design, type Furnishing, type Rect, type Room } from '@bw/domain';
import { Dim, StairLines, chain, elPosts, elSides, elementsOnPlan, planFrame } from './DrawingSet';
import { elementLabel, entranceDoor, floorName, outdoorSet, roomLabel } from './plan-board';
import { bentPlan } from './bend';
import { FurnitureSymbol, type PlanFrame } from './plan-symbols';

/**
 * Floor plans drawn in ink on paper, the way an architect's sheet looks: walls in solid black, doors with their swing,
 * windows with their panes and sills, furniture and fittings in fine line, tiled wet rooms, treads and an arrow on the
 * stair, every room named with its size and area, grid lines with bubbles, dimension strings outside, the entrance and
 * floor level marked, a scale bar and a title block. This is what people choose from; the 3D model is built after.
 *
 * `PaperSheet` is the full sheet (all floors of the house); `PaperPlan` is one floor for a card, the same drawing
 * without the grid, dimensions and title block. Same geometry as the 3D view, the checks and the bill of materials.
 */

const PAPER = '#fcfbf7';
const INK = '#16181b';
const FINE = '#5b5f66';
const HAIR = '#a3a7ad';
const FONT = '"Arial Narrow", "Helvetica Neue", Arial, Helvetica, sans-serif';
/** Pen weights, mm on the sheet. */
const PEN = { cut: 0.5, edge: 0.3, mid: 0.2, fine: 0.13, hair: 0.09 };
const SCALES = [50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500];
const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;

const houseBlocks = (d: Design) => d.blocks.filter((b) => b.kind === 'house');
/** Everything drawn on any floor of the house, so the floors share one frame. */
function extent(d: Design, pad: number, storeys = d.storeys) {
  if (bends(d.shape)) { const b = groundBox(d.shape, [...houseBlocks(d), ...Array.from({ length: storeys }, (_, s) => elementsOnPlan(d, s)).flat().filter((e) => e.kind !== 'screen' && e.kind !== 'feature-wall')]); return { minX: b.x - pad - 0.4, maxX: b.x + b.w + pad + 0.4, minY: b.y - pad - 1.2, maxY: b.y + b.d + pad + 0.4 }; }
  const house = houseBlocks(d);
  const els = Array.from({ length: storeys }, (_, s) => elementsOnPlan(d, s)).flat()
    .filter((e) => house.some((b) => e.x <= b.x + b.w + 0.3 && e.x + e.w >= b.x - 0.3 && e.y <= b.y + b.d + 0.3 && e.y + e.d >= b.y - 0.3));
  const rs: Rect[] = [...house, ...els];
  return { minX: Math.min(...rs.map((r) => r.x)) - pad, maxX: Math.max(...rs.map((r) => r.x + r.w)) + pad, minY: Math.min(...rs.map((r) => r.y)) - pad, maxY: Math.max(...rs.map((r) => r.y + r.d)) + pad };
}

// ---------------------------------------------------------------- one floor in ink

/** `fine`: how much detail the drawing carries (a card is smaller, so its text and hatching are lighter). */
function inkPlan(d: Design, storey: number, f: PlanFrame, kp: string, fine: 'card' | 'sheet'): ReactNode {
  const blocks = houseBlocks(d);
  const ids = new Set(blocks.map((b) => b.id));
  const rooms = d.rooms.filter((r) => r.storey === storey && ids.has(r.block));
  const inBlocks = (x: number, y: number) => blocks.some((b) => b.storeys > storey && x >= b.x - 0.3 && x <= b.x + b.w + 0.3 && y >= b.y - 0.3 && y <= b.y + b.d + 0.3);
  const walls = d.walls.filter((w) => w.storey === storey && (w.dir === 'h' ? inBlocks((w.from + w.to) / 2, w.at) : inBlocks(w.at, (w.from + w.to) / 2)));
  const ops = d.openings.filter((o) => o.storey === storey && rooms.some((r) => r.id === o.roomId));
  const items = furnishFloor(d, storey).filter((i) => rooms.some((r) => r.id === i.roomId));
  const R = (r: Rect) => ({ x: f.X(r.x), y: f.Y(r.y + r.d), width: r.w * f.k, height: r.d * f.k });
  const k = f.k;
  const ground: ReactNode[] = []; const loose: ReactNode[] = []; const cut: ReactNode[] = []; const open: ReactNode[] = []; const words: ReactNode[] = [];

  ground.push(
    <defs key="defs">
      <pattern id={`${kp}-tile`} width={0.3 * k} height={0.3 * k} patternUnits="userSpaceOnUse"><path d={`M0 0 H${0.3 * k} M0 0 V${0.3 * k}`} stroke={HAIR} strokeWidth={PEN.hair * 0.8} fill="none" /></pattern>
      <pattern id={`${kp}-pave`} width={0.6 * k} height={0.6 * k} patternUnits="userSpaceOnUse"><path d={`M0 0 H${0.6 * k} M0 0 V${0.6 * k}`} stroke={HAIR} strokeWidth={PEN.hair} fill="none" /></pattern>
    </defs>,
  );

  // Outdoor rooms: paving joints, columns solid, rails, pergola slats; roofs overhead dashed.
  const planEls = elementsOnPlan(d, storey).filter((e) => blocks.some((b) => e.x <= b.x + b.w + 0.3 && e.x + e.w >= b.x - 0.3 && e.y <= b.y + b.d + 0.3 && e.y + e.d >= b.y - 0.3));
  const outdoors: Furnishing[] = [];
  for (const e of planEls) {
    const own = Math.max(0, e.storey) === storey; const a = elSides(d, e);
    if ((e.kind === 'porch' || e.kind === 'veranda' || e.kind === 'balcony' || e.kind === 'pergola') && own) {
      ground.push(<rect key={`p${e.id}`} {...R(e)} fill={`url(#${kp}-pave)`} stroke={INK} strokeWidth={PEN.mid} />);
      if (e.kind === 'balcony') {
        const t = 0.06;
        const rails = [!a.front && { x: e.x, y: e.y, w: e.w, d: t }, !a.rear && { x: e.x, y: e.y + e.d - t, w: e.w, d: t }, !a.left && { x: e.x, y: e.y, w: t, d: e.d }, !a.right && { x: e.x + e.w - t, y: e.y, w: t, d: e.d }].filter(Boolean) as Rect[];
        for (const [i, r] of rails.entries()) cut.push(<rect key={`r${e.id}${i}`} {...R(r)} fill="none" stroke={INK} strokeWidth={PEN.mid} />);
      } else if (e.kind === 'pergola') {
        const alongY = a.front || a.rear || (!a.left && !a.right && e.d <= e.w); const L = alongY ? e.w : e.d; const n = Math.max(2, Math.floor((L - 0.1) / 0.45) + 1);
        for (let i = 0; i < n; i++) {
          const u = (alongY ? e.x : e.y) + 0.05 + ((L - 0.1) * i) / (n - 1);
          ground.push(alongY ? <line key={`s${e.id}${i}`} x1={f.X(u)} x2={f.X(u)} y1={f.Y(e.y)} y2={f.Y(e.y + e.d)} stroke={FINE} strokeWidth={PEN.hair} strokeDasharray="1.2 0.7" />
            : <line key={`s${e.id}${i}`} y1={f.Y(u)} y2={f.Y(u)} x1={f.X(e.x)} x2={f.X(e.x + e.w)} stroke={FINE} strokeWidth={PEN.hair} strokeDasharray="1.2 0.7" />);
        }
      }
      if (e.kind !== 'balcony') for (const [i, [px, py]] of elPosts(e, a, e.kind === 'pergola' ? 0.12 : 0.22, 3).entries()) {
        const s = (e.kind === 'pergola' ? 0.15 : 0.3) * k;
        cut.push(<rect key={`c${e.id}${i}`} x={f.X(px) - s / 2} y={f.Y(py) - s / 2} width={s} height={s} fill={INK} />);
      }
      outdoors.push(...outdoorSet(e));
      if (fine === 'sheet' && Math.max(e.w, e.d) * k > 12) words.push(<g key={`w${e.id}`} stroke={PAPER} strokeWidth={0.6} paintOrder="stroke" strokeLinejoin="round">{elementLabel(e, a, f, `el${e.id}`, [...outdoors, ...elPosts(e, a, 0.22, 3).map(([x, y], i) => ({ id: `x${i}`, roomId: e.id, kind: 'side-table' as const, back: 'n' as const, turn: false, x: x - 0.25, y: y - 0.25, w: 0.5, d: 0.5 }))], Math.max(1.5, Math.min(2.2, k * 0.19)))}</g>);
    } else if (e.kind === 'canopy' || ((e.kind === 'porch' || e.kind === 'veranda') && !own)) {
      ground.push(<rect key={`v${e.id}`} {...R(e)} fill="none" stroke={FINE} strokeWidth={PEN.fine} strokeDasharray="1.6 0.9" />);
    } else if (e.kind === 'screen') {
      const long = e.w >= e.d; const L = long ? e.w : e.d; const n = Math.max(2, Math.floor(L / 0.13) + 1);
      for (let i = 0; i < n; i++) {
        const u = (long ? e.x : e.y) + (L * i) / (n - 1);
        cut.push(long ? <line key={`n${e.id}${i}`} x1={f.X(u)} x2={f.X(u)} y1={f.Y(e.y)} y2={f.Y(e.y + e.d)} stroke={INK} strokeWidth={PEN.fine} /> : <line key={`n${e.id}${i}`} y1={f.Y(u)} y2={f.Y(u)} x1={f.X(e.x)} x2={f.X(e.x + e.w)} stroke={INK} strokeWidth={PEN.fine} />);
      }
    } else if (e.kind === 'feature-wall') cut.push(<rect key={`w${e.id}`} {...R(e)} fill={FINE} />);
    else if (e.kind === 'planter' && own) ground.push(<rect key={`q${e.id}`} {...R(e)} fill="none" stroke={FINE} strokeWidth={PEN.fine} />);
  }

  // Courtyards: open ground the house stands round, named, with a tree drawn at its heart.
  if (storey === 0) for (const [i, c] of courtsOfDesign(d).entries()) {
    const q = R(c); ground.push(<g key={`ct${i}`}>{c.enclosed && <rect {...q} fill={`url(#${kp}-pave)`} opacity={0.55} />}<circle cx={q.x + q.width / 2} cy={q.y + q.height / 2} r={Math.min(q.width, q.height) * 0.22} fill="none" stroke={FINE} strokeWidth={PEN.fine} strokeDasharray="0.8 0.6" /></g>);
    if (Math.min(q.width, q.height) > 9) words.push(<text key={`cl${i}`} x={q.x + q.width / 2} y={q.y + q.height / 2 + 1} textAnchor="middle" fontSize={Math.min(fine === 'sheet' ? 2.6 : 2.4, q.width / 11)} letterSpacing={0.2} fill={INK} stroke={PAPER} strokeWidth={0.6} paintOrder="stroke">{c.enclosed ? 'COURTYARD' : c.front ? 'ENTRY COURT' : 'GARDEN COURT'}</text>);
  }

  for (const r of rooms.filter((x) => WET.has(x.kind))) ground.push(<rect key={`t${r.id}`} {...R(r)} fill={`url(#${kp}-tile)`} />);
  for (const it of [...items, ...outdoors]) loose.push(<FurnitureSymbol key={it.id} item={it} f={f} tone="ink" />);
  for (const r of rooms.filter((x) => x.kind === 'stair')) loose.push(<g key={`st${r.id}`}>{inkStair(r, f, d.rooms)}</g>);
  for (const r of rooms.filter((x) => x.kind === 'lift')) {
    const q = R({ x: r.x + 0.15, y: r.y + 0.15, w: r.w - 0.3, d: r.d - 0.3 });
    loose.push(<g key={`lf${r.id}`} stroke={INK} strokeWidth={PEN.fine} fill="none"><rect {...q} /><line x1={q.x} y1={q.y} x2={q.x + q.width} y2={q.y + q.height} /><line x1={q.x + q.width} y1={q.y} x2={q.x} y2={q.y + q.height} /></g>);
  }
  for (const [i, c] of loggiaColumns(d).filter((x) => x.storey === storey).entries()) cut.push(<rect key={`lc${i}`} x={f.X(c.x - c.size / 2)} y={f.Y(c.y + c.size / 2)} width={c.size * k} height={c.size * k} fill={INK} />);

  // Walls in solid black, cut round their openings.
  for (const w of walls) {
    const cuts = ops.filter((o) => o.dir === w.dir && near(o.at, w.at) && o.from >= w.from - 1e-3 && o.to <= w.to + 1e-3).sort((a, b) => a.from - b.from);
    const t = w.thickness;
    const seg = (a: number, b: number, i: number) => {
      if (b - a < 0.01) return;
      const a0 = a - (near(a, w.from) ? t / 2 : 0); const b0 = b + (near(b, w.to) ? t / 2 : 0);
      cut.push(w.dir === 'h' ? <rect key={`${w.id}-${i}`} x={f.X(a0)} y={f.Y(w.at + t / 2)} width={(b0 - a0) * k} height={t * k} fill={INK} />
        : <rect key={`${w.id}-${i}`} x={f.X(w.at - t / 2)} y={f.Y(b0)} width={t * k} height={(b0 - a0) * k} fill={INK} />);
    };
    let at = w.from;
    cuts.forEach((o, i) => { seg(at, o.from, i); at = o.to; });
    seg(at, w.to, cuts.length);
  }

  // Windows: frame, two glass lines and a sill that passes the wall face. Doors: a leaf and its swing.
  for (const o of ops) {
    const w = walls.find((x) => x.dir === o.dir && near(x.at, o.at) && o.from >= x.from - 1e-3 && o.to <= x.to + 1e-3);
    const t = w?.thickness ?? 0.2;
    const room = rooms.find((r) => r.id === o.roomId);
    const sign = !room ? 1 : o.dir === 'h' ? (near(room.y, o.at) ? 1 : -1) : (near(room.x, o.at) ? 1 : -1);
    const len = o.to - o.from;
    if (o.kind === 'window') {
      const h = o.dir === 'h'; const out = o.at - sign * (t / 2 + 0.05);
      open.push(
        <g key={o.id} stroke={INK} strokeWidth={PEN.fine} fill="none">
          <rect {...(h ? { x: f.X(o.from), y: f.Y(o.at + t / 2), width: len * k, height: t * k } : { x: f.X(o.at - t / 2), y: f.Y(o.to), width: t * k, height: len * k })} fill={PAPER} strokeWidth={PEN.mid} />
          {[-t / 7, t / 7].map((q) => (h ? <line key={q} x1={f.X(o.from)} x2={f.X(o.to)} y1={f.Y(o.at + q)} y2={f.Y(o.at + q)} /> : <line key={q} y1={f.Y(o.from)} y2={f.Y(o.to)} x1={f.X(o.at + q)} x2={f.X(o.at + q)} />))}
          {o.external && o.sillM > 0.3 && (h ? <line x1={f.X(o.from - 0.06)} x2={f.X(o.to + 0.06)} y1={f.Y(out)} y2={f.Y(out)} strokeWidth={PEN.mid} /> : <line y1={f.Y(o.from - 0.06)} y2={f.Y(o.to + 0.06)} x1={f.X(out)} x2={f.X(out)} strokeWidth={PEN.mid} />)}
        </g>,
      );
      continue;
    }
    if (o.passage === 'open' || o.passage === 'arch') {
      // A cased opening: the wall over it, dashed.
      open.push(<g key={o.id} stroke={FINE} strokeWidth={PEN.fine} strokeDasharray="1 0.7" fill="none">{[-t / 2, t / 2].map((q) => (o.dir === 'h'
        ? <line key={q} x1={f.X(o.from)} x2={f.X(o.to)} y1={f.Y(o.at + q)} y2={f.Y(o.at + q)} /> : <line key={q} y1={f.Y(o.from)} y2={f.Y(o.to)} x1={f.X(o.at + q)} x2={f.X(o.at + q)} />))}</g>);
      continue;
    }
    const mid = (o.from + o.to) / 2;
    const leaves = o.passage === 'double' ? [[o.from, mid], [o.to, mid]] as const : [[o.from, o.to]] as const;
    open.push(<g key={o.id} fill="none" stroke={INK}>{leaves.map(([hinge, closed]) => {
      const l = Math.abs(closed - hinge); const across = o.at + (sign * t) / 2; const swing = across + sign * l;
      const [hx, hy, sx, sy, cx, cy] = o.dir === 'h' ? [f.X(hinge), f.Y(across), f.X(hinge), f.Y(swing), f.X(closed), f.Y(across)] : [f.X(across), f.Y(hinge), f.X(swing), f.Y(hinge), f.X(across), f.Y(closed)];
      const sweep = (o.dir === 'h' ? sign : -sign) * Math.sign(closed - hinge) > 0 ? 1 : 0;
      return <g key={hinge}><line x1={hx} y1={hy} x2={sx} y2={sy} strokeWidth={PEN.edge} /><path d={`M ${sx} ${sy} A ${l * k} ${l * k} 0 0 ${sweep} ${cx} ${cy}`} strokeWidth={PEN.hair * 1.2} /></g>;
    })}</g>);
  }

  if (storey === 0) {
    const entry = entranceDoor(d, rooms);
    if (entry) {
      const { o, room } = entry; const h = o.dir === 'h';
      const sign = h ? (near(room.y, o.at) ? 1 : -1) : (near(room.x, o.at) ? 1 : -1);
      const mid = (o.from + o.to) / 2; const tip = o.at - sign * 0.4; const back = o.at - sign * 0.95; const half = 0.3;
      const pts = h ? [[mid, tip], [mid - half, back], [mid + half, back]] : [[tip, mid], [back, mid - half], [back, mid + half]];
      open.push(<polygon key="entry" points={pts.map(([x, y]) => `${f.X(x!)},${f.Y(y!)}`).join(' ')} fill={INK} />);
      if (fine === 'sheet') {
        // The finished floor level, beside the door inside.
        const lx = f.X(h ? Math.min(o.to + 0.5, room.x + room.w - 0.3) : o.at + sign * 0.8); const ly = f.Y(h ? o.at + sign * 0.6 : mid);
        words.push(<g key="ffl" fontSize={1.5} fill={INK}><path d={`M ${lx - 1} ${ly - 1.6} L ${lx + 1} ${ly - 1.6} L ${lx} ${ly} Z`} fill="none" stroke={INK} strokeWidth={PEN.fine} /><text x={lx + 1.6} y={ly - 0.3}>FFL ±0.000</text></g>);
      }
    }
  }

  if (storey === 0 && d.shape?.kind === 'split') {
    // The flight up to the raised wing: its treads, an arrow, and the level it arrives at.
    const st = d.shape.steps; const mx = f.X(st.x + st.w / 2);
    for (const [i, t] of splitSteps(d).entries()) loose.push(<line key={`sp${i}`} x1={f.X(t.x)} x2={f.X(t.x + t.w)} y1={f.Y(t.y)} y2={f.Y(t.y)} stroke={INK} strokeWidth={PEN.fine} />);
    loose.push(<g key="spa" stroke={INK} strokeWidth={PEN.fine} fill="none"><line x1={mx} x2={mx} y1={f.Y(st.y)} y2={f.Y(st.y + st.d)} /><path d={`M ${mx - 0.8} ${f.Y(st.y + st.d) + 1.4} L ${mx} ${f.Y(st.y + st.d)} L ${mx + 0.8} ${f.Y(st.y + st.d) + 1.4}`} /></g>);
    if (fine === 'sheet') words.push(<text key="spl" x={mx} y={f.Y(st.y + st.d) - 1.2} fontSize={1.7} textAnchor="middle" fill={INK} stroke={PAPER} strokeWidth={0.5} paintOrder="stroke">UP {st.n}R · FFL +{d.shape.lift.toFixed(3)}</text>);
  }

  const fs = fine === 'card' ? Math.max(2.1, Math.min(3, k * 0.4)) : Math.max(1.8, Math.min(3, k * 0.27));
  for (const r of rooms) {
    if (r.kind === 'stair' || (r.kind === 'corridor' && r.w * r.d < (fine === 'card' ? 9 : 5))) continue;
    if (fine === 'card' && (Math.min(r.w, r.d) < 1.7 || r.kind === 'store')) continue;
    const name = (fine === 'card' ? r.name.replace(/^Master bedroom$/, 'Master').replace(/ bedroom$/, '').replace(/^Living, dining and kitchen$/, 'Living').replace(/^Bedroom (\d) ensuite$/, 'En-suite').replace(/^Ensuite$/, 'En-suite') : r.name).toUpperCase();
    const size = r.kind === 'corridor' || r.kind === 'lift' ? null : fine === 'card' ? null : bends(d.shape) ? `${trueArea(d.shape, r).toFixed(1)} m²` : `${r.w.toFixed(2)} × ${r.d.toFixed(2)}  ${(r.w * r.d).toFixed(1)} m²`;
    const swings = ops.filter((o) => o.kind === 'door' && o.passage !== 'open').map((o) => (o.dir === 'h' ? { x: o.from, y: o.at - (o.to - o.from), w: o.to - o.from, d: 2 * (o.to - o.from) } : { x: o.at - (o.to - o.from), y: o.from, w: 2 * (o.to - o.from), d: o.to - o.from }));
    words.push(<g key={`l${r.id}`} data-at={`${f.X(r.x + r.w / 2)},${f.Y(r.y + r.d / 2)}`} className="ink-word" stroke={PAPER} strokeWidth={fine === 'card' ? 0.9 : 0.6} paintOrder="stroke" strokeLinejoin="round">{roomLabel(r, name, size, [...items.filter((i) => i.roomId === r.id), ...swings], f, fs)}</g>);
  }
  if (bends(d.shape)) {
    // Courts are on the ground already; everything else is drawn straight and bent.
    const courts = ground.filter((n) => isValidElement(n) && String(n.key).startsWith('ct')), tags = words.filter((n) => isValidElement(n) && String(n.key).startsWith('cl'));
    const b = (n: ReactNode[]) => bentPlan(d, f, n);
    return (
      <g key={kp}>
        <g className="ink-c">{courts}{b(ground.filter((n) => !courts.includes(n)))}</g><g className="ink-c">{b(loose)}</g>
        <g className="ink-a">{b(cut)}</g><g className="ink-b">{b(open)}</g>
        <g className="ink-d">{tags}{b(words.filter((n) => !tags.includes(n)))}</g>
      </g>
    );
  }
  return (
    <g key={kp}>
      <g className="ink-c">{ground}</g><g className="ink-c">{loose}</g>
      <g className="ink-a">{cut}</g><g className="ink-b">{open}</g>
      <g className="ink-d">{words}</g>
    </g>
  );
}

/** Treads, the walking line with its arrow, and the break line where the flight passes the cut. */
function inkStair(r: Room, f: PlanFrame, rooms: Room[]): ReactNode { return <StairLines r={r} f={f} rooms={rooms} stroke={INK} ink={INK} size={1.7} pen={PEN.fine} />; }

// ---------------------------------------------------------------- the card: one floor

export const PaperPlan = memo(function PaperPlan({ design: d, storey, label }: { design: Design; storey: number; label?: string }) {
  const e = extent(d, 0.5);
  const W = 104; const H = 104; const box = { x: 3.5, y: 3.5, w: W - 7, h: H - 13 };
  const k = Math.min(box.w / (e.maxX - e.minX), box.h / (e.maxY - e.minY));
  const scale = 1000 / k;
  const f = planFrame(e.minX, e.minY, e.maxX, e.maxY, scale, box);
  const kp = `pc-${d.id.replace(/[^a-z0-9]/gi, '')}-${storey}`;
  return (
    <svg className="paper-plan" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${floorName(storey)} plan${label ? `, ${label}` : ''}`} fontFamily={FONT} fill={INK}>
      <rect width={W} height={H} fill={PAPER} />
      {inkPlan(d, storey, f, kp, 'card')}
      <line x1={4} x2={W - 4} y1={H - 7.4} y2={H - 7.4} stroke={INK} strokeWidth={PEN.mid} />
      <text x={5} y={H - 3} fontSize={2.9} fontWeight={700} letterSpacing={0.3}>{floorName(storey).toUpperCase()} PLAN</text>
      <Bar x={W - 5} y={H - 5.2} k={f.k} anchor="end" />
    </svg>
  );
});

function Bar({ x, y, k, anchor = 'start' }: { x: number; y: number; k: number; anchor?: 'start' | 'end' }) {
  const steps = k > 6 ? [0, 1, 2, 5] : [0, 2, 5, 10];
  const end = steps[steps.length - 1]!; const x0 = anchor === 'end' ? x - end * k - 4 : x;
  return (
    <g fontSize={1.8} fill={INK}>
      {steps.slice(0, -1).map((a, i) => <rect key={a} x={x0 + a * k} y={y} width={(steps[i + 1]! - a) * k} height={0.9} fill={i % 2 ? PAPER : INK} stroke={INK} strokeWidth={PEN.hair} />)}
      <text x={x0 + end * k + 1} y={y + 1.1}>{end} m</text>
    </g>
  );
}

// ---------------------------------------------------------------- the sheet: every floor, dimensioned

/** Wall lines worth a grid bubble: block edges and long inside walls, kept 1.6 m apart. */
function gridLines(d: Design, axis: 'x' | 'y'): number[] {
  const house = houseBlocks(d);
  const edges = house.flatMap((b) => (axis === 'x' ? [b.x, b.x + b.w] : [b.y, b.y + b.d]));
  const inner = d.walls.filter((w) => w.storey === 0 && !w.external && w.dir === (axis === 'x' ? 'v' : 'h') && w.to - w.from >= 2.4).map((w) => w.at);
  const out: number[] = [];
  for (const v of [...edges, ...inner]) if (out.every((o) => Math.abs(o - v) >= 1.6)) out.push(v);
  return out.sort((a, b) => a - b);
}

function Grid({ d, f, box }: { d: Design; f: PlanFrame; box: Rect }) {
  const r = 2.6; const els: ReactNode[] = [];
  gridLines(d, 'x').forEach((x, i) => els.push(<g key={`x${i}`}><line x1={f.X(x)} x2={f.X(x)} y1={box.y + 2 * r} y2={box.y + box.d} /><circle cx={f.X(x)} cy={box.y + r} r={r} fill={PAPER} strokeDasharray="none" /><text x={f.X(x)} y={box.y + r + 1} fontSize={2.7} stroke="none" fill={INK} textAnchor="middle">{i + 1}</text></g>));
  gridLines(d, 'y').forEach((y, i) => els.push(<g key={`y${i}`}><line y1={f.Y(y)} y2={f.Y(y)} x1={box.x} x2={box.x + box.w - 2 * r} /><circle cx={box.x + box.w - r} cy={f.Y(y)} r={r} fill={PAPER} strokeDasharray="none" /><text x={box.x + box.w - r} y={f.Y(y) + 1} fontSize={2.7} stroke="none" fill={INK} textAnchor="middle">{String.fromCharCode(65 + (i % 26))}</text></g>));
  return <g stroke={FINE} strokeWidth={PEN.hair * 1.2} strokeDasharray="5 1.1 0.9 1.1">{els}</g>;
}

/** Dimension strings on the street side and the left: rooms, then the overall size of each wing. */
function dimensions(d: Design, storey: number, f: PlanFrame, kp: string): ReactNode[] {
  const els: ReactNode[] = [];
  const house = houseBlocks(d).filter((b) => b.storeys > storey);
  const rooms = d.rooms.filter((r) => r.storey === storey && house.some((b) => b.id === r.block));
  const minX = Math.min(...house.map((b) => b.x)); const maxX = Math.max(...house.map((b) => b.x + b.w)); const minY = Math.min(...house.map((b) => b.y)); const maxY = Math.max(...house.map((b) => b.y + b.d));
  const out = elementsOnPlan(d, storey).filter((e) => house.some((b) => e.x <= b.x + b.w + 0.3 && e.x + e.w >= b.x - 0.3 && e.y <= b.y + b.d + 0.3 && e.y + e.d >= b.y - 0.3));
  const low = (Math.max(0, minY - Math.min(minY, ...out.map((e) => e.y)))) * f.k; const left = (Math.max(0, minX - Math.min(minX, ...out.map((e) => e.x)))) * f.k;
  const front = rooms.filter((r) => house.some((b) => near(r.y, b.y) && r.block === b.id) && r.y < minY + (maxY - minY) * 0.45);
  const side = rooms.filter((r) => house.some((b) => near(r.x, b.x) && r.block === b.id) && r.x < minX + (maxX - minX) * 0.45);
  els.push(...chain([minX, maxX, ...front.flatMap((r) => [r.x, r.x + r.w])], minY, 'h', 5 + low, f, `${kp}h`), <Dim key={`${kp}H`} x1={f.X(minX)} y1={f.Y(minY)} x2={f.X(maxX)} y2={f.Y(minY)} off={10 + low} label={mm(maxX - minX)} k={f.k} />);
  els.push(...chain([minY, maxY, ...side.flatMap((r) => [r.y, r.y + r.d])], minX, 'v', -(5 + left), f, `${kp}v`), <Dim key={`${kp}V`} x1={f.X(minX)} y1={f.Y(minY)} x2={f.X(minX)} y2={f.Y(maxY)} off={-(10 + left)} label={mm(maxY - minY)} k={f.k} />);
  return els;
}
const mm = (m: number) => Math.round(m * 1000).toLocaleString('en').replace(/,/g, ' ');

/** A whole sheet: every floor side by side, gridded and dimensioned, with a title strip. */
export const PaperSheet = memo(function PaperSheet({ design: d, title, project, draw = false }: { design: Design; title: string; project: string; /** Draw it in: walls, openings, fittings, then words. */ draw?: boolean }) {
  const levels = Array.from({ length: d.storeys }, (_, s) => s).filter((s) => houseBlocks(d).some((b) => b.storeys > s)).slice(0, 2);
  // The sheet is cut to the house: the largest scale that keeps it to a sensible size, so the drawing fills its paper.
  const M = 6; const strip = 18; const gap = 4;
  const e = extent(d, 0.3, levels.length);
  const inset = { l: 19, r: 11, t: 11, b: 28 };
  const room = { w: levels.length > 1 ? 150 : 250, h: 190 };
  const scale = SCALES.find((s) => ((e.maxX - e.minX) * 1000) / s <= room.w && ((e.maxY - e.minY) * 1000) / s <= room.h) ?? 500;
  const inner = { w: Math.max(levels.length > 1 ? 96 : 190, ((e.maxX - e.minX) * 1000) / scale), h: ((e.maxY - e.minY) * 1000) / scale };
  const bw = inner.w + inset.l + inset.r;
  const W = 2 * M + levels.length * bw + gap * (levels.length - 1); const H = 2 * M + inset.t + inner.h + inset.b + strip;
  const gross = Math.round(d.metrics.grossFloorM2);
  const beds = d.rooms.filter((r) => r.kind === 'bedroom' || r.kind === 'master').length;
  const baths = d.rooms.filter((r) => ['bathroom', 'ensuite', 'wc'].includes(r.kind)).length;
  return (
    <figure className={`paper-sheet${draw ? ' drawing' : ''}`}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Floor plan drawing of ${title}: ${levels.map((s) => floorName(s)).join(' and ')}`} fontFamily={FONT} fill={INK}>
        <rect width={W} height={H} fill={PAPER} />
        <rect x={M} y={M} width={W - 2 * M} height={H - 2 * M} fill="none" stroke={INK} strokeWidth={PEN.cut} />
        {levels.map((s, i) => {
          const x = M + i * (bw + gap);
          const box = { x: x + inset.l, y: M + inset.t, w: inner.w, h: inner.h };
          const f = planFrame(e.minX, e.minY, e.maxX, e.maxY, scale, box);
          const kp = `ps-${d.id.replace(/[^a-z0-9]/gi, '')}-${s}`;
          const foot = M + inset.t + inner.h + 24;
          return (
            <g key={s}>
              {!bends(d.shape) && <Grid d={d} f={f} box={{ x: box.x - 3, y: M + 2.5, w: inner.w + inset.r + 1, d: inner.h + inset.t + 2 }} />}
              {inkPlan(d, s, f, kp, 'sheet')}
              {!bends(d.shape) && <g className="ink-d">{dimensions(d, s, f, kp)}</g>}
              <g transform={`translate(${x + inset.l} ${foot - 5})`}>
                <circle cx={4} cy={0} r={4} fill="none" stroke={INK} strokeWidth={PEN.mid} /><line x1={0} x2={8} y1={0} y2={0} stroke={INK} strokeWidth={PEN.fine} />
                <text x={4} y={-0.9} fontSize={2.6} textAnchor="middle" fontWeight={700}>{i + 1}</text><text x={4} y={2.8} fontSize={2} textAnchor="middle">A-10{s + 1}</text>
                <text x={11} y={0.6} fontSize={4.2} fontWeight={700} letterSpacing={0.4}>{floorName(s).toUpperCase()} PLAN</text>
                <line x1={11} x2={Math.min(bw - 60, 92)} y1={2.2} y2={2.2} stroke={INK} strokeWidth={PEN.edge} /><text x={11} y={5.2} fontSize={2.3}>SCALE 1:{scale}</text>
                <g transform="translate(58 3.4)"><Bar x={0} y={0} k={f.k} /></g>
              </g>
              {i === levels.length - 1 && <g transform={`translate(${W - M - 18} ${foot - 4})`} fontSize={2.2} textAnchor="middle"><path d="M 0 -4 L 2.2 1 L 0 -0.4 L -2.2 1 Z" transform="rotate(180)" fill={INK} /><text y={-2.6}>STREET</text></g>}
            </g>
          );
        })}
        {levels.length > 1 && <line x1={M + bw + gap / 2} x2={M + bw + gap / 2} y1={M} y2={H - M - strip} stroke={INK} strokeWidth={PEN.mid} />}
        <line x1={M} x2={W - M} y1={H - M - strip} y2={H - M - strip} stroke={INK} strokeWidth={PEN.cut} />
        <TitleStrip x={M} y={H - M - strip} w={W - 2 * M} h={strip} cells={[
          ['DESIGNED BY', 'Kọ́léNest', 1], ['PROJECT', project, 1.9], ['DESIGN', title, 1.7],
          ['FLOOR AREA', `${gross} m²`, 0.8], ['BEDS / TOILETS', `${beds} / ${baths}`, 1], ['SCALE', `1:${scale}`, 0.8], ['STATUS', 'Concept, not for construction', 1.3],
        ]} />
      </svg>
    </figure>
  );
});

function TitleStrip({ x, y, w, h, cells }: { x: number; y: number; w: number; h: number; cells: [string, string, number][] }) {
  const total = cells.reduce((t, c) => t + c[2], 0);
  return (
    <g>
      {cells.map(([k, v, share], i) => {
        const x0 = x + (w * cells.slice(0, i).reduce((t, c) => t + c[2], 0)) / total; const cw = (w * share) / total;
        const fs = Math.min(4, (cw - 4) / Math.max(4, v.length * 0.52));
        return (
          <g key={k}>
            {i > 0 && <line x1={x0} x2={x0} y1={y} y2={y + h} stroke={INK} strokeWidth={PEN.mid} />}
            <text x={x0 + 2.5} y={y + 5} fontSize={1.9} fill={FINE} letterSpacing={0.2}>{k}</text>
            <text x={x0 + 2.5} y={y + 11.6} fontSize={fs} fontWeight={i === 0 ? 700 : 600}>{v}</text>
          </g>
        );
      })}
    </g>
  );
}
