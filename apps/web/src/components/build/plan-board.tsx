'use client';
import type { ReactNode } from 'react';
import { WET, loggiaColumns, type Design, type Furnishing, type Rect, type Room } from '@bw/domain';
import { balconyRails, elPosts, elSides } from './elements';
import { StairLines, doorLeaves, elementLabel, entranceDoor, entryArrow, extentOf, floorName, floorOf, lineOn, outdoorSet, overlapArea, planFrame, rectAlong, rectOn, roomLabel, slatLines, swingZones, thicknessAt, wallPieces } from './plan-parts';
import { FurnitureSymbol, Plant, rugsFor, type PlanFrame } from './plan-symbols';

/**
 * Presentation floor plans: every level of the house side by side on A3 at one scale, drawn the way a developer's
 * brochure shows a home: warm grey floors, dark solid walls, rugs under the seating, beds and dining sets, furniture in
 * detail, tiled wet rooms, paved terraces with outdoor furniture, the entrance marked, each room named with its size
 * (width × depth), and the total floor area underneath. Same geometry as the technical sheets.
 */

const A3 = { w: 420, h: 297 };
const FLOOR = '#e5e3de';
const RUG = '#d3cec6';
const WALL = '#4a4845';
const WALL_IN = '#5c5a56';
const TEXT = '#2b2a28';
const MUTED = '#77736d';
const PAVE = '#f1efeb';
/** Presentation plans fill the sheet, so they may use the in-between scales a brochure would. */
const BOARD_SCALES = [50, 60, 75, 80, 100, 125, 150, 200, 250, 300, 400, 500];


/** The plan boards for a design: levels in pairs, side by side. */
export function PlanBoards({ design, name, project, date }: { design: Design; name: string; project: string; date: string }) {
  const house = design.blocks.filter((b) => b.kind === 'house');
  if (!house.length) return null;
  // One frame for every level so the plans line up: the house blocks and anything built onto them.
  const ext = extentOf(design, house, Array.from({ length: design.storeys }, (_, s) => s), 0.6);
  const levels = Array.from({ length: design.storeys }, (_, s) => s).filter((s) => house.some((b) => b.storeys > s));
  const pages: number[][] = [];
  for (let i = 0; i < levels.length; i += 2) pages.push(levels.slice(i, i + 2));
  const cols = Math.min(2, levels.length);
  const gap = 14; const side = 16; const top = 10; const bottom = 40;
  const boxW = (A3.w - 2 * side - gap * (cols - 1)) / cols; const boxH = A3.h - top - bottom;
  const wM = ext.maxX - ext.minX; const hM = ext.maxY - ext.minY;
  const scale = BOARD_SCALES.find((s) => (wM * 1000) / s <= boxW && (hM * 1000) / s <= boxH) ?? 500;
  const gross = design.blocks.reduce((t, b) => t + b.w * b.d * b.storeys, 0);
  const out = design.blocks.find((b) => b.kind === 'outbuilding');
  return (
    <>
      {pages.map((page, pi) => {
        const no = `A-00${pi + 1}`;
        const used = page.length * boxW + gap * (page.length - 1);
        const x0 = (A3.w - used) / 2;
        return (
          <figure key={no} className="drawing-sheet">
            <svg viewBox={`0 0 ${A3.w} ${A3.h}`} role="img" aria-label={`${no} floor plans (${page.map(floorName).join(', ')}), ${name}`} fontFamily="Arial, Helvetica, sans-serif" fill={TEXT}>
              <rect x={0} y={0} width={A3.w} height={A3.h} fill="#fff" />
              {page.map((s, i) => {
                const box = { x: x0 + i * (boxW + gap), y: top, w: boxW, h: boxH };
                const f = planFrame(ext.minX, ext.minY, ext.maxX, ext.maxY, scale, box);
                const planBottom = f.Y(ext.minY);
                return (
                  <g key={s}>
                    {boardPlan(design, s, house, f, `${no}-${s}`)}
                    <text x={box.x + box.w / 2} y={Math.min(planBottom + 10, A3.h - bottom + 11)} fontSize={5.2} textAnchor="middle" fill={TEXT}>{floorName(s)}</text>
                  </g>
                );
              })}
              <text x={A3.w / 2} y={A3.h - 21} fontSize={6.4} fontWeight={700} textAnchor="middle" letterSpacing={0.2}>
                TOTAL AREA: {gross.toFixed(2)} SQM ({(gross * 10.7639).toFixed(2)} SQFT)
              </text>
              <ScaleBar x={side} y={A3.h - 25} k={1000 / scale} scale={scale} />
              <line x1={side} x2={A3.w - side} y1={A3.h - 14} y2={A3.h - 14} stroke="#d6d3ce" strokeWidth={0.3} />
              <text x={side} y={A3.h - 8.5} fontSize={2.4} fill={MUTED}>
                <tspan fontWeight={700} fill={TEXT}>Kọ́léNest</tspan>  ·  {name}  ·  {project}{out ? `  ·  ${out.name} drawn on sheet A-101` : ''}
              </text>
              <text x={A3.w - side} y={A3.h - 8.5} fontSize={2.4} fill={MUTED} textAnchor="end">
                {no}  ·  1:{scale} at A3  ·  {date}  ·  Street at the bottom  ·  Concept design, not for construction
              </text>
            </svg>
          </figure>
        );
      })}
    </>
  );
}

function ScaleBar({ x, y, k, scale }: { x: number; y: number; k: number; scale: number }) {
  const steps = scale <= 100 ? [0, 1, 2, 5] : [0, 2, 5, 10];
  const end = steps[steps.length - 1]!;
  return (
    <g fontSize={2} fill={MUTED}>
      {steps.slice(0, -1).map((a, i) => <rect key={a} x={x + a * k} y={y} width={(steps[i + 1]! - a) * k} height={1.2} fill={i % 2 ? '#fff' : '#77736d'} stroke="#77736d" strokeWidth={0.2} />)}
      {steps.map((a) => <text key={a} x={x + a * k} y={y + 4} textAnchor="middle">{a}</text>)}
      <text x={x + end * k + 3} y={y + 1.3}>m</text>
    </g>
  );
}

/** One level of the house in presentation style. */
function boardPlan(d: Design, storey: number, blocks: Design['blocks'], f: PlanFrame, kp: string): ReactNode {
  const { rooms, walls, ops, items, els: planEls } = floorOf(d, storey, blocks);
  const R = rectOn(f);
  const els: ReactNode[] = [];
  const k = f.k;

  els.push(
    <defs key="defs">
      <pattern id={`${kp}-pave`} width={0.6 * k} height={0.6 * k} patternUnits="userSpaceOnUse">
        <rect width={0.6 * k} height={0.6 * k} fill={PAVE} /><path d={`M0 0 H${0.6 * k} M0 0 V${0.6 * k}`} stroke="#d7d3cc" strokeWidth={0.15} />
      </pattern>
      <pattern id={`${kp}-tile`} width={0.3 * k} height={0.3 * k} patternUnits="userSpaceOnUse">
        <rect width={0.3 * k} height={0.3 * k} fill="#eceae6" /><path d={`M0 0 H${0.3 * k} M0 0 V${0.3 * k}`} stroke="#d9d6d0" strokeWidth={0.1} />
      </pattern>
    </defs>,
  );

  // Terraces, verandas, porches and balconies: paved, with their posts, rails and outdoor furniture.
  const outdoorItems: Furnishing[] = [];
  const elLabels: ReactNode[] = [];
  for (const e of planEls) {
    const own = Math.max(0, e.storey) === storey;
    const a = elSides(d, e);
    if ((e.kind === 'porch' || e.kind === 'veranda' || e.kind === 'balcony') && own) {
      els.push(<rect key={`pv${e.id}`} {...R(e)} fill={`url(#${kp}-pave)`} stroke="#bdb8b0" strokeWidth={0.2} />);
      if (e.kind === 'balcony') {
        for (const [i, r] of balconyRails(e, a, 0.06).entries()) els.push(<rect key={`rl${e.id}${i}`} {...R(r)} fill="#8d8983" />);
      } else {
        for (const [i, [px, py]] of elPosts(e, a, 0.22, 3).entries()) els.push(<circle key={`po${e.id}${i}`} cx={f.X(px)} cy={f.Y(py)} r={0.17 * k} fill="#8d8983" />);
      }
      outdoorItems.push(...outdoorSet(e));
      if (Math.max(e.w, e.d) * k > 14) elLabels.push(elementLabel(e, a, f, `el${e.id}`, outdoorItems));
    } else if (e.kind === 'pergola' && own) {
      els.push(<rect key={`pg${e.id}`} {...R(e)} fill={`url(#${kp}-pave)`} stroke="#bdb8b0" strokeWidth={0.2} />);
      for (const [i, l] of slatLines(e, a, 0.42, f).entries()) els.push(<line key={`sl${e.id}${i}`} {...l} stroke="#b3ada4" strokeWidth={0.18} />);
      for (const [i, [px, py]] of elPosts(e, a, 0.12, 3).entries()) els.push(<circle key={`pp${e.id}${i}`} cx={f.X(px)} cy={f.Y(py)} r={0.12 * k} fill="#8d8983" />);
      outdoorItems.push(...outdoorSet(e));
      if (Math.max(e.w, e.d) * k > 14) elLabels.push(elementLabel(e, a, f, `el${e.id}`, outdoorItems));
    } else if (e.kind === 'canopy' || ((e.kind === 'porch' || e.kind === 'veranda') && !own)) {
      els.push(<rect key={`cn${e.id}`} {...R(e)} fill="none" stroke="#9c978f" strokeWidth={0.2} strokeDasharray="1.4 0.9" />);
    } else if (e.kind === 'screen') {
      for (const [i, l] of slatLines(e, a, 0.13, f).entries()) els.push(<line key={`sc${e.id}${i}`} {...l} stroke="#7a756e" strokeWidth={0.15} />);
    } else if (e.kind === 'feature-wall') {
      els.push(<rect key={`fw${e.id}`} {...R(e)} fill="#a8a196" />);
    } else if (e.kind === 'planter' && own) {
      els.push(<rect key={`pl${e.id}`} {...R(e)} fill="#dfe7d5" stroke="#8d9a7e" strokeWidth={0.2} />);
      const n = Math.max(1, Math.floor(Math.max(e.w, e.d) / 0.9));
      for (let i = 0; i < n; i++) {
        const cx = e.w >= e.d ? e.x + (e.w * (i + 0.5)) / n : e.x + e.w / 2; const cy = e.w >= e.d ? e.y + e.d / 2 : e.y + (e.d * (i + 0.5)) / n;
        els.push(<Plant key={`pt${e.id}${i}`} cx={f.X(cx)} cy={f.Y(cy)} r={Math.min(0.4, Math.min(e.w, e.d) / 2) * k} seed={i} />);
      }
    }
  }

  // Floors, wet rooms tiled.
  for (const r of rooms) els.push(<rect key={`f${r.id}`} {...R(r)} fill={WET.has(r.kind) ? `url(#${kp}-tile)` : FLOOR} />);
  for (const r of rooms) for (const [i, rug] of rugsFor(r, items).entries()) els.push(<rect key={`rug${r.id}${i}`} {...R(rug)} fill={RUG} rx={0.04 * k} />);
  for (const it of [...items, ...outdoorItems]) els.push(<FurnitureSymbol key={it.id} item={it} f={f} />);
  els.push(...elLabels);
  // A plant in a free corner of each living room and lounge.
  for (const r of rooms.filter((x) => x.kind === 'living' || x.kind === 'lounge' || x.kind === 'living-kitchen')) {
    const spot = plantCorner(r, items, ops);
    if (spot) els.push(<Plant key={`plant${r.id}`} cx={f.X(spot.x)} cy={f.Y(spot.y)} r={0.3 * k} seed={r.x} />);
  }
  // Stairs and lifts.
  for (const r of rooms.filter((x) => x.kind === 'stair')) els.push(<g key={`st${r.id}`}>{stair(r, f, d.rooms)}</g>);
  for (const r of rooms.filter((x) => x.kind === 'lift')) {
    const i = 0.12;
    els.push(<g key={`lf${r.id}`} stroke="#77736d" strokeWidth={0.2} fill="#fff">
      <rect x={f.X(r.x + i)} y={f.Y(r.y + r.d - i)} width={(r.w - 2 * i) * k} height={(r.d - 2 * i) * k} />
      <line x1={f.X(r.x + i)} y1={f.Y(r.y + i)} x2={f.X(r.x + r.w - i)} y2={f.Y(r.y + r.d - i)} />
      <line x1={f.X(r.x + i)} y1={f.Y(r.y + r.d - i)} x2={f.X(r.x + r.w - i)} y2={f.Y(r.y + i)} />
    </g>);
  }
  for (const [i, c] of loggiaColumns(d).filter((x) => x.storey === storey).entries()) els.push(<circle key={`lc${i}`} cx={f.X(c.x)} cy={f.Y(c.y)} r={(c.size / 2 + 0.05) * k} fill="#8d8983" />);

  // Walls, solid and dark, cut round their openings.
  for (const w of wallPieces(walls, ops)) els.push(<rect key={w.key} {...R(w.r)} fill={w.external ? WALL : WALL_IN} />);

  // Windows: a pale frame with the glass line; doors: a leaf and a fine swing.
  for (const o of ops) {
    const t = thicknessAt(walls, o);
    if (o.kind === 'window') {
      const full = o.sillM < 0.3;
      els.push(<g key={o.id} stroke="#6c6964" strokeWidth={0.15}><rect {...R(rectAlong(o, t))} fill="#fff" /><line {...lineOn(f, o)} stroke={full ? '#6f9bb0' : '#6c6964'} strokeWidth={full ? 0.35 : 0.15} /></g>);
      continue;
    }
    if (o.passage === 'open' || o.passage === 'arch') continue;
    els.push(<g key={o.id} fill="none">{doorLeaves(o, rooms.find((r) => r.id === o.roomId), t, f).map((l) => (
      <g key={l.key}><line {...l.line} stroke="#55524d" strokeWidth={0.3} /><path d={l.arc} stroke="#9c978f" strokeWidth={0.13} /></g>
    ))}</g>);
  }

  // The front door, marked.
  if (storey === 0) {
    const entry = entranceDoor(d, rooms);
    if (entry) els.push(<polygon key="entry" points={entryArrow(entry.o, entry.room, f, 0.45, 1.05, 0.32)} fill="#c8372d" />);
  }

  // Room names and sizes, set where the furniture leaves room.
  const fs = Math.max(1.3, Math.min(2.1, k * 0.15)); const swings = swingZones(ops);
  for (const r of rooms) {
    if (r.kind === 'stair' || (r.kind === 'corridor' && r.w * r.d < 7)) continue;
    const label = r.name.toUpperCase();
    const size = r.kind === 'corridor' || r.kind === 'lift' ? null : `${r.w.toFixed(2)} X ${r.d.toFixed(2)}m`;
    els.push(<g key={`lb${r.id}`}>{roomLabel(r, label, size, [...items.filter((i) => i.roomId === r.id), ...swings], f, fs)}</g>);
  }
  return <g key={kp}>{els}</g>;
}

/** A stair: treads across the flight, a walking line with its arrow, and UP. */
function stair(r: Room, f: PlanFrame, rooms: Room[]): ReactNode {
  return (
    <g>
      <rect x={f.X(r.x)} y={f.Y(r.y + r.d)} width={r.w * f.k} height={r.d * f.k} fill="#efede9" />
      <StairLines r={r} f={f} rooms={rooms} stroke="#8d8983" ink="#55524d" size={1.6} />
    </g>
  );
}

/** A free corner of a room for a potted plant: clear of the furniture and at least 1 m from any door. */
function plantCorner(r: Room, items: Furnishing[], ops: Design['openings']): { x: number; y: number } | null {
  const s = 0.6;
  const doors = ops.filter((o) => o.kind === 'door' && o.storey === r.storey)
    .map((o) => (o.dir === 'h' ? { x: o.from - 0.4, y: o.at - 1, w: o.to - o.from + 0.8, d: 2 } : { x: o.at - 1, y: o.from - 0.4, w: 2, d: o.to - o.from + 0.8 }));
  const corners = [{ x: r.x + 0.08, y: r.y + r.d - s - 0.08 }, { x: r.x + r.w - s - 0.08, y: r.y + r.d - s - 0.08 }, { x: r.x + 0.08, y: r.y + 0.08 }, { x: r.x + r.w - s - 0.08, y: r.y + 0.08 }];
  for (const c of corners) {
    const box = { ...c, w: s, d: s };
    if (items.some((i) => overlapArea(box, i) > 0) || doors.some((dz) => overlapArea(box, dz) > 0)) continue;
    return { x: c.x + s / 2, y: c.y + s / 2 };
  }
  return null;
}
