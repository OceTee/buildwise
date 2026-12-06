/** Laying rooms out in a band: the order they go in (`arrange`) and how long each is (`layBand`). */

import { affinity } from '../adjacency';
import { round } from '../num';
import { HOME_FILLER, type Filler, type Item } from './programme';
import { HABITABLE, type DesignConfig, type RoomKind, type RuledKind } from './types';

/** Best orders already worked out by `arrange`, by start neighbour and the kinds at the start, in the middle and at the end. */
const ARRANGED = new Map<string, number[]>();

/**
 * Every order of the free rooms, tried in the same sequence as a plain recursive permutation: the score of each is the
 * affinity of every neighbouring pair (and of the room beyond the start), +1 for a kitchen on a corner, less 0.01 per
 * place a room moves from its planned position. Pair sums are carried along the prefix, adding the same terms in the
 * same order as scoring each order from scratch, so ties and floating point resolve exactly as before. Returns the
 * free rooms' indices in the best order (the first found among equals).
 */
function bestOrder(startKinds: RoomKind[], freeKinds: RoomKind[], endKinds: RoomKind[], startNeighbour: RoomKind | undefined, planned: number[]): number[] {
  const n = freeKinds.length;
  const all = [...startKinds, ...freeKinds, ...endKinds];
  const total = all.length;
  const aff = affinity;
  // Affinities between free rooms (by index), from the last start room to each free room, and from each to the first end room.
  const ff = freeKinds.map((a) => freeKinds.map((b) => aff(a, b)));
  const lastStart = startKinds.length ? startKinds[startKinds.length - 1]! : null;
  const fromStart = freeKinds.map((b) => (lastStart ? aff(lastStart, b) : 0));
  const toEnd = freeKinds.map((a) => (endKinds.length ? aff(a, endKinds[0]!) : 0));
  const firstNeighbour = (first: RoomKind) => (startNeighbour ? aff(startNeighbour, first) : 0);
  // The sum before any free room: the start neighbour against the first start room, then pairs within the start.
  let base = 0;
  if (startKinds.length) {
    base = firstNeighbour(startKinds[0]!);
    for (let i = 0; i + 1 < startKinds.length; i++) base += aff(startKinds[i]!, startKinds[i + 1]!);
  }
  const endPairs: number[] = [];
  for (let i = 0; i + 1 < endKinds.length; i++) endPairs.push(aff(endKinds[i]!, endKinds[i + 1]!));
  const kitchenAtStart = startKinds.indexOf('kitchen');
  const kitchenAtEnd = endKinds.indexOf('kitchen');
  const seq = new Array<number>(n);
  const used = new Array<boolean>(n).fill(false);
  const score = (pairs: number) => {
    let v = pairs;
    if (endKinds.length) v += toEnd[seq[n - 1]!]!;
    for (const p of endPairs) v += p;
    // The first kitchen in the whole band: a corner kitchen gets its own outside door.
    let k = kitchenAtStart;
    if (k < 0) { for (let i = 0; i < n; i++) if (freeKinds[seq[i]!] === 'kitchen') { k = startKinds.length + i; break; } }
    if (k < 0 && kitchenAtEnd >= 0) k = startKinds.length + n + kitchenAtEnd;
    if (k === 0 || k === total - 1) v += 1;
    for (let i = 0; i < n; i++) v -= 0.01 * Math.abs(i - planned[seq[i]!]!); // otherwise keep the planned order
    return v;
  };
  // The planned order is the first one tried, so it sets the bar exactly as scoring it up front would.
  let best: number[] = []; let bestV = -Infinity;
  const permute = (depth: number, v: number) => {
    if (depth === n) { const s = score(v); if (s > bestV + 1e-9) { best = seq.slice(); bestV = s; } return; }
    for (let i = 0; i < n; i++) {
      if (used[i]) continue;
      used[i] = true; seq[depth] = i;
      const next = depth === 0 ? (startKinds.length ? base + fromStart[i]! : firstNeighbour(freeKinds[i]!)) : v + ff[seq[depth - 1]!]![i]!;
      permute(depth + 1, next);
      used[i] = false;
    }
  };
  permute(0, 0);
  return best;
}

/**
 * Orders a band's rooms the way an architect plans them: each room beside the rooms it works with (kitchen, dining,
 * living in one line; a bathroom between bedrooms), never beside the rooms it fights (a toilet against the kitchen,
 * a cinema against a bedroom). The stair and lift keep their place at the start so they stack, an escape stair and
 * the master suite (its far corner, with two outside walls) keep the end; a kitchen likes a corner for its side door.
 */
export function arrange(items: Item[], startNeighbour?: RoomKind): Item[] {
  const start: Item[] = []; const end: Item[] = []; const free: Item[] = [];
  items.forEach((it, i) => {
    if ((it.kind === 'stair' && it.name !== 'Escape stair' && i <= 1) || (it.kind === 'lift' && i <= 2)) start.push(it);
    else if ((it.kind === 'stair' && it.name === 'Escape stair') || it.withEnsuite || it.pinEnd) end.push(it);
    else free.push(it);
  });
  if (free.length < 2) return items;
  if (free.length <= 7) {
    // The best order depends only on the kinds of room and their planned positions, so it is worked out once per set.
    // A room's planned position is where it first appears (`indexOf`, as the score has always counted it).
    const planned = free.map((x) => free.indexOf(x));
    const key = `${startNeighbour ?? ''}|${start.map((x) => x.kind).join(',')}|${free.map((x) => x.kind).join(',')}|${end.map((x) => x.kind).join(',')}|${planned.join(',')}`;
    let order = ARRANGED.get(key);
    if (!order) {
      order = bestOrder(start.map((x) => x.kind), free.map((x) => x.kind), end.map((x) => x.kind), startNeighbour, planned);
      if (ARRANGED.size >= 4096) ARRANGED.clear();
      ARRANGED.set(key, order);
    }
    return [...start, ...order.map((i) => free[i]!), ...end];
  }
  const score = (seq: Item[]) => {
    const all = [...start, ...seq, ...end];
    // The room beyond the band's start (the living room an L-plan's bedroom wing opens off) counts as a neighbour.
    let v = startNeighbour && all[0] ? affinity(startNeighbour, all[0].kind) : 0;
    for (let i = 0; i + 1 < all.length; i++) v += affinity(all[i]!.kind, all[i + 1]!.kind);
    const k = all.findIndex((x) => x.kind === 'kitchen');
    if (k === 0 || k === all.length - 1) v += 1; // a corner kitchen gets its own outside door
    seq.forEach((x, i) => { v -= 0.01 * Math.abs(i - free.indexOf(x)); }); // otherwise keep the planned order
    return v;
  };
  let best = [...free]; let bestV = score(best);
  {
    // Many rooms (hotels, schools): improve by swapping pairs while it helps.
    for (let pass = 0, better = true; pass < 6 && better; pass++) {
      better = false;
      for (let i = 0; i < best.length; i++) for (let j = i + 1; j < best.length; j++) {
        if (best[i]!.kind === best[j]!.kind) continue;
        const t = [...best]; [t[i], t[j]] = [t[j]!, t[i]!];
        const v = score(t);
        if (v > bestV + 1e-9) { best = t; bestV = v; better = true; }
      }
    }
  }
  return [...start, ...best, ...end];
}

/** A rectangle in the layout's own frame: a runs along the bands, b across them (band, hallway, band). */
export interface Local { a: number; b: number; la: number; lb: number }

/**
 * A home's guest WC or shared bathroom in a deep band: a compact room on the outside wall (its window) reached
 * through a short lobby off the hallway, instead of a narrow strip the full depth of the band.
 */
const WET_ROOM: Partial<Record<RoomKind, { w: number; d: number; lobby: string }>> = {
  wc: { w: 1.2, d: 1.8, lobby: 'WC lobby' },
  bathroom: { w: 1.6, d: 2.6, lobby: 'Bath lobby' },
};
const lobbied = (i: Item, D: number) => !!i.lobby && !!WET_ROOM[i.kind] && D - WET_ROOM[i.kind]!.d >= 1.2;
/** A store keeps this much depth by the hallway; the rest becomes a pantry or wardrobe for the room beside it. */
const STORE_DEPTH = 1.8;
export const baseWidth = (i: Item, D: number) => i.fixedW ?? (lobbied(i, D) ? WET_ROOM[i.kind]!.w : Math.max(i.target / D, i.minDim, i.min / D));
/** A bedroom should be no more than 1.6 times as wide as it is long along its band: spare length goes there first. */
export const BEDROOM_RATIO = 1.6;
export const bandLength = (items: Item[], D: number) => items.reduce((s, i) => s + baseWidth(i, D), 0);

/** Lays one band out along a; spare length goes to habitable rooms (never to the stair). */
export function layBand(itemsIn: Item[], band: Local, corridorSide: 'start' | 'end', cfg: DesignConfig, filler: Filler = HOME_FILLER): { item: Item; r: Local; ensuite?: Local }[] {
  const D = band.lb; const W = band.la;
  let items = itemsIn;
  const base = items.map((i) => baseWidth(i, D));
  let spare = Math.max(0, W - base.reduce((x, y) => x + y, 0));
  const widths = [...base];
  // A shallow bedroom across a deep band reads as a strip: it takes spare length first, up to a 1.6 : 1 proportion.
  items.forEach((i, k) => {
    if (spare <= 0.01 || i.fixedW || i.withEnsuite || (i.kind !== 'bedroom' && i.kind !== 'master')) return;
    const add = Math.min(spare, Math.max(0, D / BEDROOM_RATIO - widths[k]!));
    widths[k] = widths[k]! + add; spare -= add;
  });
  // Habitable rooms take the spare length, but never beyond twice their depth (no corridor-like rooms).
  for (let pass = 0; pass < 4 && spare > 0.01; pass++) {
    // A kitchen stays a working kitchen (about 1.4 times its target), not a hall-sized room.
    const cap = (i: Item) => (i.kind === 'living' || i.kind === 'living-kitchen' ? 2.4 * D
      : i.kind === 'kitchen' ? Math.max(i.minDim, (i.target * 1.4) / D)
        : 1.5 * (i.withEnsuite ? D - cfg.rooms.ensuite.minDimM : D));
    const open = items.map((i, k) => (!i.fixedW && HABITABLE.has(i.kind) && widths[k]! < cap(i) - 0.01 ? i.target : 0));
    const sum = open.reduce((x, y) => x + y, 0);
    if (!sum) break;
    let used = 0;
    widths.forEach((w, k) => { if (open[k]) { const add = Math.max(0, Math.min((open[k]! / sum) * spare, cap(items[k]!) - w)); widths[k] = w + add; used += add; } });
    spare -= used;
  }
  // Fillers never go after a stair at the end of a band, so the stair stays aligned between floors.
  const insertFiller = (it: Item, w: number) => {
    const last = items[items.length - 1];
    // ...nor after the master suite (it keeps its corner and outside walls) or a room pinned to the end.
    const at = last && (last.kind === 'stair' || last.pinEnd || last.withEnsuite) ? items.length - 1 : items.length;
    items = [...items.slice(0, at), it, ...items.slice(at)];
    widths.splice(at, 0, w);
  };
  // Leftover length becomes a useful room when it is big enough (a lounge in a home), else a store.
  const fits = (k: RuledKind) => spare >= Math.max(cfg.rooms[k].minDimM, cfg.rooms[k].minM2 / D);
  if (filler.big && fits(filler.big.kind)) {
    const r = cfg.rooms[filler.big.kind];
    insertFiller({ kind: filler.big.kind, name: filler.big.name, target: spare * D, min: r.minM2, minDim: r.minDimM }, spare);
    spare = 0;
  }
  if (filler.small && fits(filler.small.kind)) {
    const r = cfg.rooms[filler.small.kind];
    insertFiller({ kind: filler.small.kind, name: filler.small.name, target: spare * D, min: r.minM2, minDim: r.minDimM }, spare);
    spare = 0;
  }
  if (spare > 0.01) {
    // What is left goes to a living room or bedroom, not to a kitchen, store or toilet.
    const roomy = widths.findIndex((_, i) => !items[i]!.fixedW && HABITABLE.has(items[i]!.kind) && items[i]!.kind !== 'kitchen');
    const k = roomy >= 0 ? roomy : widths.findIndex((_, i) => !items[i]!.fixedW);
    if (k >= 0) widths[k] = widths[k]! + spare;
  }
  const out: { item: Item; r: Local; ensuite?: Local }[] = [];
  let a = band.a;
  items.forEach((it, k) => {
    const w = k === items.length - 1 && !it.fixedW ? round(band.a + W - a, 3) : round(widths[k]!, 3);
    // The room on each side of this slot, for annexes (a pantry off the kitchen, a wardrobe off a bedroom).
    const host = [items[k - 1], items[k + 1]].filter(Boolean).sort((p, q) => (q!.kind === 'kitchen' ? 1 : 0) - (p!.kind === 'kitchen' ? 1 : 0))
      .find((n) => n!.kind === 'kitchen' || n!.kind === 'bedroom' || n!.kind === 'master');
    if (lobbied(it, D)) {
      // Wet room on the outside wall (its window), lobby on the hallway side: two doors between it and the house.
      const wet = WET_ROOM[it.kind]!;
      const lobbyD = round(D - wet.d, 3);
      const near = corridorSide === 'start' ? band.b : round(band.b + wet.d, 3);
      const far = corridorSide === 'start' ? round(band.b + lobbyD, 3) : band.b;
      out.push({ item: { kind: 'corridor', name: wet.lobby, target: 0, min: 0, minDim: 1.2 }, r: { a, b: near, la: w, lb: lobbyD } });
      out.push({ item: it, r: { a, b: far, la: w, lb: wet.d } });
    } else if (it.kind === 'store' && !/pantry/i.test(it.name) && host && D - STORE_DEPTH >= 1.2 && w * (D - STORE_DEPTH) >= cfg.rooms.store.minM2) {
      // A short store off the hallway; behind it, on the outside wall, a pantry or wardrobe for the room next door.
      const annexD = round(D - STORE_DEPTH, 3);
      const near = corridorSide === 'start' ? band.b : round(band.b + annexD, 3);
      const far = corridorSide === 'start' ? round(band.b + STORE_DEPTH, 3) : band.b;
      out.push({ item: it, r: { a, b: near, la: w, lb: STORE_DEPTH } });
      out.push({ item: { kind: 'store', name: host.kind === 'kitchen' ? 'Pantry' : 'Wardrobe', target: 0, min: 0, minDim: 1 }, r: { a, b: far, la: w, lb: annexD } });
    } else if (it.withEnsuite) {
      // The ensuite sits behind the master, away from the hallway: entered from the bedroom, with an outside window.
      const ens = cfg.rooms.ensuite;
      const ensD = round(Math.max(ens.minDimM, Math.min(ens.targetM2 / w, D - it.minDim)), 3);
      const mD = round(D - ensD, 3);
      const nearB = corridorSide === 'start' ? band.b : band.b + ensD;
      const farB = corridorSide === 'start' ? band.b + mD : band.b;
      // A wide master gets a walk-in wardrobe beside the ensuite rather than a bathroom the whole width of the room.
      const ensW = round(Math.min(w, Math.max(ens.minDimM, ens.targetM2 / ensD, 2.2)), 3);
      if (w - ensW >= 1.2) {
        out.push({ item: it, r: { a, b: nearB, la: w, lb: mD }, ensuite: { a, b: farB, la: ensW, lb: ensD } });
        out.push({ item: { kind: 'store', name: 'Walk-in wardrobe', target: 0, min: 0, minDim: 1 }, r: { a: round(a + ensW, 3), b: farB, la: round(w - ensW, 3), lb: ensD } });
      } else {
        out.push({ item: it, r: { a, b: nearB, la: w, lb: mD }, ensuite: { a, b: farB, la: w, lb: ensD } });
      }
    } else {
      out.push({ item: it, r: { a, b: band.b, la: w, lb: D } });
    }
    a = round(a + w, 3);
  });
  return out;
}

/** The master's is simply the ensuite; any other says whose it is. */
export const ensuiteName = (i: { kind: RoomKind; name: string }) => (i.kind === 'master' ? 'Ensuite' : `${i.name} ensuite`);

/** Moves movable rooms from the longer band to the shorter while that shortens the house. */
export function balance(f: { front: Item[]; rear: Item[] }, Df: number, Dr: number) {
  const front = [...f.front]; const rear = [...f.rear];
  const movable = (i: Item) => !['stair', 'lift', 'master', 'living', 'living-kitchen', 'dining', 'kitchen', 'lobby', 'toilets'].includes(i.kind);
  for (let guard = 0; guard < 12; guard++) {
    const lf = bandLength(front, Df); const lr = bandLength(rear, Dr);
    const [from, to, dFrom, dTo] = lr > lf ? [rear, front, Dr, Df] as const : [front, rear, Df, Dr] as const;
    let k = -1;
    for (let i = from.length - 1; i >= 0; i--) if (movable(from[i]!)) { k = i; break; }
    if (k < 0) break;
    const it = from[k]!;
    const after = Math.max(bandLength(from, dFrom) - baseWidth(it, dFrom), bandLength(to, dTo) + baseWidth(it, dTo));
    if (after >= Math.max(lf, lr) - 1e-6) break;
    from.splice(k, 1); to.push(it);
  }
  return { front, rear };
}
