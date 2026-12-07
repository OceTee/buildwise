/** Architecture beyond the rooms, by style and type: glazing, balconies, loggias, porches, screens and finishes. */

import { isHouse } from '../building';
import { reliefFor } from '../institutional';
import { round } from '../num';
import { bends } from '../shape';
import { longestFirst, outsidePieces, shared, type Edge } from './geometry';
import { HIGH_LIT, LIVING_KINDS } from './openings';
import {
  HABITABLE, WET, type ArchElement, type Block, type BlockFinish, type Design, type DesignBrief, type Glazing, type MaterialKey, type Opening,
  type Rect, type Room,
} from './types';

/** A loggia: a covered terrace on an upper floor, inside its block. */
export interface Loggia extends Rect { storey: number; block: string }

/**
 * Loggias: the parts of a house block's upper floors that no room covers (over a ground-floor projection, the room
 * upstairs steps back). Each is one clean rectangle at least 0.9 m deep, floored by the block's slab and covered by its
 * roof; anything else uncovered is not a loggia.
 */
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
        const y0 = Math.max(0, cell(r.y - b.y)); const y1 = Math.min(ny, cell(r.y + r.d - b.y));
        for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) grid[j * nx + i] = 1;
      }
      let i0 = nx, i1 = -1, j0 = ny, j1 = -1, gaps = 0;
      // The uncovered cells, and the box round them: a loggia only when they fill it.
      for (let k = 0; k < grid.length; k++) {
        if (grid[k]) continue;
        gaps++; const i = k % nx; const j = Math.floor(k / nx);
        i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
      }
      if (!gaps || gaps !== (i1 - i0 + 1) * (j1 - j0 + 1)) continue;
      const r = {
        x: round(b.x + i0 * step, 2), y: round(b.y + j0 * step, 2), w: round((i1 - i0 + 1) * step, 2), d: round((j1 - j0 + 1) * step, 2),
      };
      if (Math.min(r.w, r.d) >= 0.9 && r.w * r.d >= 2) out.push({ storey: s, block: b.id, ...r });
    }
  }
  return out;
}

/**
 * A room's front and back outside walls with nothing lower built in front of them: a balcony there stands over open
 * ground, not over a roof.
 */
function balconyEdges(r: Room, rooms: Room[], blocks: Block[], least: number): Edge[] {
  const roofBelow = (e: Edge) => blocks.some((b) => {
    if (b.storeys > r.storey) return false;
    const y0 = e.side === 'front' ? e.at - 2.1 : e.at - 0.05, y1 = e.side === 'front' ? e.at + 0.05 : e.at + 2.1;
    return Math.min(b.y + b.d, y1) - Math.max(b.y, y0) > 0.1 && Math.min(b.x + b.w + 0.7, e.to) - Math.max(b.x - 0.7, e.from) > 0.1;
  });
  return outsidePieces(r, rooms)
    .filter((e) => (e.side === 'front' || e.side === 'rear') && e.to - e.from >= least && !roofBelow(e))
    .sort(longestFirst);
}

/** Which rooms get generous glazing, and which get a balcony, before the windows are placed. */
export function architecturePlan(
  rooms: Room[], brief: DesignBrief, blocks: Block[] = [],
): { glazing: Map<string, Glazing>; balconies: Set<string> } {
  const glazing = new Map<string, Glazing>();
  const balconies = new Set<string>();
  // A habitable room opening onto a loggia gets full-height glass to it, and needs no balcony of its own (a wardrobe or
  // bathroom beside it keeps its ordinary window).
  const onLoggia = new Set<string>();
  for (const l of loggias(blocks, rooms)) {
    for (const r of rooms) {
      const e = r.storey === l.storey ? shared(r, l) : null;
      if (!e || e.to - e.from < 1.2) continue;
      onLoggia.add(r.id);
      if (HABITABLE.has(r.kind)) glazing.set(r.id, 'full-height');
    }
  }
  const house = isHouse(brief.type) || brief.type === 'terrace';
  const outer = (r: Room) => balconyEdges(r, rooms, blocks, 2.4);
  for (const r of rooms) {
    if (r.storey === 0 && LIVING_KINDS.has(r.kind)) glazing.set(r.id, brief.style === 'classic' ? 'large' : 'full-height');
    if (r.storey === 0 && r.kind === 'shop') glazing.set(r.id, 'full-height');
    if (['open-office', 'classroom', 'restaurant', 'lobby', 'meeting'].includes(r.kind)) glazing.set(r.id, 'large');
  }
  const upper = rooms.filter((r) => r.storey > 0 && outer(r).length && !onLoggia.has(r.id));
  // Homes: the master suite and an upstairs lounge first; when neither has a front or back wall, a bedroom does.
  const wants = house
    ? [...upper.filter((r) => r.kind === 'master' || r.kind === 'lounge'), ...upper.filter((r) => r.kind === 'bedroom')].slice(0, 2)
    : upper.filter((r) => r.kind === 'flat' || r.kind === 'guest-room' || r.kind === 'ward').slice(0, 80);
  for (const r of wants) { balconies.add(r.id); glazing.set(r.id, 'full-height'); }
  return { glazing, balconies };
}

export function defaultFinishes(blocks: Block[], brief: DesignBrief): BlockFinish[] {
  const commercial = !isHouse(brief.type) && brief.type !== 'terrace' && brief.type !== 'apartments';
  const by: Record<DesignBrief['style'], Omit<BlockFinish, 'block'>> = commercial
    ? {
      modern: { walls: 'render-grey', base: 'concrete', accent: 'metal-dark' },
      tropical: { walls: 'render-white', base: 'stone', accent: 'timber' },
      classic: { walls: 'render-cream', base: 'stone', accent: 'render-white' },
    }
    : {
      modern: { walls: 'render-white', base: 'render-charcoal', accent: 'timber' },
      tropical: { walls: 'render-white', base: 'stone', accent: 'timber' },
      classic: { walls: 'render-cream', base: 'stone', accent: 'render-white' },
    };
  // A house's living wing or pavilion is clad differently from the main house, so its volumes read as distinct.
  const wing: Record<DesignBrief['style'], MaterialKey> = { modern: 'stone', tropical: 'render-sand', classic: 'stone' };
  const livingWing = (b: Block) => isHouse(brief.type) && /^Living (wing|pavilion)$/.test(b.name);
  return blocks.map((b) => ({
    block: b.id, ...by[brief.style],
    ...(livingWing(b) ? { walls: wing[brief.style], base: brief.style === 'modern' ? 'render-charcoal' : 'stone' } : {}),
  }));
}

/** A rectangle projecting `depth` metres out from an outside edge (centred along it, `width` long). */
function projectFrom(e: Edge, depth: number, width: number): Rect {
  const len = e.to - e.from; const w = Math.min(width, len); const a = round(e.from + (len - w) / 2, 2);
  switch (e.side) {
    case 'front': return { x: a, y: round(e.at - depth, 2), w, d: depth };
    case 'rear': return { x: a, y: round(e.at, 2), w, d: depth };
    case 'left': return { x: round(e.at - depth, 2), y: a, w: depth, d: w };
    default: return { x: round(e.at, 2), y: a, w: depth, d: w };
  }
}

/** Porch or canopy at the entrance, balconies, a veranda or pergola to the garden, a feature wall and finishes. */
export function defaultArchitecture(
  d: Design, plan: { balconies: Set<string> },
): { elements: ArchElement[]; finishes: BlockFinish[] } {
  const b = d.brief; const house = isHouse(b.type);
  const finishes = defaultFinishes(d.blocks, b);
  const accent = finishes[0]?.accent ?? 'timber';
  const els: Omit<ArchElement, 'id'>[] = [];
  const pieceOf = (roomId: string, o: Opening): Edge | undefined => {
    const r = d.rooms.find((x) => x.id === roomId);
    return r ? outsidePieces(r, d.rooms)
      .find((e) => e.dir === o.dir && Math.abs(e.at - o.at) < 1e-6 && e.from <= o.from + 1e-6 && e.to >= o.to - 1e-6) : undefined;
  };
  // Entrance: a porch on columns for tropical and classic homes, a crisp canopy otherwise.
  const entry = d.openings.find((o) => o.storey === 0 && (o.label === 'Front door' || o.label === 'Main entrance'));
  const ep = entry ? pieceOf(entry.roomId, entry) : undefined;
  if (entry && ep) {
    const porch = house && b.style !== 'modern';
    const reach = porch ? 1.5 : 0.9;
    const along = { ...ep, from: entry.from - reach, to: entry.to + reach };
    els.push({
      kind: porch ? 'porch' : 'canopy', storey: 0, ...projectFrom(along, porch ? 2.4 : 1.4, (entry.to - entry.from) + (porch ? 3 : 1.8)),
      heightM: porch ? undefined : entry.headM + 0.25, material: porch ? accent : 'metal-dark', label: porch ? 'Entrance porch' : 'Entrance canopy',
    });
  }
  // Balconies off upper rooms (cantilevered slabs with a rail).
  for (const id of plan.balconies) {
    const r = d.rooms.find((x) => x.id === id);
    if (!r) continue;
    const e = balconyEdges(r, d.rooms, d.blocks, 1.8)[0];
    if (!e) continue;
    const slab = projectFrom(e, house ? 1.5 : 1.2, house ? 4.2 : Math.max(2, (e.to - e.from) * 0.75));
    els.push({ kind: 'balcony', storey: r.storey, ...slab, material: 'metal-dark', label: `${r.name} balcony` });
  }
  // Loggias: covered terraces upstairs over a projecting wing, railed on their open sides.
  for (const l of loggias(d.blocks, d.rooms)) {
    els.push({ kind: 'balcony', storey: l.storey, x: l.x, y: l.y, w: l.w, d: l.d, material: 'metal-dark', label: 'Loggia' });
  }
  // The garden side of the main living room: a veranda (tropical), else a pergola.
  if (house || b.type === 'terrace') {
    // The living room's garden or side wall, else any ground-floor room's back wall.
    const pick = (ok: (r: Room) => boolean, sides: Edge['side'][]) => {
      for (const r of d.rooms.filter((x) => x.storey === 0 && ok(x))) {
        const e = outsidePieces(r, d.rooms).filter((x) => sides.includes(x.side) && x.to - x.from >= 3)
          .sort((p, q) => sides.indexOf(p.side) - sides.indexOf(q.side) || longestFirst(p, q))[0];
        if (e) return e;
      }
      return undefined;
    };
    const e = pick((r) => LIVING_KINDS.has(r.kind), ['rear', 'left', 'right']) ?? pick((r) => HABITABLE.has(r.kind), ['rear']);
    const outdoor = (edge: Edge, label: string) => (b.style === 'tropical'
      ? { kind: 'veranda' as const, storey: 0, ...projectFrom(edge, 2.4, edge.to - edge.from), material: 'timber' as MaterialKey, label }
      : {
        kind: 'pergola' as const, storey: 0, ...projectFrom(edge, 3, Math.min(6, edge.to - edge.from)), heightM: 2.5,
        material: (b.style === 'classic' ? 'render-white' : 'timber') as MaterialKey, label,
      });
    if (e) els.push(outdoor(e, b.style === 'tropical' ? 'Garden veranda' : 'Garden pergola'));
    // When that outdoor room is not on the garden side (a living room at the front), the back of a home gets a
    // terrace too, off its widest ground-floor back room, so the garden elevation has an outdoor room.
    if (house && (!e || e.side !== 'rear')) {
      const back = d.rooms.filter((r) => r.storey === 0 && HABITABLE.has(r.kind))
        .flatMap((r) => outsidePieces(r, d.rooms).filter((x) => x.side === 'rear' && x.to - x.from >= 3))
        .sort(longestFirst)[0];
      if (back) els.push(outdoor(back, 'Garden terrace'));
    }
  }
  // A feature wall beside the entrance (modern and commercial), and a louvre screen over a stair window.
  if (ep && (b.style === 'modern' || !house) && b.type !== 'terrace') {
    const block = d.blocks.find((x) => x.id === d.rooms.find((r) => r.id === entry!.roomId)?.block);
    const h = (block?.storeys ?? 1) * d.storeyHeightM;
    const side = entry!.from - ep.from > ep.to - entry!.to ? { ...ep, to: entry!.from - 0.3 } : { ...ep, from: entry!.to + 0.3 };
    if (side.to - side.from >= 1.2) {
      els.push({
        kind: 'feature-wall', storey: 0, ...projectFrom(side, 0.12, Math.min(3, side.to - side.from)), heightM: round(h, 2),
        material: house ? 'stone' : accent, label: 'Feature wall',
      });
    }
  }
  // Side walls of a home: the small windows of bathrooms, WCs, stores and wardrobes are grouped behind full-height
  // louvre screens, so a long side reads as a composed elevation (shade and privacy too), not a row of punched holes.
  if (house) {
    const small = d.openings.filter((o) => o.kind === 'window' && o.dir === 'v' && o.external
      && (() => { const r = d.rooms.find((x) => x.id === o.roomId); return !!r && (WET.has(r.kind) || HIGH_LIT.has(r.kind)); })());
    const groups: { at: number; from: number; to: number; side: Edge['side']; storeys: number }[] = [];
    for (const o of [...small].sort((p, q) => p.at - q.at || p.from - q.from)) {
      const e = pieceOf(o.roomId, o);
      if (!e || (e.side !== 'left' && e.side !== 'right')) continue;
      const blk = d.blocks.find((k) => k.id === d.rooms.find((r) => r.id === o.roomId)?.block);
      // Windows up to 2.4 m apart share a screen, as long as it stays a panel (at most 4.8 m of windows) and not a band.
      const g = groups.find((x) => x.side === e.side && Math.abs(x.at - o.at) < 1e-3 && o.from <= x.to + 2.4 && o.to >= x.from - 2.4
        && Math.max(x.to, o.to) - Math.min(x.from, o.from) <= 4.8);
      if (g) { g.from = Math.min(g.from, o.from); g.to = Math.max(g.to, o.to); }
      else groups.push({ at: o.at, from: o.from, to: o.to, side: e.side, storeys: blk?.storeys ?? 1 });
    }
    for (const g of groups.slice(0, 4)) {
      const span = { side: g.side, dir: 'v' as const, at: g.at, from: g.from - 0.45, to: g.to + 0.45 };
      els.push({
        kind: 'screen', storey: 0, ...projectFrom(span, 0.15, span.to - span.from), heightM: round(g.storeys * d.storeyHeightM, 2),
        material: accent, label: 'Louvre screen',
      });
    }
  }
  const stair = d.rooms.find((r) => r.kind === 'stair' && r.storey === 0 && outsidePieces(r, d.rooms).some((e) => e.to - e.from >= 1));
  if (stair && d.storeys > 1 && b.style !== 'classic') {
    const e = outsidePieces(stair, d.rooms).sort(longestFirst)[0]!;
    els.push({
      kind: 'screen', storey: 0, ...projectFrom(e, 0.15, Math.min(2.4, e.to - e.from)), heightM: round(d.storeys * d.storeyHeightM, 2),
      material: accent, label: 'Stair screen',
    });
  }
  // No long flat wall: bays of cladding and louvres where nothing else breaks one.
  if (!bends(d.shape)) els.push(...reliefFor({ ...d, elements: els.map((x, i) => ({ id: `t${i}`, ...x })) }, accent));
  // Keep everything on the plot; an outdoor room clipped too shallow to use is left out.
  const W = d.plot.widthM; const Dp = d.plot.depthM;
  const clipped = els.map((e) => {
    const x = Math.max(0.2, e.x); const y = Math.max(0.2, e.y);
    const x2 = Math.min(W - 0.2, e.x + e.w); const y2 = Math.min(Dp - 0.2, e.y + e.d);
    return { ...e, x: round(x, 2), y: round(y, 2), w: round(x2 - x, 2), d: round(y2 - y, 2) };
  });
  // Porches and canopies need 0.9 m; an outdoor room (veranda, pergola, terrace) at least 1.5 m to be usable.
  const usable = (e: Omit<ArchElement, 'id'>) => ['screen', 'feature-wall', 'planter'].includes(e.kind)
    || Math.min(e.w, e.d) >= (e.kind === 'veranda' || e.kind === 'pergola' ? 1.5 : 0.9);
  const kept = clipped.filter((e) => e.w > 0.05 && e.d > 0.05 && usable(e));
  return { elements: kept.map((x, i) => ({ id: `e${i + 1}`, ...x })), finishes };
}
