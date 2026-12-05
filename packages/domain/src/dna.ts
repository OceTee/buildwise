/**
 * A layout's DNA (brief 5.3): six traits read from the finished design itself, so two options can be compared on what
 * a person would see, not on how they were made.
 *
 *  1. footprint   rectangle, compact square, linear, L, T, U, courtyard, two wings with a link, stepped, round, triangle
 *  2. entrance    front centre, front side, side, through a court or porch
 *  3. circulation central hall, corridor or gallery, open plan, round a courtyard
 *  4. private     bedrooms at the back, beside, upstairs, in a wing of their own
 *  5. stairs      none (one storey), in the entrance hall, at the side, in the middle, split level
 *  6. outdoor     front garden, side garden, back garden, back terrace, inner courtyard, roof terrace
 *
 * Two options shown to the same person may share at most two traits (`DNA_MAX_SHARED`). A trait that does not apply to
 * both (stairs in two bungalows) is not counted as shared.
 */
import type { Design, Rect } from './design';
import { groundRects } from './shape';
import { mainBedrooms } from './links';
import { isHouse } from './building';

export type FootprintShape = 'rectangle' | 'compact' | 'linear' | 'L' | 'T' | 'U' | 'courtyard' | 'two-wings' | 'two-blocks' | 'stepped' | 'round' | 'triangle' | 'cluster';
export type EntranceKind = 'front-centre' | 'front-side' | 'side' | 'court';
export type CirculationKind = 'central-hall' | 'corridor' | 'open-plan' | 'courtyard';
export type PrivateZone = 'back' | 'beside' | 'upstairs' | 'own-wing' | 'none';
export type StairKind = 'none' | 'in-hall' | 'side' | 'central' | 'split-level';
export type OutdoorKind = 'front-garden' | 'side-garden' | 'back-garden' | 'back-terrace' | 'courtyard' | 'roof-terrace';

export interface LayoutDna { footprint: FootprintShape; entrance: EntranceKind; circulation: CirculationKind; private: PrivateZone; stairs: StairKind; outdoor: OutdoorKind }
export const DNA_TRAITS = ['footprint', 'entrance', 'circulation', 'private', 'stairs', 'outdoor'] as const;
export const DNA_MAX_SHARED = 2;

export const DNA_WORDS: { [K in keyof LayoutDna]: Record<LayoutDna[K], string> } = {
  footprint: { rectangle: 'one long block', compact: 'a compact square', linear: 'a long narrow block', L: 'an L', T: 'a T', U: 'a U round a garden', courtyard: 'round a courtyard', 'two-wings': 'two wings and a link', 'two-blocks': 'two separate blocks', stepped: 'stepped blocks', round: 'round', triangle: 'triangular', cluster: 'a cluster of blocks' },
  entrance: { 'front-centre': 'front door in the middle', 'front-side': 'front door to one side', side: 'entered from the side', court: 'entered through a court' },
  circulation: { 'central-hall': 'rooms round a central hall', corridor: 'a gallery or corridor', 'open-plan': 'open plan', courtyard: 'a walk round the courtyard' },
  private: { back: 'bedrooms behind', beside: 'bedrooms beside the living rooms', upstairs: 'bedrooms upstairs', 'own-wing': 'bedrooms in their own wing', none: '' },
  stairs: { none: 'one storey', 'in-hall': 'stair in the entrance hall', side: 'stair at the side', central: 'stair in the middle', 'split-level': 'split levels' },
  outdoor: { 'front-garden': 'garden in front', 'side-garden': 'side garden', 'back-garden': 'back garden', 'back-terrace': 'terrace onto the back garden', courtyard: 'inner courtyard', 'roof-terrace': 'roof terrace' },
};

const CELL = 0.5;
interface Raster { nx: number; ny: number; x0: number; y0: number; v: Uint8Array }

function raster(rects: Rect[]): Raster {
  const x0 = Math.min(...rects.map((r) => r.x)), y0 = Math.min(...rects.map((r) => r.y));
  const nx = Math.max(1, Math.ceil((Math.max(...rects.map((r) => r.x + r.w)) - x0) / CELL)), ny = Math.max(1, Math.ceil((Math.max(...rects.map((r) => r.y + r.d)) - y0) / CELL));
  const v = new Uint8Array(nx * ny);
  for (const r of rects) {
    const i0 = Math.max(0, Math.round((r.x - x0) / CELL)), i1 = Math.min(nx, Math.round((r.x + r.w - x0) / CELL));
    const j0 = Math.max(0, Math.round((r.y - y0) / CELL)), j1 = Math.min(ny, Math.round((r.y + r.d - y0) / CELL));
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) v[j * nx + i] = 1;
  }
  return { nx, ny, x0, y0, v };
}

/** Fills notches narrower than `n` cells (a recessed door, a 0.3 m step) so they do not read as a new shape. */
function close(g: Raster, n: number): Raster {
  const at = (v: Uint8Array, i: number, j: number) => (i < 0 || j < 0 || i >= g.nx || j >= g.ny ? 0 : v[j * g.nx + i]!);
  const dil = new Uint8Array(g.v.length), ero = new Uint8Array(g.v.length);
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) { let on = 0; for (let b = -n; b <= n && !on; b++) for (let a = -n; a <= n && !on; a++) if (at(g.v, i + a, j + b)) on = 1; dil[j * g.nx + i] = on; }
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
    let all = 1; for (let b = -n; b <= n && all; b++) for (let a = -n; a <= n && all; a++) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= g.nx || jj >= g.ny) continue; if (!dil[jj * g.nx + ii]) all = 0; }
    ero[j * g.nx + i] = all && dil[j * g.nx + i] ? 1 : 0;
  }
  for (let k = 0; k < ero.length; k++) if (g.v[k]) ero[k] = 1;
  return { ...g, v: ero };
}

/** Empty regions inside the bounding box: holes (courtyards) and notches open to the outside, with what they touch. */
function regions(g: Raster) {
  const seen = new Uint8Array(g.v.length); const out: { cells: number; edges: Set<'n' | 's' | 'e' | 'w'>; hole: boolean }[] = [];
  for (let s = 0; s < g.v.length; s++) {
    if (g.v[s] || seen[s]) continue;
    const stack = [s]; seen[s] = 1; let cells = 0; const edges = new Set<'n' | 's' | 'e' | 'w'>();
    while (stack.length) {
      const k = stack.pop()!; cells++; const i = k % g.nx, j = (k - i) / g.nx;
      if (j === 0) edges.add('n'); if (j === g.ny - 1) edges.add('s'); if (i === 0) edges.add('w'); if (i === g.nx - 1) edges.add('e');
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= g.nx || jj >= g.ny) continue; const q = jj * g.nx + ii; if (!g.v[q] && !seen[q]) { seen[q] = 1; stack.push(q); } }
    }
    out.push({ cells, edges, hole: edges.size === 0 });
  }
  return out;
}

export function footprintShape(d: Design): FootprintShape {
  if (d.shape?.kind === 'round') return 'round';
  if (d.shape?.kind === 'triangle') return 'triangle';
  const rects = groundRects(d).filter((r) => r.kind === 'house');
  if (!rects.length) return 'rectangle';
  // Separate buildings, nothing joining them: two (or more) blocks.
  const houseBlocks = d.blocks.filter((b) => b.kind === 'house');
  const groups: Rect[][] = [];
  for (const b of houseBlocks) { const hit = groups.filter((g) => g.some((o) => touching(o, b))); const merged = [b, ...hit.flat()]; for (const h of hit) groups.splice(groups.indexOf(h), 1); groups.push(merged); }
  if (groups.length >= 2 && d.shape?.kind !== 'split') return 'two-blocks';
  const g = close(raster(rects), 2);
  const area = (c: number) => c * CELL * CELL;
  const rs = regions(g).filter((r) => area(r.cells) >= (r.hole ? 4 : 3));
  if (rs.some((r) => r.hole)) return 'courtyard';
  // Separate house blocks joined only by a narrow link read as two wings.
  const house = d.blocks.filter((b) => b.kind === 'house');
  const links = house.filter((b) => /gallery|link|walkway/i.test(b.name) && Math.min(b.w, b.d) <= 3.2);
  if (links.length && house.length - links.length >= 2) {
    const wings = house.filter((b) => !links.includes(b));
    const apart = wings.some((a) => wings.some((b) => a !== b && !touching(a, b)));
    if (apart) return 'two-wings';
  }
  const W = g.nx * CELL, D = g.ny * CELL;
  if (!rs.length) { const ar = Math.max(W, D) / Math.max(1, Math.min(W, D)); return ar <= 1.35 ? 'compact' : ar >= 2.4 ? 'linear' : 'rectangle'; }
  if (rs.length === 1) {
    const r = rs[0]!; const corner = (r.edges.has('n') || r.edges.has('s')) && (r.edges.has('e') || r.edges.has('w'));
    return corner ? 'L' : 'U';
  }
  if (rs.length === 2) {
    const sides = rs.map((r) => [...r.edges]);
    const shareSide = sides[0]!.some((e) => sides[1]!.includes(e));
    return shareSide ? 'T' : 'stepped';
  }
  return 'cluster';
}

const touching = (a: Rect, b: Rect) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > -0.05 && Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y) > -0.05;
const shares = (a: Rect, b: Rect, min = 0.6) => {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y);
  return (ox >= min && Math.abs(oy) < 0.15) || (oy >= min && Math.abs(ox) < 0.15);
};

export function layoutDna(d: Design): LayoutDna {
  const footprint = footprintShape(d);
  const house = d.blocks.filter((b) => b.kind === 'house');
  const frontY = Math.min(...house.map((b) => b.y)), backY = Math.max(...house.map((b) => b.y + b.d));
  const x0 = Math.min(...house.map((b) => b.x)), x1 = Math.max(...house.map((b) => b.x + b.w));
  // Entrance: where the front door is on the building, and whether you pass through a court first.
  const door = d.openings.find((o) => o.storey === 0 && o.kind === 'door' && o.external && /front door|main entrance/i.test(o.label));
  let entrance: EntranceKind = 'front-centre';
  if (door) {
    const mid = (door.from + door.to) / 2;
    if (door.dir === 'h') {
      const recess = door.at - frontY;
      if (recess >= 2.4 || /garden hall/i.test(d.rooms.find((r) => r.id === door.roomId)?.name ?? '')) entrance = 'court';
      else entrance = Math.abs(mid - (x0 + x1) / 2) <= (x1 - x0) * 0.2 ? 'front-centre' : 'front-side';
    } else entrance = 'side';
  }
  // Circulation.
  const corridors = d.rooms.filter((r) => r.kind === 'corridor');
  const longest = corridors.reduce((m, r) => Math.max(m, Math.max(r.w, r.d) / Math.max(0.5, Math.min(r.w, r.d))), 0);
  const corrLen = corridors.reduce((m, r) => Math.max(m, Math.max(r.w, r.d)), 0);
  const open = d.rooms.some((r) => r.kind === 'living-kitchen') || d.brief.kitchen === 'open';
  const circ: CirculationKind = footprint === 'courtyard' || footprint === 'round' ? 'courtyard'
    : corridors.some((r) => /gallery/i.test(r.name)) || (longest >= 3.2 && corrLen >= 6) ? 'corridor'
      : open && corridors.reduce((s, r) => s + r.w * r.d, 0) < 0.06 * d.metrics.grossFloorM2 ? 'open-plan' : 'central-hall';
  // Private zone.
  const beds = mainBedrooms(d);
  const up = beds.filter((r) => r.storey > 0).length;
  const pub = d.rooms.filter((r) => r.storey === 0 && ['living', 'living-kitchen', 'dining', 'kitchen'].includes(r.kind));
  const blockOf = (id: string) => d.blocks.find((b) => b.id === id);
  // Buildings other than houses have no bedroom zone: the trait does not apply.
  let priv: PrivateZone = isHouse(d.brief.type) ? 'back' : 'none';
  if (!isHouse(d.brief.type)) { /* none */ } else if (beds.length && up / beds.length >= 0.6) priv = 'upstairs';
  else if (beds.length) {
    const bedBlocks = new Set(beds.map((r) => r.block)); const pubBlocks = new Set(pub.map((r) => r.block));
    const yBeds = beds.reduce((s, r) => s + r.y + r.d / 2, 0) / beds.length, yPub = pub.length ? pub.reduce((s, r) => s + r.y + r.d / 2, 0) / pub.length : frontY;
    // A wing of their own: the bedrooms' blocks hold no living rooms, and either stand apart (across a court or gallery)
    // or reach out sideways past the living rooms rather than sitting squarely behind them.
    const separate = [...bedBlocks].every((b) => !pubBlocks.has(b));
    const pubSpan = pub.length ? [Math.min(...pub.map((r) => r.x)), Math.max(...pub.map((r) => r.x + r.w))] : [x0, x1];
    const bedSpan = [Math.min(...beds.map((r) => r.x)), Math.max(...beds.map((r) => r.x + r.w))];
    const overlapX = Math.max(0, Math.min(pubSpan[1]!, bedSpan[1]!) - Math.max(pubSpan[0]!, bedSpan[0]!)) / Math.max(1, bedSpan[1]! - bedSpan[0]!);
    const apart = [...bedBlocks].some((b) => { const bb = blockOf(b); return !!bb && !house.some((o) => o !== bb && !bedBlocks.has(o.id) && !/gallery|link/i.test(o.name) && shares(o, bb, 1.2)); });
    priv = separate && (apart || overlapX < 0.35) ? 'own-wing' : yBeds - yPub >= 2.5 ? 'back' : 'beside';
  }
  // Stairs.
  let stairs: StairKind = 'none';
  if (d.shape?.kind === 'split') stairs = 'split-level';
  else if (d.storeys > 1) {
    const st = d.rooms.find((r) => r.storey === 0 && r.kind === 'stair');
    const hall = door ? d.rooms.find((r) => r.id === door.roomId) : undefined;
    if (!st) stairs = 'central';
    else if (hall && (hall === st || shares(hall, st, 0.9))) stairs = 'in-hall';
    else {
      const b = blockOf(st.block)!; const onSide = Math.abs(st.x - b.x) < 0.3 || Math.abs(st.x + st.w - (b.x + b.w)) < 0.3;
      stairs = onSide ? 'side' : 'central';
    }
  }
  // Outdoor space: what the house gives most to.
  let outdoor: OutdoorKind;
  const ext = d.elements;
  if (ext.some((e) => /roof terrace/i.test(e.label ?? '') || (e.kind === 'balcony' && e.storey > 0 && e.w * e.d >= 12))) outdoor = 'roof-terrace';
  else if (footprint === 'courtyard' || footprint === 'U' || footprint === 'round') outdoor = 'courtyard';
  else {
    const front = frontY - d.envelope.y, back = d.envelope.y + d.envelope.d - backY, side = d.envelope.w - (x1 - x0);
    const terrace = ext.some((e) => e.storey === 0 && ['veranda', 'pergola'].includes(e.kind) && e.y + e.d / 2 > frontY + (backY - frontY) * 0.6);
    if (front >= Math.max(6, back * 1.2)) outdoor = 'front-garden';
    else if (side >= 4 && side >= back * 0.8) outdoor = 'side-garden';
    else outdoor = terrace ? 'back-terrace' : 'back-garden';
  }
  return { footprint, entrance, circulation: circ, private: priv, stairs, outdoor };
}

/** Traits two layouts share (a trait that does not apply to both, like stairs in two bungalows, is not counted). */
export function sharedTraits(a: LayoutDna, b: LayoutDna): (keyof LayoutDna)[] {
  return DNA_TRAITS.filter((t) => a[t] === b[t] && !(t === 'stairs' && a.stairs === 'none') && !(t === 'private' && a.private === 'none'));
}
export const dnaDifferent = (a: LayoutDna, b: LayoutDna) => sharedTraits(a, b).length <= DNA_MAX_SHARED;
export const dnaKey = (x: LayoutDna) => DNA_TRAITS.map((t) => x[t]).join('|');

/** In a few words, how `a` differs from `b` (for "why it differs" lines). */
export function dnaDifference(a: LayoutDna, b: LayoutDna): string[] {
  return DNA_TRAITS.filter((t) => a[t] !== b[t]).map((t) => (DNA_WORDS[t] as Record<string, string>)[a[t]]!);
}

/**
 * Genuinely different, as the page and the scores use it. Houses: the brief's DNA rule (at most two of the six traits
 * shared, 5.3). Other buildings, whose rooms are set by their use (classrooms, wards, shops), are told apart the way the
 * brief's difference check looks at them (5.7, "different at a glance"): at least two of outline, roof form, entrance
 * and where the outdoor space is must differ. Either way the two must not be near twins (checked by the caller).
 */
export function genuinelyDifferent(a: Design, b: Design, da: LayoutDna = layoutDna(a), db: LayoutDna = layoutDna(b)): boolean {
  if (isHouse(a.brief.type)) return dnaDifferent(da, db);
  const flat = (d: Design) => (['flat', 'hidden'].includes(d.roof.kind) ? 'flat' : d.roof.kind);
  const diffs = [da.footprint !== db.footprint, flat(a) !== flat(b), da.entrance !== db.entrance, da.outdoor !== db.outdoor].filter(Boolean).length;
  return diffs >= 2;
}
