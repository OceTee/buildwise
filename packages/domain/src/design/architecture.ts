/** Architecture beyond the rooms: glazing, balconies, loggias, porches, screens and finishes. */

import { isHouse } from '../building';
import { reliefFor } from '../institutional';
import { r2 } from '../num';
import { bends } from '../shape';
import { longestFirst, outsidePieces, shared, type Edge } from './geometry';
import { HIGH_LIT, LIVING_KINDS, lenOf, sameLine } from './openings';
import {
  HABITABLE, WET, type ArchElement, type Block, type BlockFinish, type Design, type DesignBrief, type Glazing, type MaterialKey, type Opening,
  type Rect, type Room,
} from './types';

export interface Loggia extends Rect { storey: number; block: string }

/** The part of a house block's upper floor no room covers, when it is one clean rectangle at least 0.9 m deep. */
export function loggias(blocks: Block[], rooms: Pick<Room, 'storey' | 'block' | 'x' | 'y' | 'w' | 'd'>[]): Loggia[] {
  const out: Loggia[] = [];
  const step = 0.1;
  const cell = (v: number) => Math.round(Math.round(v * 1000) / (step * 1000));
  for (const b of blocks.filter((k) => k.kind === 'house' && k.storeys > 1)) {
    const nx = Math.round(b.w / step); const ny = Math.round(b.d / step);
    if (nx * ny > 200_000) continue;
    for (let s = 1; s < b.storeys; s++) {
      const here = rooms.filter((r) => r.storey === s && r.block === b.id);
      if (!here.length) continue;
      const grid = new Uint8Array(nx * ny);
      for (const r of here) {
        const x0 = Math.max(0, cell(r.x - b.x)); const x1 = Math.min(nx, cell(r.x + r.w - b.x));
        const y1 = Math.min(ny, cell(r.y + r.d - b.y));
        for (let j = Math.max(0, cell(r.y - b.y)); j < y1; j++) grid.fill(1, j * nx + x0, j * nx + x1);
      }
      let i0 = nx, i1 = -1, j0 = ny, j1 = -1, gaps = 0;
      // A loggia only when the uncovered cells fill their box.
      for (let j = 0, k = 0; j < ny; j++) for (let i = 0; i < nx; i++, k++) {
        if (grid[k]) continue;
        gaps++; if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j;
      }
      if (!gaps || gaps !== (i1 - i0 + 1) * (j1 - j0 + 1)) continue;
      const r = { x: r2(b.x + i0 * step), y: r2(b.y + j0 * step), w: r2((i1 - i0 + 1) * step), d: r2((j1 - j0 + 1) * step) };
      if (Math.min(r.w, r.d) >= 0.9 && r.w * r.d >= 2) out.push({ storey: s, block: b.id, ...r });
    }
  }
  return out;
}

/** Front and back outside walls with nothing lower in front, so a balcony stands over open ground. */
function balconyEdges(r: Room, rooms: Room[], blocks: Block[], least: number): Edge[] {
  const roofBelow = (e: Edge) => blocks.some((b) => {
    if (b.storeys > r.storey) return false;
    const y0 = e.side === 'front' ? e.at - 2.1 : e.at - 0.05, y1 = e.side === 'front' ? e.at + 0.05 : e.at + 2.1;
    return Math.min(b.y + b.d, y1) - Math.max(b.y, y0) > 0.1 && Math.min(b.x + b.w + 0.7, e.to) - Math.max(b.x - 0.7, e.from) > 0.1;
  });
  return outsidePieces(r, rooms).filter((e) => (e.side === 'front' || e.side === 'rear') && lenOf(e) >= least && !roofBelow(e)).sort(longestFirst);
}

/** Generous glazing and balconies, decided before the windows are placed. */
export function architecturePlan(
  rooms: Room[], brief: DesignBrief, blocks: Block[] = [],
): { glazing: Map<string, Glazing>; balconies: Set<string> } {
  const glazing = new Map<string, Glazing>();
  // A habitable room on a loggia gets full-height glass to it and no balcony.
  const onLoggia = new Set<string>();
  for (const l of loggias(blocks, rooms)) {
    for (const r of rooms) {
      const e = r.storey === l.storey ? shared(r, l) : null;
      if (!e || lenOf(e) < 1.2) continue;
      onLoggia.add(r.id);
      if (HABITABLE.has(r.kind)) glazing.set(r.id, 'full-height');
    }
  }
  for (const r of rooms) {
    if (r.storey === 0 && LIVING_KINDS.has(r.kind)) glazing.set(r.id, brief.style === 'classic' ? 'large' : 'full-height');
    if (r.storey === 0 && r.kind === 'shop') glazing.set(r.id, 'full-height');
    if (['open-office', 'classroom', 'restaurant', 'lobby', 'meeting'].includes(r.kind)) glazing.set(r.id, 'large');
  }
  const upper = rooms.filter((r) => r.storey > 0 && balconyEdges(r, rooms, blocks, 2.4).length && !onLoggia.has(r.id));
  // Homes: the master suite and an upstairs lounge first, else a bedroom.
  const wants = isHouse(brief.type) || brief.type === 'terrace'
    ? [...upper.filter((r) => r.kind === 'master' || r.kind === 'lounge'), ...upper.filter((r) => r.kind === 'bedroom')].slice(0, 2)
    : upper.filter((r) => r.kind === 'flat' || r.kind === 'guest-room' || r.kind === 'ward').slice(0, 80);
  for (const r of wants) glazing.set(r.id, 'full-height');
  return { glazing, balconies: new Set(wants.map((r) => r.id)) };
}

export function defaultFinishes(blocks: Block[], brief: DesignBrief): BlockFinish[] {
  const commercial = !isHouse(brief.type) && brief.type !== 'terrace' && brief.type !== 'apartments';
  const by: Record<DesignBrief['style'], Omit<BlockFinish, 'block'>> = {
    modern: commercial
      ? { walls: 'render-grey', base: 'concrete', accent: 'metal-dark' } : { walls: 'render-white', base: 'render-charcoal', accent: 'timber' },
    tropical: { walls: 'render-white', base: 'stone', accent: 'timber' },
    classic: { walls: 'render-cream', base: 'stone', accent: 'render-white' },
  };
  // A house's living wing or pavilion is clad differently, so the volumes read as distinct.
  const wing: Record<DesignBrief['style'], MaterialKey> = { modern: 'stone', tropical: 'render-sand', classic: 'stone' };
  return blocks.map((b) => ({
    block: b.id, ...by[brief.style],
    ...(isHouse(brief.type) && /^Living (wing|pavilion)$/.test(b.name)
      ? { walls: wing[brief.style], base: brief.style === 'modern' ? 'render-charcoal' : 'stone' } : {}),
  }));
}

/** A rectangle `depth` out from an outside edge, centred along it, `width` long. */
function projectFrom(e: Edge, depth: number, width: number): Rect {
  const len = lenOf(e); const w = Math.min(width, len); const a = r2(e.from + (len - w) / 2);
  const at = r2(e.side === 'front' || e.side === 'left' ? e.at - depth : e.at);
  return e.side === 'front' || e.side === 'rear' ? { x: a, y: at, w, d: depth } : { x: at, y: a, w: depth, d: w };
}

export function defaultArchitecture(
  d: Design, plan: { balconies: Set<string> },
): { elements: ArchElement[]; finishes: BlockFinish[] } {
  const b = d.brief; const house = isHouse(b.type);
  const finishes = defaultFinishes(d.blocks, b);
  const accent = finishes[0]?.accent ?? 'timber';
  const els: Omit<ArchElement, 'id'>[] = [];
  const roomOf = (id: string) => d.rooms.find((x) => x.id === id);
  const blockOf = (roomId: string) => d.blocks.find((x) => x.id === roomOf(roomId)?.block);
  // Each room's open edges, worked out once (callers copy before sorting).
  const outsideMemo = new Map<Room, Edge[]>();
  const outside = (r: Room) => { let e = outsideMemo.get(r); if (!e) outsideMemo.set(r, (e = outsidePieces(r, d.rooms))); return e; };
  const pieceOf = (roomId: string, o: Opening): Edge | undefined => {
    const r = roomOf(roomId);
    return r && outside(r).find((e) => sameLine(e, o) && e.from <= o.from + 1e-6 && e.to >= o.to - 1e-6);
  };
  // Entrance: a porch on columns for tropical and classic homes, a crisp canopy otherwise.
  const entry = d.openings.find((o) => o.storey === 0 && (o.label === 'Front door' || o.label === 'Main entrance'));
  const ep = entry && pieceOf(entry.roomId, entry);
  if (entry && ep) {
    const porch = house && b.style !== 'modern';
    const reach = porch ? 1.5 : 0.9;
    els.push({
      kind: porch ? 'porch' : 'canopy', storey: 0,
      ...projectFrom({ ...ep, from: entry.from - reach, to: entry.to + reach }, porch ? 2.4 : 1.4, lenOf(entry) + (porch ? 3 : 1.8)),
      heightM: porch ? undefined : entry.headM + 0.25, material: porch ? accent : 'metal-dark', label: porch ? 'Entrance porch' : 'Entrance canopy',
    });
  }
  for (const id of plan.balconies) {
    const r = roomOf(id);
    const e = r && balconyEdges(r, d.rooms, d.blocks, 1.8)[0];
    if (!r || !e) continue;
    const slab = projectFrom(e, house ? 1.5 : 1.2, house ? 4.2 : Math.max(2, lenOf(e) * 0.75));
    els.push({ kind: 'balcony', storey: r.storey, ...slab, material: 'metal-dark', label: `${r.name} balcony` });
  }
  for (const { storey, x, y, w, d: dl } of loggias(d.blocks, d.rooms)) {
    els.push({ kind: 'balcony', storey, x, y, w, d: dl, material: 'metal-dark', label: 'Loggia' });
  }
  if (house || b.type === 'terrace') {
    // A veranda (tropical) or pergola off the living room's garden or side wall, else any ground-floor back wall.
    const pick = (ok: (r: Room) => boolean, sides: Edge['side'][]) => {
      for (const r of d.rooms.filter((x) => x.storey === 0 && ok(x))) {
        const e = outside(r).filter((x) => sides.includes(x.side) && lenOf(x) >= 3)
          .sort((p, q) => sides.indexOf(p.side) - sides.indexOf(q.side) || longestFirst(p, q))[0];
        if (e) return e;
      }
      return undefined;
    };
    const e = pick((r) => LIVING_KINDS.has(r.kind), ['rear', 'left', 'right']) ?? pick((r) => HABITABLE.has(r.kind), ['rear']);
    const outdoor = (edge: Edge, label: string) => (b.style === 'tropical'
      ? { kind: 'veranda' as const, storey: 0, ...projectFrom(edge, 2.4, lenOf(edge)), material: 'timber' as MaterialKey, label }
      : {
        kind: 'pergola' as const, storey: 0, ...projectFrom(edge, 3, Math.min(6, lenOf(edge))), heightM: 2.5,
        material: (b.style === 'classic' ? 'render-white' : 'timber') as MaterialKey, label,
      });
    if (e) els.push(outdoor(e, b.style === 'tropical' ? 'Garden veranda' : 'Garden pergola'));
    // Not on the garden side: a home still gets a terrace off its widest back room.
    if (house && (!e || e.side !== 'rear')) {
      const back = d.rooms.filter((r) => r.storey === 0 && HABITABLE.has(r.kind))
        .flatMap((r) => outside(r).filter((x) => x.side === 'rear' && lenOf(x) >= 3)).sort(longestFirst)[0];
      if (back) els.push(outdoor(back, 'Garden terrace'));
    }
  }
  // A feature wall beside the entrance (modern and commercial), and a louvre screen over a stair window.
  if (entry && ep && (b.style === 'modern' || !house) && b.type !== 'terrace') {
    const h = (blockOf(entry.roomId)?.storeys ?? 1) * d.storeyHeightM;
    const side = entry.from - ep.from > ep.to - entry.to ? { ...ep, to: entry.from - 0.3 } : { ...ep, from: entry.to + 0.3 };
    if (lenOf(side) >= 1.2) {
      els.push({
        kind: 'feature-wall', storey: 0, ...projectFrom(side, 0.12, Math.min(3, lenOf(side))), heightM: r2(h),
        material: house ? 'stone' : accent, label: 'Feature wall',
      });
    }
  }
  // A home's small side windows are grouped behind louvre screens: a composed elevation, not a row of punched holes.
  if (house) {
    const small = d.openings.filter((o) => {
      const r = o.kind === 'window' && o.dir === 'v' && o.external && roomOf(o.roomId);
      return !!r && (WET.has(r.kind) || HIGH_LIT.has(r.kind));
    });
    const groups: { at: number; from: number; to: number; side: Edge['side']; storeys: number }[] = [];
    for (const o of small.sort((p, q) => p.at - q.at || p.from - q.from)) {
      const e = pieceOf(o.roomId, o);
      if (!e || (e.side !== 'left' && e.side !== 'right')) continue;
      // Windows up to 2.4 m apart share a screen while it stays a panel (at most 4.8 m), not a band.
      const g = groups.find((x) => x.side === e.side && Math.abs(x.at - o.at) < 1e-3 && o.from <= x.to + 2.4 && o.to >= x.from - 2.4
        && Math.max(x.to, o.to) - Math.min(x.from, o.from) <= 4.8);
      if (g) { g.from = Math.min(g.from, o.from); g.to = Math.max(g.to, o.to); }
      else groups.push({ at: o.at, from: o.from, to: o.to, side: e.side, storeys: blockOf(o.roomId)?.storeys ?? 1 });
    }
    for (const g of groups.slice(0, 4)) {
      const span = { side: g.side, dir: 'v' as const, at: g.at, from: g.from - 0.45, to: g.to + 0.45 };
      els.push({
        kind: 'screen', storey: 0, ...projectFrom(span, 0.15, lenOf(span)), heightM: r2(g.storeys * d.storeyHeightM),
        material: accent, label: 'Louvre screen',
      });
    }
  }
  const stair = d.rooms.find((r) => r.kind === 'stair' && r.storey === 0 && outside(r).some((e) => lenOf(e) >= 1));
  if (stair && d.storeys > 1 && b.style !== 'classic') {
    const e = [...outside(stair)].sort(longestFirst)[0]!;
    els.push({
      kind: 'screen', storey: 0, ...projectFrom(e, 0.15, Math.min(2.4, lenOf(e))), heightM: r2(d.storeys * d.storeyHeightM),
      material: accent, label: 'Stair screen',
    });
  }
  // No long flat wall: bays of cladding and louvres where nothing else breaks one.
  if (!bends(d.shape)) els.push(...reliefFor({ ...d, elements: els.map((x, i) => ({ id: `t${i}`, ...x })) }, accent));
  // Keep everything on the plot; porches and canopies need 0.9 m, an outdoor room (veranda, pergola) 1.5 m to be usable.
  const W = d.plot.widthM; const Dp = d.plot.depthM;
  const kept = els.map((e) => {
    const x = Math.max(0.2, e.x); const y = Math.max(0.2, e.y);
    return { ...e, x: r2(x), y: r2(y), w: r2(Math.min(W - 0.2, e.x + e.w) - x), d: r2(Math.min(Dp - 0.2, e.y + e.d) - y) };
  }).filter((e) => e.w > 0.05 && e.d > 0.05
    && (['screen', 'feature-wall', 'planter'].includes(e.kind) || Math.min(e.w, e.d) >= (e.kind === 'veranda' || e.kind === 'pergola' ? 1.5 : 0.9)));
  return { elements: kept.map((x, i) => ({ id: `e${i + 1}`, ...x })), finishes };
}
