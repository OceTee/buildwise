/** Narrow houses: two or three storeys planned front to back in three zones, the circulation down one side. */

import { isHouse } from '../building';
import { round } from '../num';
import { finish } from './assemble';
import { arrange, bandLength, ensuiteName, layBand } from './bands';
import { cmInside, flipIn, roundRect } from './geometry';
import { item, programme, type Filler, type Item } from './programme';
import { scaleRooms, siteFrame } from './site';
import { WET, type Block, type Design, type DesignBrief, type DesignConfig, type Placed, type Plot, type Rect, type RoomKind } from './types';

/**
 * Narrow houses (two or three storeys on plots too narrow for a hub plan): the house is planned front to back in three
 * zones across its width, with the circulation down one side, the classic narrow-plot plan. Ground: living room
 * beside the entrance hall (guest WC at its back corner); dining room beside the stair; kitchen and stores across the
 * back. Upstairs: the master suite at the front, the family lounge beside the stair, bedrooms across the back. Rooms
 * open off the hall, the lounge or the landing; no passage is longer than the stair.
 */
export function narrowPlan(plot: Plot, brief: DesignBrief, cfg: DesignConfig, mirror: boolean): Design | null {
  // As narrow as the rooms allow: 9.6 m first, then wider where a bigger brief needs it and the plot has the width.
  // On a wide plot this is the side-garden house: one deep block along one boundary, the rest of the width left open.
  // A half plot (about 6 m between the side setbacks) gets a townhouse as wide as the land allows, 6 m at the least.
  const env = siteFrame(plot, brief, cfg).envelope;
  const widths = env.w < 9.6 && env.w >= 6 ? [Math.floor(env.w * 10) / 10] : [9.6, 10.8, 12];
  // Where the rooms at their usual sizes come out a little too narrow (four ensuite bedrooms upstairs), the same plan
  // with rooms 5 or 10% larger is tried before giving up: the bands deepen and the rooms clear their minimum widths.
  for (const k of cfg.sizeScale === undefined ? [1, 1.05, 1.1] : [1]) for (const width of widths) {
    const d = narrowPlanAt(plot, brief, k === 1 ? cfg : scaleRooms(cfg, k), mirror, width);
    if (d && !d.checks.some((c) => c.status === 'fail')) return d;
  }
  return null;
}
/**
 * The end of a narrow house's back row lies behind the stair, so a bathroom there opens only off the room beside it.
 * Downstairs, where there is a guest WC for everyone else, it becomes that guest room's ensuite; upstairs a wide room
 * takes the corner and the bathroom moves in front of the lounge or landing.
 */
function clearOfStair(items: Item[], ground: boolean): Item[] {
  const last = items[items.length - 1];
  if (!last || (last.kind !== 'bathroom' && last.kind !== 'wc')) return items;
  const bed = ground && last.kind === 'bathroom' ? items.find((i) => i.kind === 'bedroom') : undefined;
  if (bed) return [...items.filter((i) => i !== bed && i !== last), bed, { ...last, kind: 'ensuite', name: ensuiteName(bed) }];
  const wide = items.map((i) => i.kind).findLastIndex((k) => k === 'bedroom' || k === 'master' || k === 'study' || k === 'lounge');
  return wide < 0 ? items : [...items.slice(0, wide), ...items.slice(wide + 1), items[wide]!];
}
function narrowPlanAt(
  plot: Plot, brief: DesignBrief, cfg: DesignConfig, mirror: boolean, width: number, runM = cfg.stair.minRunM,
): Design | null {
  if (!isHouse(brief.type) || brief.storeys < 2) return null;
  const { envelope: site, fy0 } = siteFrame(plot, brief, cfg);
  const envelope = cmInside(site);
  const floors = programme(cfg, brief);
  const S = floors.length;
  const stairW = cfg.stair.widthM; const run = runM;
  const side = 2.4; // the circulation column: hall, then stair and stair hall
  const W = round(Math.min(envelope.w, width), 2);
  if (width > 9.6 && envelope.w < width - 1e-6) return null;
  const wMain = round(W - side, 2);
  if (wMain < 3.6) return null;
  const g = [...floors[0]!.front, ...floors[0]!.rear].filter((i) => i.kind !== 'stair' && i.kind !== 'lift');
  const take = (pred: (i: Item) => boolean) => { const out = g.filter(pred); for (const x of out) g.splice(g.indexOf(x), 1); return out; };
  const living = take((i) => i.kind === 'living' || i.kind === 'living-kitchen');
  const dining = take((i) => i.kind === 'dining');
  const wc = take((i) => i.kind === 'wc');
  const kitchenEtc = take((i) => i.kind === 'kitchen' || i.kind === 'store' || i.kind === 'laundry');
  const z1g = [...living, ...take((i) => i.kind === 'lounge')];
  const z2g = dining.length ? dining : [item(cfg, 'lounge', 'Family lounge')];
  const z3g = [...kitchenEtc, ...g]; // the rest of the ground floor (a guest room, study) at the back
  const uppers = floors.slice(1).map((f) => {
    const items = [...f.front, ...f.rear].filter((i) => i.kind !== 'stair' && i.kind !== 'lift');
    const mi = items.findIndex((i) => !!i.withEnsuite || i.kind === 'master');
    // The master suite faces the street; its ensuite takes the side column beside it (not in front of it).
    const m = mi >= 0 ? items.splice(mi, 1)[0]! : null;
    const z1: Item[] = m ? [{ ...m, withEnsuite: false, target: cfg.rooms.master.targetM2 }] : [];
    // A wide front would stretch the master into a strip across the house: a back bedroom joins it there instead
    // (at the street corner, the master beside its ensuite), when there are two or more at the back.
    const backBeds = items.filter((i) => i.kind === 'bedroom');
    if (m && backBeds.length >= 2 && wMain - bandLength(z1, 3.6) >= Math.max(cfg.rooms.bedroom.minDimM, cfg.rooms.bedroom.minM2 / 3.6) + 0.3) {
      const bed = backBeds[backBeds.length - 1]!;
      items.splice(items.indexOf(bed), 1);
      z1.unshift(bed);
    }
    const li = items.findIndex((i) => i.kind === 'lounge');
    const z2 = li >= 0 ? items.splice(li, 1).map((l) => ({ ...l, name: 'Family lounge' })) : [item(cfg, 'lounge', 'Family lounge')];
    const wet = m?.withEnsuite ? [item(cfg, 'ensuite', 'Ensuite')] : items.filter((i) => WET.has(i.kind)).slice(0, 1);
    return { z1, z1side: wet, z2, z3: items.filter((i) => !wet.includes(i)) };
  });
  const across = (xs: Item[], depth: number) => bandLength(xs, depth);
  // Zone depths: the stair sets the middle; the front and back take what their rooms need across the width.
  const Z2 = run;
  const need = (xs: Item[], w: number) => Math.max(0, ...xs.map((i) => Math.max(i.minDim, i.target / w, i.min / w)));
  // Rounded up to the centimetre: rounding down left the front room a few millimetres too long for the width, and
  // the whole plan was thrown away (no design at all for a 3- or 5-bedroom house on a 12 m plot).
  const Z1 = Math.ceil(Math.max(3.6, need(z1g, wMain), ...uppers.map((u) => need(u.z1, wMain)), wc.length ? 1.8 + 1.2 : 0) * 100 - 1e-6) / 100;
  let Z3 = 3.0;
  for (const xs of [z3g, ...uppers.map((u) => u.z3)]) {
    for (let d = 3.0; d <= 8.01; d += 0.3) {
      if (across(xs, d) <= W + 1e-6) { Z3 = Math.max(Z3, d); break; }
      if (d > 7.9) return null;
    }
  }
  Z3 = round(Z3, 2);
  if (fy0 + Z1 + Z2 + Z3 > envelope.y + envelope.d + 1e-6) return null;
  // Every front and middle band must fit its width.
  if ([z1g, z2g, ...uppers.flatMap((u) => [u.z1, u.z2])].some((xs) => across(xs, Z1) > wMain + 1e-6)) return null;
  const x0 = envelope.x; const y1 = fy0; const y2 = round(fy0 + Z1, 3); const y3 = round(y2 + Z2, 3);
  const xs = round(x0 + wMain, 3);
  const block: Block = { id: 'b1', name: 'House', kind: 'house', storeys: S, ...roundRect({ x: x0, y: y1, w: W, d: Z1 + Z2 + Z3 }), ridge: 'y' };
  const rooms: Placed[] = [];
  const put = (kind: RoomKind, name: string, st: number, r: Rect) => rooms.push({ kind, name, storey: st, block: block.id, ...roundRect(r) });
  const lay = (items: Item[], x: number, w: number, y: number, d: number, sideC: 'start' | 'end', st: number, filler: Filler) => {
    for (const p of layBand(items, { a: x, b: y, la: w, lb: d }, sideC, cfg, filler)) {
      put(p.item.kind, p.item.name, st, { x: p.r.a, y: p.r.b, w: p.r.la, d: p.r.lb });
      if (p.ensuite) put('ensuite', ensuiteName(p.item), st, { x: p.ensuite.a, y: p.ensuite.b, w: p.ensuite.la, d: p.ensuite.lb });
    }
  };
  const none: Filler = { big: null, small: null };
  for (let st = 0; st < S; st++) {
    const u = st > 0 ? uppers[st - 1]! : null;
    // Front: the main room across most of the width, the hall (or a bathroom upstairs) down the side.
    lay(u ? (u.z1.length ? u.z1 : [item(cfg, 'bedroom', 'Bedroom')]) : z1g, x0, wMain, y1, Z1, 'end', st, none);
    if (!u && wc.length) {
      // The guest WC takes the street corner of the column (its window on two outside walls); the hall beside it runs
      // down to the stair's foot, so the stair is entered from its end, never from its side onto the steps.
      put('corridor', 'Entrance hall', 0, { x: xs, y: y1, w: side - 1.2, d: 1.8 });
      put('wc', wc[0]!.name, 0, { x: xs + side - 1.2, y: y1, w: 1.2, d: 1.8 });
      put('corridor', 'Hall', 0, { x: xs, y: y1 + 1.8, w: side, d: Z1 - 1.8 });
    } else if (!u) {
      put('corridor', 'Entrance hall', 0, { x: xs, y: y1, w: side, d: Z1 });
    } else if (u.z1side.length) {
      // Down the side column, front to back: the bathroom at the street wall (its window), a linen store behind.
      const wardrobe: Filler = { big: null, small: { kind: 'store', name: 'Walk-in wardrobe' } };
      for (const p of layBand(u.z1side, { a: y1, b: xs, la: Z1, lb: side }, 'start', cfg, wardrobe)) {
        put(p.item.kind, p.item.name, st, { x: p.r.b, y: p.r.a, w: p.r.lb, d: p.r.la });
      }
    } else {
      put('store', 'Linen store', st, { x: xs, y: y1, w: side, d: Z1 });
    }
    // Middle: the dining room or family lounge beside the stair and its hall or landing. It keeps the whole width: it is
    // lit from the outside side wall at one end and opens off the hall or landing at the other, and the rooms behind
    // open off it (a room put between it and the landing would cut it off).
    lay(u ? u.z2 : z2g, x0, wMain, y2, Z2, 'start', st, none);
    put('stair', 'Stair', st, { x: xs + side - stairW, y: y2, w: stairW, d: run });
    put('corridor', st === 0 ? 'Stair hall' : 'Landing', st, { x: xs, y: y2, w: side - stairW, d: run });
    // Back: kitchen and stores below, bedrooms above, across the width.
    const back = u ? u.z3 : z3g;
    // Spare length at the back becomes a study: each floor already has its living room or family lounge in front.
    const backRow = back.length ? clearOfStair(arrange(back, u ? 'lounge' : z2g[0]!.kind), !u && wc.length > 0) : [item(cfg, 'study', 'Study')];
    lay(backRow, x0, W, y3, Z3, 'start', st, { big: { kind: 'study', name: 'Study' }, small: { kind: 'store', name: 'Linen store' } });
  }
  let blocks = [block]; let placed = rooms;
  if (mirror) {
    const flip = flipIn(envelope); blocks = blocks.map(flip); placed = placed.map(flip);
  }
  const d = finish(plot, brief, cfg, site, {
    key: mirror ? 'narrow-house-r' : 'narrow-house', name: 'Narrow house', typology: 'hub',
    blurb: 'For a narrow plot: the living room at the front beside the entrance hall, the dining room beside the stair, the kitchen across '
      + 'the back; upstairs the master suite faces the street and the bedrooms open off the family lounge.',
  }, blocks, placed);
  // On a plot wide enough for the other house plans this is the side-garden alternative, not the first choice: its
  // master bedroom faces the street, where the others put it at the quiet back.
  if (envelope.w - W >= 3) {
    const note = 'The master bedroom faces the street; on a plot this wide the other layouts keep it at the quiet back.';
    d.review = { ...d.review, score: d.review.score - 6, considerations: [...d.review.considerations, note] };
  }
  return d;
}
