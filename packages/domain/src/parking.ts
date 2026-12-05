/**
 * The parking generator (brief 5.9): any number of cars, in the position the person chose. A few cars stand in a row
 * by the gate and drive straight in; more get a proper car park of 90-degree bays on aisles, entered from the street,
 * with accessible bays, all sized from `config/buildability.json` (parking section, unverified).
 *
 * Plan metres, the street along y = 0. The caller passes the open ground to use (in front of the building, beside it,
 * behind it, or a separate court) and what must stay clear.
 */
import { bval } from './buildability';
import type { Rect } from './design';

export type ParkingPosition = 'auto' | 'front' | 'side' | 'back' | 'under' | 'court';
export const PARKING_POSITIONS: { key: ParkingPosition; label: string }[] = [
  { key: 'auto', label: 'Let Kọ́léNest decide' }, { key: 'front', label: 'In front' }, { key: 'side', label: 'At the side' },
  { key: 'back', label: 'At the back' }, { key: 'under', label: 'Under a carport' }, { key: 'court', label: 'A separate parking court' },
];

export interface ParkingLayout {
  bays: Rect[];
  aisles: Rect[];
  /** Where cars come in from the street (and leave, for a two-way entrance). */
  entrance: Rect | null;
  /** How many of the bays are accessible bays (the first ones by the entrance). */
  accessible: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const clear = (a: Rect, b: Rect, gap: number) => a.x + a.w + gap <= b.x + 1e-6 || b.x + b.w + gap <= a.x + 1e-6 || a.y + a.d + gap <= b.y + 1e-6 || b.y + b.d + gap <= a.y + 1e-6;

/** Accessible bays a car park of `n` should have. */
export function accessibleBays(n: number): number {
  const per = bval('parking', 'accessibleBayPer');
  return n >= 10 ? Math.max(1, Math.ceil(n / per)) : 0;
}

/** Bays in one row along the street that drive straight in (a home's few cars). */
function rowAtStreet(area: Rect, count: number, bayW: number, bayL: number, gap: number, avoid: Rect[]): Rect[] {
  const out: Rect[] = [];
  for (let x = area.x; x + bayW <= area.x + area.w + 1e-6 && out.length < count; x += 0.25) {
    const r = { x: r2(x), y: r2(area.y), w: bayW, d: bayL };
    if (r.y + r.d > area.y + area.d + 1e-6) break;
    if (avoid.every((o) => clear(r, o, 0.2)) && out.every((o) => clear(r, o, gap - 1e-6))) out.push(r);
  }
  return out;
}

/**
 * A car park in `area`: a cross aisle along the street edge where cars come in, and aisles running back from it with
 * bays on both sides (single-sided where only that fits). Fills up to `count` bays.
 */
function carPark(area: Rect, count: number, avoid: Rect[]): ParkingLayout {
  const bw = bval('parking', 'bayWidthM'), bl = bval('parking', 'bayLengthM'), aw = bval('parking', 'aisleWidthM');
  const bays: Rect[] = []; const aisles: Rect[] = [];
  const twoWay = count > 20;
  const entranceW = twoWay ? bval('parking', 'twoWayEntranceWidthM') : Math.max(bval('parking', 'drivewayWidthM'), aw / 2);
  // The cross aisle along the street side.
  const cross: Rect = { x: area.x, y: area.y, w: area.w, d: aw };
  if (area.d < aw + bl || area.w < bl + aw) return { bays, aisles, entrance: null, accessible: 0 };
  aisles.push(cross);
  // Bays facing the cross aisle along the far side of the street edge are skipped: the cross aisle is the way in.
  const y0 = area.y + aw, depth = area.y + area.d - y0;
  // Modules across the width: bay | aisle | bay (16 m), or bay | aisle (11 m) at the end.
  let x = area.x;
  while (x < area.x + area.w - 1e-6 && bays.length < count) {
    const left = area.x + area.w - x;
    const double = left >= 2 * bl + aw - 1e-6;
    if (!double && left < bl + aw - 1e-6) break;
    const aisleX = x + bl;
    aisles.push({ x: r2(aisleX), y: r2(y0), w: aw, d: r2(depth) });
    const sides = double ? [x, aisleX + aw] : [x];
    for (let y = y0; y + bw <= area.y + area.d + 1e-6 && bays.length < count; y += bw) {
      for (const sx of sides) {
        if (bays.length >= count) break;
        const b = { x: r2(sx), y: r2(y), w: bl, d: bw };
        if (avoid.every((o) => clear(b, o, 0.3))) bays.push(b);
      }
    }
    x += double ? 2 * bl + aw : bl + aw;
  }
  const entrance = { x: r2(area.x + Math.min(1, Math.max(0, area.w - entranceW))), y: r2(Math.max(0, area.y - 0.3)), w: r2(entranceW), d: 0.3 + aw };
  return { bays, aisles, entrance, accessible: accessibleBays(bays.length) };
}

/**
 * Lays out `count` cars in `area` (open ground in plan metres, the street side at its smaller y). Up to four cars that
 * fit in one row by the street drive straight in; more get a car park with aisles.
 */
export function layoutParking(area: Rect, count: number, avoid: Rect[] = [], homeBay: { widthM: number; depthM: number } = { widthM: 3, depthM: 5.5 }): ParkingLayout {
  if (count <= 0 || area.w <= 0 || area.d <= 0) return { bays: [], aisles: [], entrance: null, accessible: 0 };
  if (count <= 4) {
    const row = rowAtStreet(area, count, homeBay.widthM, homeBay.depthM, 0.3, avoid);
    if (row.length >= count) return { bays: row, aisles: [], entrance: row.length ? { x: row[0]!.x, y: 0, w: r2(row[row.length - 1]!.x + homeBay.widthM - row[0]!.x), d: r2(Math.max(0.3, area.y)) } : null, accessible: 0 };
  }
  const park = carPark(area, count, avoid);
  // A car park that fits fewer than a row by the street would: the row wins.
  const row = rowAtStreet(area, count, homeBay.widthM, homeBay.depthM, 0.3, avoid);
  return row.length > park.bays.length ? { bays: row, aisles: [], entrance: null, accessible: 0 } : park;
}

/** Depth a car park for `count` cars needs on ground `width` wide (for reserving room in front of a building). */
export function parkingDepthFor(count: number, width: number, homeBay: { widthM: number; depthM: number } = { widthM: 3, depthM: 5.5 }): number {
  if (count <= 0) return 0;
  const perRow = Math.floor((width + 0.3) / (homeBay.widthM + 0.3));
  if (count <= 4 && perRow >= count) return homeBay.depthM + 0.5;
  const bw = bval('parking', 'bayWidthM'), bl = bval('parking', 'bayLengthM'), aw = bval('parking', 'aisleWidthM');
  const modules = Math.max(1, Math.floor((width + 1e-6) / (2 * bl + aw)));
  const perBayRow = modules * 2; // bays across one bay-width of depth
  return r2(aw + Math.ceil(count / perBayRow) * bw + 0.5);
}

/** Paved area of a layout (bays and aisles), for the materials list. */
export function pavedArea(p: Pick<ParkingLayout, 'bays' | 'aisles'>): number {
  return r2([...p.bays, ...p.aisles].reduce((s, r) => s + r.w * r.d, 0));
}
