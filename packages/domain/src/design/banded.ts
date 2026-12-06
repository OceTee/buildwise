/**
 * Plans laid out in bands either side of a hallway: every building that is not a house (one block, or two round a
 * court) and the L-plan bungalow.
 */

import { affinity } from '../adjacency';
import { BUILDING_TYPES, type BuildingType } from '../building';
import { INSTITUTIONAL, prisonHall } from '../institutional';
import { round } from '../num';
import { assemble, finish } from './assemble';
import { arrange, balance, bandLength, ensuiteName, layBand, type Local } from './bands';
import { normaliseBrief, typeOf } from './brief';
import { roundRect } from './geometry';
import { breakRow, pauseItem, programme, programmeFor, type Item } from './programme';
import { siteFrame } from './site';
import type { Block, Design, DesignBrief, DesignConfig, Placed, Plot, Rect, Room, RoomKind } from './types';

interface Variant {
  key: string; name: string; orient: 'across' | 'along'; depth: number; single?: boolean; blurb: string;
  /** Depth of the rear band when it differs from the front (deep halls behind a shallow foyer band). */
  depthRear?: number;
}

/** Proportions tried for a non-house type: its band depths, facing the street and (first pair) running back. */
export function typeVariants(type: BuildingType): Variant[] {
  const info = BUILDING_TYPES[type];
  const sizes = ['Classic', 'Generous', 'Compact', 'Slim'];
  const corridor = info.noCorridor ? '' : info.corridorNames[1].toLowerCase();
  const out: Variant[] = info.bands.map(([f, r], i) => ({
    key: `front-${i}`, name: `${sizes[i] ?? 'Alternative'} street front`, orient: 'across', depth: f || r, depthRear: r, single: f === 0,
    blurb: info.noCorridor
      ? 'The homes stand side by side along the street, each with its own front door, garden behind and stair.'
      : `A long front to the street, with rooms either side of a central ${corridor} and the stair core at one end.`,
  }));
  const [f, r] = info.bands[0] ?? [0, 8];
  // Rooms on one side of the corridor only: the narrowest building, for tight plots.
  if (!info.noCorridor && f === r) {
    out.push({
      key: 'narrow', name: 'Narrow plan', orient: 'along', depth: r, single: true,
      blurb: `One row of rooms along a side ${corridor}, running back from the street: fits narrow plots and gives every room cross-ventilation.`,
    });
  }
  out.push({
    key: 'deep', name: 'Deep plan', orient: 'along', depth: f || r, depthRear: r, single: f === 0,
    blurb: info.noCorridor
      ? 'The homes run back from the street side by side: suits deep plots.'
      : `Runs from the street to the back of the plot, rooms either side of the ${corridor}: suits narrow, deep plots.`,
  });
  return out;
}

/** Types that can be built as two blocks round a court: an estate's two blocks of flats, two rows of terraced houses
 * facing a shared court, a school's two classroom blocks, a clinic's outpatients and wards, two office or hotel wings. */
const TWIN_TYPES: ReadonlySet<BuildingType> = new Set(['terrace', 'apartments', 'office', 'hotel', 'school', 'clinic', 'shops', 'mixed-use']);

/**
 * Two blocks round a shared court (a plan of its own, not a variant): the units shared between two buildings, one
 * behind the other (`depth`) or side by side (`width`), each laid out by the engine on its part of the land with its
 * own entrance, stair and toilets, and the court between them at least 7 m wide.
 */
export function twinPlan(plot: Plot, brief: DesignBrief, cfg: DesignConfig, axis: 'depth' | 'width'): Design | null {
  const info = BUILDING_TYPES[brief.type];
  if (!TWIN_TYPES.has(brief.type) || !info.units || brief.site || brief.region) return null;
  const u = info.units.perFloor ? Math.max(info.units.min, Math.ceil(brief.units / 2)) : Math.ceil(brief.units / 2);
  const u2 = info.units.perFloor ? u : brief.units - u;
  if (u < info.units.min || u2 < info.units.min) return null;
  const { envelope: env, fy0 } = siteFrame(plot, brief, cfg);
  const court = 8;
  const depth = env.y + env.d - fy0;
  const zones: Rect[] = axis === 'depth'
    ? [
      { x: env.x, y: fy0, w: env.w, d: round((depth - court) / 2, 2) },
      { x: env.x, y: round(fy0 + (depth + court) / 2, 2), w: env.w, d: round((depth - court) / 2, 2) },
    ]
    : [
      { x: env.x, y: fy0, w: round((env.w - court) / 2, 2), d: round(depth, 2) },
      { x: round(env.x + (env.w + court) / 2, 2), y: fy0, w: round((env.w - court) / 2, 2), d: round(depth, 2) },
    ];
  if (zones.some((z) => z.w < 8 || z.d < 8)) return null;
  const parts: Design[] = [];
  for (const [i, z] of zones.entries()) {
    const b = normaliseBrief({ ...brief, units: i ? u2 : u, site: z, parking: i ? 0 : brief.parking, features: i ? [] : brief.features });
    const tries = typeVariants(brief.type).map((v) => layout(plot, b, cfg, v))
      .filter((d): d is Design => !!d && d.checks.every((c) => c.status !== 'fail'));
    const best = tries.sort((p, q) => q.review.score - p.review.score)[0]; if (!best) return null;
    parts.push(best);
  }
  const blocks: Block[] = []; const rooms: Room[] = [];
  parts.forEach((d, i) => {
    const tag = i ? 'b' : 'a';
    for (const b of d.blocks.filter((x) => x.kind === 'house')) blocks.push({ ...b, id: `${tag}${b.id}`, name: `${i ? 'Back' : 'Front'} block` });
    for (const r of d.rooms) rooms.push({ ...r, id: `${tag}${r.id}`, block: `${tag}${r.block}` });
  });
  const name = axis === 'depth' ? 'Two blocks round a court' : 'Two blocks side by side';
  const blurb = axis === 'depth'
    ? 'Two buildings, one behind the other, round a shared court: each with its own entrance, stair and toilets.'
    : 'Two buildings side by side with a court between them, each with its own entrance, stair and toilets.';
  const d = assemble(plot, brief, cfg, env, blocks, rooms,
    { id: `${brief.type}-twin-${axis}-${brief.storeys}s-${brief.units}u`, name, blurb, typology: 'core', edits: 0 });
  return d.checks.some((c) => c.status === 'fail') ? null : d;
}

export function layout(plot: Plot, brief: DesignBrief, cfg: DesignConfig, v: Variant): Design | null {
  const { envelope, fy0 } = siteFrame(plot, brief, cfg);
  if (envelope.w < 4 || envelope.d < 6) return null;
  const across = v.orient === 'across';
  // The layout frame: a along the bands, b across them.
  const A0 = across ? envelope.x : fy0;
  const AL = across ? envelope.w : envelope.y + envelope.d - fy0;
  const B0 = across ? fy0 : envelope.x;
  const BL = across ? envelope.y + envelope.d - fy0 : envelope.w;

  const P = programmeFor(cfg, brief);
  if (!P.floors.length) return null;
  const corr = P.noCorridor ? 0 : P.corridorM;
  const ens = cfg.rooms.ensuite.minDimM;
  const masterStack = Math.max(0, ...P.floors.flatMap((f) => [...f.front, ...f.rear]).filter((i) => i.withEnsuite).map((i) => i.minDim + ens));
  const stairRun = brief.storeys >= 2 ? cfg.stair.minRunM : 0;
  const Df = round(Math.max(cfg.minBandM, v.depth), 2);
  const Dr = round(Math.max(cfg.minBandM, v.depthRear ?? v.depth, stairRun, masterStack), 2);
  // A single row puts every room in one band beside the hallway (a terrace keeps its own order: no hallway at all).
  const fl = v.single
    ? P.floors.map((f) => {
      const all = [...f.front, ...f.rear];
      const core = (i: Item) => (i.kind === 'stair' && i.name !== 'Escape stair') || i.kind === 'lift';
      const escape = (i: Item) => i.kind === 'stair' && i.name === 'Escape stair';
      return { front: [] as Item[], rear: P.noCorridor ? all : [...all.filter(core), ...all.filter((i) => !core(i) && !escape(i)), ...all.filter(escape)] };
    })
    : P.floors.map((f) => balance(f, Df, Dr));
  // Plan each band so neighbours work together (not for a terrace, whose houses and stairs alternate on purpose).
  if (!P.noCorridor) fl.forEach((f) => { f.front = arrange(f.front); f.rear = arrange(f.rear); });
  // Never a prison: no more than a few equal rooms in a row, and a long corridor opens into a lounge lit from the front.
  const pause = P.pause;
  if (pause) fl.forEach((f) => {
    f.rear = breakRow(cfg, f.rear, pause, v.single);
    if (!v.single) f.front = breakRow(cfg, f.front, pause, true);
  });
  const length = () => round(Math.max(...fl.flatMap((f) => [bandLength(f.front, Df), bandLength(f.rear, Dr)])), 2);
  if (pause && corr) for (let guard = 0; guard < 4 * fl.length; guard++) {
    const L = length(); if (L <= INSTITUTIONAL.hallM) break;
    const cut = fl.some((f) => {
      // The lounge goes where the longest stretch of corridor, as laid out, is nearest its middle.
      const main = v.single || f.front.length < 2 ? f.rear : f.front;
      const lay = (xs: Item[]) => layBand(xs, { a: 0, b: 0, la: L, lb: xs === f.rear ? Dr : Df }, 'start', cfg, P.filler);
      const laid = lay(main);
      const stops = laid.filter((x) => x.item.name === pause).map((x) => [x.r.a, x.r.a + x.r.la] as const);
      const runs = [0, ...stops.map((x) => x[1])].map((from, k) => [from, k < stops.length ? stops[k]![0] : L] as const)
        .sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]));
      const [from, to] = runs[0]!; const other = main === f.rear ? f.front : f.rear;
      const along = [
        ...laid.filter((x) => x.r.a >= from - 0.1 && x.r.a < to),
        ...(other.length ? lay(other) : []).filter((x) => x.r.a + x.r.la > from && x.r.a < to),
      ];
      if (!prisonHall(to - from, along.map((x) => x.item.kind))) return false;
      const at = laid.map((x) => ({ k: main.indexOf(x.item), off: Math.abs(x.r.a - (from + to) / 2) }))
        .filter((x) => x.k > 0 && main[x.k]!.name !== pause && main[x.k - 1]!.name !== pause).sort((p, q) => p.off - q.off)[0];
      if (!at) return false;
      main.splice(at.k, 0, pauseItem(cfg, pause, true)); return true;
    });
    if (!cut) break;
  }
  // The building is as long as its longest band needs: sized to the programme, not stretched to the plot.
  const L = length();
  const Dt = round((v.single ? 0 : Df) + corr + Dr, 2);
  if (L > AL + 1e-6 || Dt > BL + 1e-6) return null;
  const a0 = round(A0, 2), b0 = round(B0, 2);
  const toPlan = (r: Local): Rect => (across ? { x: r.a, y: r.b, w: r.la, d: r.lb } : { x: r.b, y: r.a, w: r.lb, d: r.la });
  const box = roundRect(toPlan({ a: a0, b: b0, la: L, lb: Dt }));
  const block: Block = { id: 'b1', name: typeOf(brief).label, kind: 'house', storeys: fl.length, ...box, ridge: box.w >= box.d ? 'x' : 'y' };

  const rooms: Placed[] = [];
  const place = (kind: RoomKind, name: string, storey: number, r: Local) =>
    rooms.push({ kind, name, storey, block: block.id, ...roundRect(toPlan(r)) });
  fl.forEach((f, s) => {
    let b = b0; const open: [number, number][] = [];
    if (!v.single) {
      for (const x of layBand(f.front, { a: a0, b, la: L, lb: Df }, 'end', cfg, P.filler)) {
        if (corr && x.item.name === pause) { open.push([x.r.a, x.r.la]); place('lobby', x.item.name, s, { ...x.r, lb: round(Df + corr, 3) }); }
        else place(x.item.kind, x.item.name, s, x.r);
      }
      b = round(b + Df, 3);
    }
    const rear = layBand(f.rear, { a: a0, b: round(b + corr, 3), la: L, lb: Dr }, 'start', cfg, P.filler);
    if (corr) for (const x of rear) if (x.item.name === pause) open.push([x.r.a, x.r.la]);
    if (corr) {
      let at = a0;
      const hall = (to: number) => { if (to - at > 0.3) place('corridor', P.corridorNames[s === 0 ? 0 : 1], s, { a: at, b, la: round(to - at, 3), lb: corr }); };
      for (const [x, w] of open.sort((p, q) => p[0] - q[0])) { hall(x); at = round(x + w, 3); }
      hall(round(a0 + L, 3));
      b = round(b + corr, 3);
    }
    for (const x of rear) {
      if (corr && x.item.name === pause) {
        place('lobby', x.item.name, s, { ...x.r, b: round(x.r.b - corr, 3), lb: round(x.r.lb + corr, 3) });
        continue;
      }
      place(x.item.kind, x.item.name, s, x.r);
      if (x.ensuite) place('ensuite', ensuiteName(x.item), s, x.ensuite);
    }
  });
  const typology: Design['typology'] = P.noCorridor ? 'row' : 'core';
  return finish(plot, brief, cfg, envelope, { key: v.key, name: v.name, blurb: v.blurb, typology }, [block], rooms);
}

/**
 * L-plan bungalows: a living wing across the front (living, dining, kitchen) and a bedroom wing running back
 * along one side, its hallway opening off the living room. Bedrooms stay away from guests and the street.
 */
export function lPlan(plot: Plot, brief: DesignBrief, cfg: DesignConfig): Design | null {
  if (brief.storeys !== 1) return null;
  const { envelope, fy0 } = siteFrame(plot, brief, cfg);
  if (envelope.w < 9 || envelope.d < 10) return null;
  const c = cfg.corridorM;
  const masterStack = brief.ensuite ? cfg.rooms.master.minDimM + cfg.rooms.ensuite.minDimM : 0;
  const depth = 4.2;
  const Dp = round(Math.max(cfg.minBandM, depth), 2);
  const D = round(Math.max(cfg.minBandM, depth, masterStack), 2);
  const [prog] = programme(cfg, brief);
  const wc = prog!.front.filter((i) => i.kind === 'wc');
  // The living room must reach past the bedroom wing's hallway so the hallway opens off it.
  const reach = round(D + c + 0.3, 2);
  const pub = prog!.front.filter((i) => i.kind !== 'wc')
    .map((i) => (i.kind === 'living' || i.kind === 'living-kitchen' ? { ...i, minDim: Math.max(i.minDim, reach) } : i));
  // The master goes to the far end of the bedroom wing: the quietest spot, with the wing's back wall for light.
  const priv = [...wc, ...prog!.rear.filter((i) => i.kind !== 'master'), ...prog!.rear.filter((i) => i.kind === 'master')];
  const bands0 = balance({ front: priv, rear: [] }, D, D);
  const atStart = pub[0]?.kind;
  // A WC that would have to sit against the living rooms (its band has nowhere else for it) moves to the other band.
  if (atStart && affinity(atStart, 'wc') < 0 && bands0.front.filter((i) => !i.withEnsuite).length < 2) {
    const wcs = bands0.front.filter((i) => i.kind === 'wc');
    bands0.front = bands0.front.filter((i) => i.kind !== 'wc'); bands0.rear = [...bands0.rear, ...wcs];
  }
  const bands = { front: arrange(bands0.front, atStart), rear: arrange(bands0.rear, atStart) };
  const Lb = round(Math.max(bandLength(bands.front, D), bandLength(bands.rear, D)), 2);
  const Wb = round(2 * D + c, 2);
  // The living wing runs at least a room's width past the bedroom wing, or it would just be a rectangle.
  const Lp = round(Math.max(bandLength(pub, Dp), Wb + cfg.rooms.bedroom.minDimM), 2);
  if (Lp > envelope.w + 1e-6 || Dp + Lb > envelope.y + envelope.d - fy0 + 1e-6) return null;

  const x0 = envelope.x;
  const wing = (id: string, name: string, r: Rect, ridge: Block['ridge']): Block => ({ id, name, kind: 'house', storeys: 1, ...roundRect(r), ridge });
  const pubBlock = wing('b1', 'Living wing', { x: x0, y: fy0, w: Lp, d: Dp }, 'x');
  const bedBlock = wing('b2', 'Bedroom wing', { x: x0, y: fy0 + Dp, w: Wb, d: Lb }, 'y');
  const rooms: Placed[] = [];
  for (const x of layBand(pub, { a: x0, b: fy0, la: Lp, lb: Dp }, 'end', cfg)) {
    rooms.push({ kind: x.item.kind, name: x.item.name, storey: 0, block: pubBlock.id, ...roundRect({ x: x.r.a, y: x.r.b, w: x.r.la, d: x.r.lb }) });
  }
  // Bedroom wing in its own frame: a runs back into the plot (y), b across it (x).
  const along = (r: Local): Rect => roundRect({ x: r.b, y: r.a, w: r.lb, d: r.la });
  const y1 = round(fy0 + Dp, 3);
  const putBand = (items: Item[], b: number, side: 'start' | 'end') => {
    for (const x of layBand(items, { a: y1, b, la: Lb, lb: D }, side, cfg)) {
      rooms.push({ kind: x.item.kind, name: x.item.name, storey: 0, block: bedBlock.id, ...along(x.r) });
      if (x.ensuite) rooms.push({ kind: 'ensuite', name: ensuiteName(x.item), storey: 0, block: bedBlock.id, ...along(x.ensuite) });
    }
  };
  putBand(bands.front, x0, 'end');
  rooms.push({ kind: 'corridor', name: 'Hallway', storey: 0, block: bedBlock.id, ...roundRect({ x: x0 + D, y: y1, w: c, d: Lb }) });
  putBand(bands.rear, round(x0 + D + c, 3), 'start');
  const blurb = 'Living rooms across the front and the bedrooms in their own wing behind, around a private garden.';
  return finish(plot, brief, cfg, envelope, { key: 'l-plan', name: 'L-plan', typology: 'l-plan', blurb }, [pubBlock, bedBlock], rooms);
}
