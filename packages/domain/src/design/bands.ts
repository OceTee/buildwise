/** Laying rooms out in a band: the order they go in (`arrange`) and how long each is (`layBand`). */

import { affinity } from '../adjacency';
import { r3 } from '../num';
import { HOME_FILLER, type Filler, type Item } from './programme';
import { HABITABLE, type DesignConfig, type RoomKind } from './types';

/** `arrange`'s cache of best orders. */
const ARRANGED = new Map<string, number[]>();

/**
 * Tries every order of the free rooms (as a plain recursive permutation): neighbour affinities, +1 for a corner kitchen,
 * less 0.01 per place moved. Pair sums carry along the prefix in the same order as scoring each order from scratch, so
 * ties and floating point resolve exactly as before. Returns the indices in the best order (the first among equals).
 */
function bestOrder(
  startKinds: RoomKind[], freeKinds: RoomKind[], endKinds: RoomKind[], startNeighbour: RoomKind | undefined, planned: number[],
): number[] {
  const n = freeKinds.length, s = startKinds.length;
  const last = s + n + endKinds.length - 1;
  const ff = freeKinds.map((a) => freeKinds.map((b) => affinity(a, b)));
  const lastStart = startKinds.at(-1);
  const fromStart = freeKinds.map((b) => (lastStart ? affinity(lastStart, b) : 0));
  const toEnd = freeKinds.map((a) => (endKinds.length ? affinity(a, endKinds[0]!) : 0));
  const firstNeighbour = (first: RoomKind) => (startNeighbour ? affinity(startNeighbour, first) : 0);
  const base = s ? startKinds.slice(1).reduce((v, k, i) => v + affinity(startKinds[i]!, k), firstNeighbour(startKinds[0]!)) : 0;
  const endPairs = endKinds.slice(1).map((k, i) => affinity(endKinds[i]!, k));
  const kitchenAtStart = startKinds.indexOf('kitchen'), kitchenAtEnd = endKinds.indexOf('kitchen');
  const seq = new Array<number>(n), used = new Array<boolean>(n).fill(false);
  const score = (pairs: number) => {
    let v = pairs;
    if (endKinds.length) v += toEnd[seq[n - 1]!]!;
    for (const p of endPairs) v += p;
    let k = kitchenAtStart;
    if (k < 0) { const f = seq.findIndex((i) => freeKinds[i] === 'kitchen'); k = f >= 0 ? s + f : kitchenAtEnd >= 0 ? s + n + kitchenAtEnd : -1; }
    if (k === 0 || k === last) v += 1;
    for (let i = 0; i < n; i++) v -= 0.01 * Math.abs(i - planned[seq[i]!]!);
    return v;
  };
  let best: number[] = []; let bestV = -Infinity;
  const permute = (depth: number, v: number) => {
    if (depth === n) { const sc = score(v); if (sc > bestV + 1e-9) { best = seq.slice(); bestV = sc; } return; }
    for (let i = 0; i < n; i++) {
      if (used[i]) continue;
      used[i] = true; seq[depth] = i;
      permute(depth + 1, depth === 0 ? (s ? base + fromStart[i]! : firstNeighbour(freeKinds[i]!)) : v + ff[seq[depth - 1]!]![i]!);
      used[i] = false;
    }
  };
  permute(0, 0);
  return best;
}

/** Orders a band's rooms by affinity; the stair and lift keep the start (so they stack), an escape stair and the master suite the end. */
export function arrange(items: Item[], startNeighbour?: RoomKind): Item[] {
  const start: Item[] = []; const end: Item[] = []; const free: Item[] = [];
  items.forEach((it, i) => {
    if ((it.kind === 'stair' && it.name !== 'Escape stair' && i <= 1) || (it.kind === 'lift' && i <= 2)) start.push(it);
    else if ((it.kind === 'stair' && it.name === 'Escape stair') || it.withEnsuite || it.pinEnd) end.push(it);
    else free.push(it);
  });
  if (free.length < 2) return items;
  if (free.length <= 7) {
    // The best order depends only on the kinds and planned positions (`indexOf`), so is cached.
    const planned = free.map((x) => free.indexOf(x));
    const kinds = (xs: Item[]) => xs.map((x) => x.kind);
    const key = `${startNeighbour ?? ''}|${kinds(start).join(',')}|${kinds(free).join(',')}|${kinds(end).join(',')}|${planned.join(',')}`;
    let order = ARRANGED.get(key);
    if (!order) {
      order = bestOrder(kinds(start), kinds(free), kinds(end), startNeighbour, planned);
      if (ARRANGED.size >= 4096) ARRANGED.clear();
      ARRANGED.set(key, order);
    }
    return [...start, ...order.map((i) => free[i]!), ...end];
  }
  const score = (seq: Item[]) => {
    const all = [...start, ...seq, ...end];
    // The room beyond the band's start (an L-plan's living room) counts as a neighbour.
    let v = startNeighbour && all[0] ? affinity(startNeighbour, all[0].kind) : 0;
    for (let i = 0; i + 1 < all.length; i++) v += affinity(all[i]!.kind, all[i + 1]!.kind);
    const k = all.findIndex((x) => x.kind === 'kitchen');
    if (k === 0 || k === all.length - 1) v += 1;
    seq.forEach((x, i) => { v -= 0.01 * Math.abs(i - free.indexOf(x)); });
    return v;
  };
  // Many rooms (hotels, schools): swap pairs while it helps.
  let best = [...free]; let bestV = score(best);
  for (let pass = 0, better = true; pass < 6 && better; pass++) {
    better = false;
    for (let i = 0; i < best.length; i++) for (let j = i + 1; j < best.length; j++) {
      if (best[i]!.kind === best[j]!.kind) continue;
      const t = [...best]; [t[i], t[j]] = [t[j]!, t[i]!];
      const v = score(t);
      if (v > bestV + 1e-9) { best = t; bestV = v; better = true; }
    }
  }
  return [...start, ...best, ...end];
}

/** A rectangle in the layout's frame: a along the bands, b across them. */
export interface Local { a: number; b: number; la: number; lb: number }

/** A home's WC or shared bathroom in a deep band: compact, on the outside wall, behind a short lobby. */
const WET_ROOM: Partial<Record<RoomKind, { w: number; d: number; lobby: string }>> = {
  wc: { w: 1.2, d: 1.8, lobby: 'WC lobby' },
  bathroom: { w: 1.6, d: 2.6, lobby: 'Bath lobby' },
};
const lobbied = (i: Item, D: number) => !!i.lobby && !!WET_ROOM[i.kind] && D - WET_ROOM[i.kind]!.d >= 1.2;
/** A store's depth by the hallway; the rest becomes a pantry or wardrobe. */
const STORE_DEPTH = 1.8;
export const baseWidth = (i: Item, D: number) => i.fixedW ?? (lobbied(i, D) ? WET_ROOM[i.kind]!.w : Math.max(i.target / D, i.minDim, i.min / D));
/** Most a bedroom's depth across the band may exceed its length along it. */
export const BEDROOM_RATIO = 1.6;
export const bandLength = (items: Item[], D: number) => items.reduce((s, i) => s + baseWidth(i, D), 0);

/** Lays one band out along a; spare length goes to habitable rooms. */
export function layBand(
  itemsIn: Item[], band: Local, corridorSide: 'start' | 'end', cfg: DesignConfig, filler: Filler = HOME_FILLER,
): { item: Item; r: Local; ensuite?: Local }[] {
  const { lb: D, la: W } = band;
  let items = itemsIn;
  const widths = items.map((i) => baseWidth(i, D));
  let spare = Math.max(0, W - bandLength(items, D));
  // A shallow bedroom across a deep band reads as a strip: it takes spare length first.
  items.forEach((i, k) => {
    if (spare <= 0.01 || i.fixedW || i.withEnsuite || (i.kind !== 'bedroom' && i.kind !== 'master')) return;
    const add = Math.min(spare, Math.max(0, D / BEDROOM_RATIO - widths[k]!));
    widths[k] = widths[k]! + add; spare -= add;
  });
  // Habitable rooms share the rest, never beyond twice their depth; a kitchen stays about 1.4 times its target.
  const cap = (i: Item) => (i.kind === 'living' || i.kind === 'living-kitchen' ? 2.4 * D
    : i.kind === 'kitchen' ? Math.max(i.minDim, (i.target * 1.4) / D)
      : 1.5 * (i.withEnsuite ? D - cfg.rooms.ensuite.minDimM : D));
  for (let pass = 0; pass < 4 && spare > 0.01; pass++) {
    const open = items.map((i, k) => (!i.fixedW && HABITABLE.has(i.kind) && widths[k]! < cap(i) - 0.01 ? i.target : 0));
    const sum = open.reduce((x, y) => x + y, 0);
    if (!sum) break;
    let used = 0;
    widths.forEach((w, k) => {
      if (!open[k]) return;
      const add = Math.max(0, Math.min((open[k]! / sum) * spare, cap(items[k]!) - w));
      widths[k] = w + add; used += add;
    });
    spare -= used;
  }
  // Leftover length becomes a lounge or store; never after an end stair (it stays aligned between floors), the master or a pinned room.
  for (const f of [filler.big, filler.small]) {
    if (!f) continue;
    const r = cfg.rooms[f.kind];
    if (spare < Math.max(r.minDimM, r.minM2 / D)) continue;
    const last = items.at(-1);
    const at = last && (last.kind === 'stair' || last.pinEnd || last.withEnsuite) ? items.length - 1 : items.length;
    items = items.toSpliced(at, 0, { kind: f.kind, name: f.name, target: spare * D, min: r.minM2, minDim: r.minDimM });
    widths.splice(at, 0, spare);
    spare = 0;
  }
  if (spare > 0.01) {
    const roomy = items.findIndex((i) => !i.fixedW && HABITABLE.has(i.kind) && i.kind !== 'kitchen');
    const k = roomy >= 0 ? roomy : items.findIndex((i) => !i.fixedW);
    if (k >= 0) widths[k] = widths[k]! + spare;
  }
  const out: { item: Item; r: Local; ensuite?: Local }[] = [];
  let a = band.a;
  items.forEach((it, k) => {
    const w = k === items.length - 1 && !it.fixedW ? r3(band.a + W - a) : r3(widths[k]!);
    // The room an annex opens off (a pantry off the kitchen, a wardrobe off a bedroom).
    const near = [items[k - 1], items[k + 1]];
    const host = near.find((n) => n?.kind === 'kitchen') ?? near.find((n) => n?.kind === 'bedroom' || n?.kind === 'master');
    const pair = (nearItem: Item, nearD: number, farItem: Item, farD: number) => {
      const [near, far] = corridorSide === 'start' ? [band.b, r3(band.b + nearD)] : [r3(band.b + farD), band.b];
      out.push({ item: nearItem, r: { a, b: near, la: w, lb: nearD } }, { item: farItem, r: { a, b: far, la: w, lb: farD } });
    };
    if (lobbied(it, D)) {
      const wet = WET_ROOM[it.kind]!;
      pair({ kind: 'corridor', name: wet.lobby, target: 0, min: 0, minDim: 1.2 }, r3(D - wet.d), it, wet.d);
    } else if (it.kind === 'store' && !/pantry/i.test(it.name) && host && D - STORE_DEPTH >= 1.2
      && w * (D - STORE_DEPTH) >= cfg.rooms.store.minM2) {
      pair(it, STORE_DEPTH, annexItem(host.kind === 'kitchen' ? 'Pantry' : 'Wardrobe'), r3(D - STORE_DEPTH));
    } else if (it.withEnsuite) {
      // The ensuite behind the master, on the outside wall; a wide master gets a walk-in wardrobe beside it.
      const ens = cfg.rooms.ensuite;
      const ensD = r3(Math.max(ens.minDimM, Math.min(ens.targetM2 / w, D - it.minDim)));
      const mD = r3(D - ensD);
      const nearB = corridorSide === 'start' ? band.b : band.b + ensD;
      const farB = corridorSide === 'start' ? band.b + mD : band.b;
      const ensW = r3(Math.min(w, Math.max(ens.minDimM, ens.targetM2 / ensD, 2.2)));
      const wide = w - ensW >= 1.2;
      out.push({ item: it, r: { a, b: nearB, la: w, lb: mD }, ensuite: { a, b: farB, la: wide ? ensW : w, lb: ensD } });
      if (wide) out.push({ item: annexItem('Walk-in wardrobe'), r: { a: r3(a + ensW), b: farB, la: r3(w - ensW), lb: ensD } });
    } else {
      out.push({ item: it, r: { a, b: band.b, la: w, lb: D } });
    }
    a = r3(a + w);
  });
  return out;
}

const annexItem = (name: string): Item => ({ kind: 'store', name, target: 0, min: 0, minDim: 1 });

export const ensuiteName = (i: { kind: RoomKind; name: string }) => (i.kind === 'master' ? 'Ensuite' : `${i.name} ensuite`);

type Laid = ReturnType<typeof layBand>;
/** The longest stretch of hall from `start` to `end` between the lounges named `pause` of a laid band. */
export function longestRun(laid: Laid, pause: string, start: number, end: number) {
  const stops = laid.filter((x) => x.item.name === pause);
  return [start, ...stops.map((x) => x.r.a + x.r.la)].map((from, k) => [from, stops[k]?.r.a ?? end] as const)
    .sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]))[0]!;
}
/** Where a new lounge goes in `items` (index `first` on): before the room nearest the middle of [from, to], never beside a lounge. */
export const breakAt = (items: Item[], laid: Laid, pause: string, from: number, to: number, first: number) =>
  laid.map((x) => ({ k: items.indexOf(x.item), off: Math.abs(x.r.a - (from + to) / 2) }))
    .filter((x) => x.k >= first && items[x.k]!.name !== pause && items[x.k - 1]?.name !== pause).sort((p, q) => p.off - q.off)[0];

/** Moves movable rooms from the longer band to the shorter while that shortens the house. */
export function balance(f: { front: Item[]; rear: Item[] }, Df: number, Dr: number) {
  const front = [...f.front]; const rear = [...f.rear];
  const movable = (i: Item) => !['stair', 'lift', 'master', 'living', 'living-kitchen', 'dining', 'kitchen', 'lobby', 'toilets'].includes(i.kind);
  for (let guard = 0; guard < 12; guard++) {
    const lf = bandLength(front, Df); const lr = bandLength(rear, Dr);
    const [from, to, dFrom, dTo] = lr > lf ? [rear, front, Dr, Df] as const : [front, rear, Df, Dr] as const;
    const k = from.findLastIndex(movable);
    if (k < 0) break;
    const it = from[k]!;
    if (Math.max(bandLength(from, dFrom) - baseWidth(it, dFrom), bandLength(to, dTo) + baseWidth(it, dTo)) >= Math.max(lf, lr) - 1e-6) break;
    from.splice(k, 1); to.push(it);
  }
  return { front, rear };
}
