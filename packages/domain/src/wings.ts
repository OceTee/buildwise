/**
 * Larger buildings round a garden court (an L or a U) instead of one long bar: a front wing with rooms both sides of a
 * short hall, and wings behind with a hall lit from the court. The stair and a lobby turn the corner.
 */
import { BUILDING_TYPES, isHouse } from './building';
import { finish } from './design/assemble';
import { bandLength, layBand } from './design/bands';
import { roundRect } from './design/geometry';
import { breakRow, pauseItem, programmeFor } from './design/programme';
import { siteFrame } from './design/site';
import type { Block, Design, DesignBrief, DesignConfig, Plot, Rect, RoomKind } from './design/types';
import { INSTITUTIONAL, institutionalProblems, prisonHall } from './institutional';
import { r2 } from './num';

type Item = Parameters<typeof layBand>[0][number];
interface Bands { core: Item[]; front: Item[]; rear: Item[]; left: Item[]; right: Item[]; lobby: string }
/** A wing shorter than this is a bump, not a wing; a court narrower than this is a light well (m). */
const WING_M = 6, COURT_M = 7;
/** A rectangle `la` along a band running `dir` and `lb` across it. */
const rect = (dir: 'x' | 'y', a: number, b: number, la: number, lb: number): Rect =>
  (dir === 'x' ? { x: a, y: b, w: la, d: lb } : { x: b, y: a, w: lb, d: la });

export function courtPlan(plot: Plot, brief: DesignBrief, cfg: DesignConfig, form: 'l' | 'u', mirror = false): Design | null {
  const info = BUILDING_TYPES[brief.type];
  if (isHouse(brief.type) || info.noCorridor) return null;
  const { envelope, fy0 } = siteFrame(plot, brief, cfg); const x0 = envelope.x, Wmax = envelope.w, Hmax = envelope.y + envelope.d - fy0;
  const P = programmeFor(cfg, brief); if (!P.floors.length || !P.pause) return null;
  const c = P.corridorM; const D = r2(Math.max(cfg.minBandM, info.bands[0]?.[0] ?? 6, brief.storeys > 1 ? cfg.stair.minRunM : 0)); const T = r2(2 * D + c);
  const u = form === 'u'; const sides = u ? 2 * D + c : D;
  if (Wmax < D + c + COURT_M + (u ? c + D : 0) || Hmax < T + WING_M) return null;
  const len = (xs: Item[]) => bandLength(xs, D);
  const pause = P.pause;
  /** One more lounge across the hall in the middle of a stretch that would run too long as laid out (`lead`: hall before the band). */
  const breakHall = (xs: Item[], length: number, lead: number, across: Item[]): Item[] | null => {
    const laid = layBand(xs, { a: 0, b: 0, la: r2(length), lb: D }, 'start', cfg, P.filler); const stops = laid.filter((x) => x.item.name === pause);
    const runs = [-lead, ...stops.map((x) => x.r.a + x.r.la)].map((from, k) => [from, stops[k]?.r.a ?? length] as const).sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]));
    const [from, to] = runs[0]!; if (!prisonHall(to - from, [...xs, ...across].map((i) => i.kind))) return null;
    const at = laid.map((x) => ({ k: xs.indexOf(x.item), off: Math.abs(x.r.a - (from + to) / 2) })).filter((x) => x.k >= (lead ? 0 : 1) && xs[x.k]!.name !== pause && xs[x.k - 1]?.name !== pause).sort((p, q) => p.off - q.off)[0];
    return at ? [...xs.slice(0, at.k), pauseItem(cfg, pause, true), ...xs.slice(at.k)] : null;
  };
  const fill = (from: Item[], max: number) => { const out: Item[] = []; for (const x of [...from]) if (len([...out, x]) <= max + 0.01) { out.push(x); from.splice(from.indexOf(x), 1); } return out; };
  /** The floors sorted into the wings when the front wing's rooms may run `span` metres past the corner. */
  const sort = (span: number, Wl: number): Bands[] | null => {
    const out: Bands[] = [];
    for (const f of P.floors) {
      const all = [...f.front, ...f.rear]; const isCore = (i: Item) => i.kind === 'lift' || (i.kind === 'stair' && i.name !== 'Escape stair');
      const hall = all.find((i) => i.kind === 'lobby'), escape = all.filter((i) => i.name === 'Escape stair'), wet = all.filter((i) => i.kind === 'toilets');
      const rest = all.filter((i) => !isCore(i) && i !== hall && !escape.includes(i) && !wet.includes(i));
      const core = [...all.filter(isCore), ...wet]; const tail = r2(T - len(core)); if (tail < -0.01) return null;
      const front = fill(rest, span - Wl);
      const rear = fill(rest, span - c - len(escape)); core.push(...fill(rest, tail));
      const half = Math.ceil(rest.length / 2); const left = u ? rest.slice(0, half) : rest, right = u ? rest.slice(half) : [];
      out.push({ core, front: breakRow(cfg, front, pause, true), rear: [...breakRow(cfg, rear, pause), ...(u ? [] : escape)], left: breakRow(cfg, left, pause, true), right: [...breakRow(cfg, right, pause, true), ...(u ? escape : [])], lobby: hall?.name ?? pause });
    }
    return out;
  };
  const target = Math.max(0, ...P.floors.map((f) => [...f.front, ...f.rear].find((i) => i.kind === 'lobby')?.target ?? 0));
  const Wl = r2(Math.max(3.4, Math.min(8, target / (D + c))));
  let best: { floors: Bands[]; span: number; wing: number; off: number } | null = null;
  for (let span = Math.max(WING_M, COURT_M + c); span <= Math.min(Wmax - sides - (u ? c : 0), 2 * INSTITUTIONAL.hallM + Wl) + 0.01; span += 0.8) {
    const floors = sort(span, Wl); if (!floors || floors.some((f) => !f.front.length || !f.rear.length)) continue;
    let need = 0, wing = 0;
    for (let g = 0; g < 8; g++) {
      need = r2(Math.max(COURT_M + c, ...floors.map((f) => Math.max(len(f.front) + Wl, len(f.rear) + c)))); wing = r2(Math.max(...floors.map((f) => Math.max(len(f.left), len(f.right)))));
      let cut = false;
      for (const f of floors) for (const [k, length, lead] of [['front', need - Wl + (u ? c : 0), 0], ['left', wing, D], ['right', wing, D]] as const) if (f[k].length) { const xs = breakHall(f[k], length, lead, k === 'front' ? f.rear : []); if (xs) { f[k] = xs; cut = true; } }
      if (!cut) break;
    }
    if (wing < WING_M || T + wing > Hmax + 0.01 || (u && Math.min(...floors.map((f) => f.right.length)) < 1)) continue;
    if (D + need + (u ? c + D : 0) > Wmax + 0.01) continue;
    const off = Math.abs(need + D - (T + wing)); if (!best || off < best.off) best = { floors, span: need, wing, off };
  }
  if (!best) return null;
  const { floors, span, wing } = best; const xr = r2(x0 + D + span); // the right wing's hall starts here
  const yT = r2(fy0 + T); const W = r2(D + span + (u ? c + D : 0));
  const flip = (r: Rect): Rect => (mirror ? { ...r, x: r2(2 * x0 + W - r.x - r.w) } : r);
  const blocks: Block[] = [
    { id: 'b1', name: 'Front wing', x: x0, y: fy0, w: r2(D + span + (u ? c : 0)), d: T }, { id: 'b2', name: u ? 'Left wing' : 'Garden wing', x: x0, y: yT, w: r2(D + c), d: wing },
    ...(u ? [{ id: 'b3', name: 'Right wing', x: xr, y: yT, w: r2(c + D), d: wing }] : []),
  ].map((b) => ({ ...b, ...roundRect(flip(b)), kind: 'house' as const, storeys: floors.length, ridge: b.w >= b.d ? 'x' as const : 'y' as const }));
  const rooms: Parameters<typeof finish>[6] = [];
  floors.forEach((f, s) => {
    const put = (kind: RoomKind, name: string, block: string, r: Rect) => rooms.push({ kind, name, storey: s, block, ...roundRect(flip(r)) });
    /** The hall beside a band, cut where a lounge of that band reaches across it. */
    const halls = (name: string, block: string, dir: 'x' | 'y', at: number, from: number, to: number, cuts: [number, number][]) => {
      let a = from; for (const [x, w] of [...cuts, [to, 0] as [number, number]]) { if (x - a > 0.3) put('corridor', name, block, rect(dir, a, at, r2(x - a), c)); a = r2(x + w); }
    };
    const band = (items: Item[], block: string, dir: 'x' | 'y', at: number, from: number, length: number, end: 'start' | 'end') => {
      const cuts: [number, number][] = [];
      for (const x of layBand(items, { a: from, b: at, la: r2(length), lb: D }, end, cfg, P.filler)) {
        const { a, b, la, lb } = x.r;
        if (x.item.name === pause) { cuts.push([a, la]); put('lobby', pause, block, rect(dir, a, end === 'end' ? b : r2(b - c), la, r2(lb + c))); continue; }
        put(x.item.kind, x.item.name, block, rect(dir, a, b, la, lb));
        if (x.ensuite) put('ensuite', `${x.item.name} ensuite`, block, rect(dir, x.ensuite.a, x.ensuite.b, x.ensuite.la, x.ensuite.lb));
      }
      return cuts;
    };
    const hall = P.corridorNames[s ? 1 : 0]; const xh = r2(x0 + D), end = r2(xr + (u ? c : 0));
    put('lobby', f.lobby, 'b1', { x: xh, y: fy0, w: Wl, d: r2(D + c) });
    band(f.core, 'b1', 'y', x0, fy0, T, 'end');
    halls(hall, 'b1', 'x', r2(fy0 + D), r2(xh + Wl), end, band(f.front, 'b1', 'x', fy0, r2(xh + Wl), end - xh - Wl, 'end'));
    put('corridor', 'Garden hall', 'b1', { x: xh, y: r2(fy0 + D + c), w: c, d: D });
    band(f.rear, 'b1', 'x', r2(fy0 + D + c), r2(xh + c), xr - xh - c, 'start');
    halls('Garden hall', 'b2', 'y', xh, yT, r2(yT + wing), band(f.left, 'b2', 'y', x0, yT, wing, 'end'));
    if (u) {
      put('corridor', 'Garden hall', 'b1', { x: xr, y: r2(fy0 + D + c), w: c, d: D });
      halls('Garden hall', 'b3', 'y', xr, yT, r2(yT + wing), band(f.right, 'b3', 'y', r2(xr + c), yT, wing, 'start'));
    }
  });
  const d = finish(plot, brief, cfg, envelope, {
    key: `${form}-court${mirror ? '-r' : ''}`, name: u ? 'Garden court' : 'Two wings', typology: 'wings',
    blurb: u ? 'Two wings behind the front one enclose a garden court: short halls, lit along their length from the garden, and a lobby at the corner.' : 'Two short wings meet at a lobby and stair on the corner and shelter a garden: the hall of the garden wing is lit all along by it.',
  }, blocks, rooms);
  return institutionalProblems(d).some((p) => /straight line|unbroken row/.test(p)) ? null : d;
}
