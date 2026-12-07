/** Plans in bands either side of a hallway: every building that is not a house (one block, or two round a court) and the L-plan bungalow. */

import { affinity } from '../adjacency';
import { BUILDING_TYPES, type BuildingType } from '../building';
import { INSTITUTIONAL, prisonHall } from '../institutional';
import { r2, r3 } from '../num';
import { houseBlocks } from '../geom';
import { assemble, finish } from './assemble';
import { arrange, balance, bandLength, ensuiteName, layBand, type Local } from './bands';
import { normaliseBrief, typeOf } from './brief';
import { roundRect } from './geometry';
import { breakRow, pauseItem, programme, programmeFor, type Item } from './programme';
import { siteFrame } from './site';
import type { Block, Design, DesignBrief, DesignConfig, Placed, Plot, Rect, RoomKind } from './types';

interface Variant {
  key: string; name: string; orient: 'across' | 'along'; depth: number; single?: boolean; blurb: string;
  /** Depth of the rear band when it differs. */
  depthRear?: number;
}

/** Proportions tried for a non-house type: its band depths facing the street, and running back. */
export function typeVariants(type: BuildingType): Variant[] {
  const info = BUILDING_TYPES[type];
  const sizes = ['Classic', 'Generous', 'Compact', 'Slim'];
  const corridor = info.noCorridor ? '' : info.corridorNames[1].toLowerCase();
  const [f, r] = info.bands[0] ?? [0, 8];
  return [
    ...info.bands.map(([f, r], i): Variant => ({
      key: `front-${i}`, name: `${sizes[i] ?? 'Alternative'} street front`, orient: 'across', depth: f || r, depthRear: r, single: f === 0,
      blurb: info.noCorridor
        ? 'The homes stand side by side along the street, each with its own front door, garden behind and stair.'
        : `A long front to the street, with rooms either side of a central ${corridor} and the stair core at one end.`,
    })),
    ...(!info.noCorridor && f === r ? [{
      key: 'narrow', name: 'Narrow plan', orient: 'along', depth: r, single: true,
      blurb: `One row of rooms along a side ${corridor}, running back from the street: fits narrow plots and gives every room cross-ventilation.`,
    } as const] : []),
    {
      key: 'deep', name: 'Deep plan', orient: 'along', depth: f || r, depthRear: r, single: f === 0,
      blurb: info.noCorridor
        ? 'The homes run back from the street side by side: suits deep plots.'
        : `Runs from the street to the back of the plot, rooms either side of the ${corridor}: suits narrow, deep plots.`,
    },
  ];
}

const TWIN_TYPES: ReadonlySet<BuildingType> = new Set(['terrace', 'apartments', 'office', 'hotel', 'school', 'clinic', 'shops', 'mixed-use']);

/** Two blocks round a shared court, one behind the other (`depth`) or side by side, each laid out on its part of the land. */
export function twinPlan(plot: Plot, brief: DesignBrief, cfg: DesignConfig, axis: 'depth' | 'width'): Design | null {
  const info = BUILDING_TYPES[brief.type];
  if (!TWIN_TYPES.has(brief.type) || !info.units || brief.site || brief.region) return null;
  const { perFloor, min } = info.units;
  const u = perFloor ? Math.max(min, Math.ceil(brief.units / 2)) : Math.ceil(brief.units / 2);
  const u2 = perFloor ? u : brief.units - u;
  if (u < min || u2 < min) return null;
  const { envelope: env, fy0 } = siteFrame(plot, brief, cfg);
  const court = 8;
  const depth = env.y + env.d - fy0;
  const zones: Rect[] = [0, 1].map((i) => (axis === 'depth'
    ? { x: env.x, y: i ? r2(fy0 + (depth + court) / 2) : fy0, w: env.w, d: r2((depth - court) / 2) }
    : { x: i ? r2(env.x + (env.w + court) / 2) : env.x, y: fy0, w: r2((env.w - court) / 2), d: r2(depth) }));
  if (zones.some((z) => z.w < 8 || z.d < 8)) return null;
  const parts: Design[] = [];
  for (const [i, z] of zones.entries()) {
    const b = normaliseBrief({ ...brief, units: i ? u2 : u, site: z, parking: i ? 0 : brief.parking, features: i ? [] : brief.features });
    const tries = typeVariants(brief.type).map((v) => layout(plot, b, cfg, v))
      .filter((d): d is Design => !!d && d.checks.every((c) => c.status !== 'fail'));
    const best = tries.sort((p, q) => q.review.score - p.review.score)[0]; if (!best) return null;
    parts.push(best);
  }
  const tag = (i: number) => (i ? 'b' : 'a');
  const blocks = parts.flatMap((d, i) => houseBlocks(d).map((b) => ({ ...b, id: `${tag(i)}${b.id}`, name: `${i ? 'Back' : 'Front'} block` })));
  const rooms = parts.flatMap((d, i) => d.rooms.map((r) => ({ ...r, id: `${tag(i)}${r.id}`, block: `${tag(i)}${r.block}` })));
  const deep = axis === 'depth';
  const d = assemble(plot, brief, cfg, env, blocks, rooms, {
    id: `${brief.type}-twin-${axis}-${brief.storeys}s-${brief.units}u`, name: deep ? 'Two blocks round a court' : 'Two blocks side by side',
    blurb: deep
      ? 'Two buildings, one behind the other, round a shared court: each with its own entrance, stair and toilets.'
      : 'Two buildings side by side with a court between them, each with its own entrance, stair and toilets.',
    typology: 'core', edits: 0,
  });
  return d.checks.some((c) => c.status === 'fail') ? null : d;
}

export function layout(plot: Plot, brief: DesignBrief, cfg: DesignConfig, v: Variant): Design | null {
  const { envelope, fy0 } = siteFrame(plot, brief, cfg);
  if (envelope.w < 4 || envelope.d < 6) return null;
  const across = v.orient === 'across';
  const deep = envelope.y + envelope.d - fy0;
  const [A0, AL, B0, BL] = across ? [envelope.x, envelope.w, fy0, deep] : [fy0, deep, envelope.x, envelope.w];

  const P = programmeFor(cfg, brief);
  if (!P.floors.length) return null;
  const corr = P.noCorridor ? 0 : P.corridorM;
  const masterStack = Math.max(0, ...P.floors.flatMap((f) => [...f.front, ...f.rear]).filter((i) => i.withEnsuite)
    .map((i) => i.minDim + cfg.rooms.ensuite.minDimM));
  const Df = r2(Math.max(cfg.minBandM, v.depth));
  const Dr = r2(Math.max(cfg.minBandM, v.depthRear ?? v.depth, brief.storeys >= 2 ? cfg.stair.minRunM : 0, masterStack));
  // A single row: every room in one band beside the hallway (a terrace keeps its own order).
  const fl = v.single
    ? P.floors.map((f) => {
      const all = [...f.front, ...f.rear];
      const core = (i: Item) => (i.kind === 'stair' && i.name !== 'Escape stair') || i.kind === 'lift';
      const escape = (i: Item) => i.kind === 'stair' && i.name === 'Escape stair';
      return { front: [] as Item[], rear: P.noCorridor ? all : [...all.filter(core), ...all.filter((i) => !core(i) && !escape(i)), ...all.filter(escape)] };
    })
    : P.floors.map((f) => balance(f, Df, Dr));
  // Not for a terrace, whose houses and stairs alternate on purpose.
  if (!P.noCorridor) fl.forEach((f) => { f.front = arrange(f.front); f.rear = arrange(f.rear); });
  // Never a prison: a long corridor opens into a lounge lit from the front.
  const pause = P.pause;
  if (pause) fl.forEach((f) => {
    f.rear = breakRow(cfg, f.rear, pause, v.single);
    if (!v.single) f.front = breakRow(cfg, f.front, pause, true);
  });
  const length = () => r2(Math.max(...fl.flatMap((f) => [bandLength(f.front, Df), bandLength(f.rear, Dr)])));
  if (pause && corr) for (let guard = 0; guard < 4 * fl.length; guard++) {
    const L = length(); if (L <= INSTITUTIONAL.hallM) break;
    const cut = fl.some((f) => {
      // The lounge goes nearest the middle of the longest stretch of corridor.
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
  const L = length();
  const Dt = r2((v.single ? 0 : Df) + corr + Dr);
  if (L > AL + 1e-6 || Dt > BL + 1e-6) return null;
  const a0 = r2(A0), b0 = r2(B0);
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
        if (corr && x.item.name === pause) { open.push([x.r.a, x.r.la]); place('lobby', x.item.name, s, { ...x.r, lb: r3(Df + corr) }); }
        else place(x.item.kind, x.item.name, s, x.r);
      }
      b = r3(b + Df);
    }
    const rear = layBand(f.rear, { a: a0, b: r3(b + corr), la: L, lb: Dr }, 'start', cfg, P.filler);
    if (corr) {
      for (const x of rear) if (x.item.name === pause) open.push([x.r.a, x.r.la]);
      let at = a0;
      const hall = (to: number) => { if (to - at > 0.3) place('corridor', P.corridorNames[s ? 1 : 0], s, { a: at, b, la: r3(to - at), lb: corr }); };
      for (const [x, w] of open.sort((p, q) => p[0] - q[0])) { hall(x); at = r3(x + w); }
      hall(r3(a0 + L));
      b = r3(b + corr);
    }
    for (const x of rear) {
      if (corr && x.item.name === pause) {
        place('lobby', x.item.name, s, { ...x.r, b: r3(x.r.b - corr), lb: r3(x.r.lb + corr) });
        continue;
      }
      place(x.item.kind, x.item.name, s, x.r);
      if (x.ensuite) place('ensuite', ensuiteName(x.item), s, x.ensuite);
    }
  });
  return finish(plot, brief, cfg, envelope, { key: v.key, name: v.name, blurb: v.blurb, typology: P.noCorridor ? 'row' : 'core' }, [block], rooms);
}

/** L-plan bungalows: a living wing across the front and a bedroom wing running back along one side, its hallway off the living room. */
export function lPlan(plot: Plot, brief: DesignBrief, cfg: DesignConfig): Design | null {
  if (brief.storeys !== 1) return null;
  const { envelope, fy0 } = siteFrame(plot, brief, cfg);
  if (envelope.w < 9 || envelope.d < 10) return null;
  const c = cfg.corridorM;
  const masterStack = brief.ensuite ? cfg.rooms.master.minDimM + cfg.rooms.ensuite.minDimM : 0;
  const Dp = r2(Math.max(cfg.minBandM, 4.2));
  const D = r2(Math.max(cfg.minBandM, 4.2, masterStack));
  const [prog] = programme(cfg, brief);
  const wc = prog!.front.filter((i) => i.kind === 'wc');
  // The living room reaches past the bedroom wing's hallway, which opens off it.
  const reach = r2(D + c + 0.3);
  const pub = prog!.front.filter((i) => i.kind !== 'wc')
    .map((i) => (i.kind === 'living' || i.kind === 'living-kitchen' ? { ...i, minDim: Math.max(i.minDim, reach) } : i));
  // The master at the far end of the bedroom wing: the quietest spot.
  const priv = [...wc, ...prog!.rear.filter((i) => i.kind !== 'master'), ...prog!.rear.filter((i) => i.kind === 'master')];
  const bands0 = balance({ front: priv, rear: [] }, D, D);
  const atStart = pub[0]?.kind;
  // A WC that would have to sit against the living rooms moves to the other band.
  if (atStart && affinity(atStart, 'wc') < 0 && bands0.front.filter((i) => !i.withEnsuite).length < 2) {
    const wcs = bands0.front.filter((i) => i.kind === 'wc');
    bands0.front = bands0.front.filter((i) => i.kind !== 'wc'); bands0.rear = [...bands0.rear, ...wcs];
  }
  const bands = { front: arrange(bands0.front, atStart), rear: arrange(bands0.rear, atStart) };
  const Lb = r2(Math.max(bandLength(bands.front, D), bandLength(bands.rear, D)));
  const Wb = r2(2 * D + c);
  const Lp = r2(Math.max(bandLength(pub, Dp), Wb + cfg.rooms.bedroom.minDimM));
  if (Lp > envelope.w + 1e-6 || Dp + Lb > envelope.y + envelope.d - fy0 + 1e-6) return null;

  const x0 = envelope.x;
  const wing = (id: string, name: string, r: Rect, ridge: Block['ridge']): Block => ({ id, name, kind: 'house', storeys: 1, ...roundRect(r), ridge });
  const pubBlock = wing('b1', 'Living wing', { x: x0, y: fy0, w: Lp, d: Dp }, 'x');
  const bedBlock = wing('b2', 'Bedroom wing', { x: x0, y: fy0 + Dp, w: Wb, d: Lb }, 'y');
  const rooms: Placed[] = [];
  const put = (kind: RoomKind, name: string, { id }: Block, r: Rect) => rooms.push({ kind, name, storey: 0, block: id, ...roundRect(r) });
  for (const x of layBand(pub, { a: x0, b: fy0, la: Lp, lb: Dp }, 'end', cfg)) put(x.item.kind, x.item.name, pubBlock, { x: x.r.a, y: x.r.b, w: x.r.la, d: x.r.lb });
  const along = (r: Local): Rect => ({ x: r.b, y: r.a, w: r.lb, d: r.la });
  const y1 = r3(fy0 + Dp);
  const putBand = (items: Item[], b: number, side: 'start' | 'end') => {
    for (const x of layBand(items, { a: y1, b, la: Lb, lb: D }, side, cfg)) {
      put(x.item.kind, x.item.name, bedBlock, along(x.r));
      if (x.ensuite) put('ensuite', ensuiteName(x.item), bedBlock, along(x.ensuite));
    }
  };
  putBand(bands.front, x0, 'end');
  put('corridor', 'Hallway', bedBlock, { x: x0 + D, y: y1, w: c, d: Lb });
  putBand(bands.rear, r3(x0 + D + c), 'start');
  const blurb = 'Living rooms across the front and the bedrooms in their own wing behind, around a private garden.';
  return finish(plot, brief, cfg, envelope, { key: 'l-plan', name: 'L-plan', typology: 'l-plan', blurb }, [pubBlock, bedBlock], rooms);
}
