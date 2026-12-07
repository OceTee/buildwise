/** Hub plans: houses of one to three storeys on a three-by-three grid round a central hall, with no corridors. */

import { affinity } from '../adjacency';
import { isHouse } from '../building';
import { round } from '../num';
import { finish } from './assemble';
import { BEDROOM_RATIO, arrange, bandLength, baseWidth, ensuiteName, layBand } from './bands';
import { cmInside, flipIn, roundRect } from './geometry';
import { item, programme, type Item } from './programme';
import { siteFrame } from './site';
import { WET, type Block, type Design, type DesignBrief, type DesignConfig, type Placed, type Plot, type Rect, type RoomKind, type RuledKind } from './types';

interface HubVariant {
  key: string; name: string; livingW: number; mirror: boolean; blurb: string;
  /** How far the living-room wing projects in front of the entrance (m), and how far the back wing runs past the side. */
  project: number; wing: number;
  /** Storeyed houses: the living room is a single-storey pavilion stepping forward of the two-storey house. */
  pavilion?: boolean;
  /** The back wing runs past both sides (a T), breaking each long side wall, instead of one side (an L). */
  wingBoth?: boolean;
  /** Wider dining and more depth in the front rooms for entertaining. */
  diningW?: number;
  frontDepthM?: number;
  entryCourt?: boolean;
}
export const HUB_VARIANTS: HubVariant[] = [
  {
    key: 'hub', name: 'Central hall', livingW: 4.8, mirror: false, project: 1.8, wing: 2.4, wingBoth: true,
    blurb: 'The living room steps forward as its own wing and the entrance sits in the recess beside it; inside, the hall opens to the '
      + 'living and dining rooms, and behind it a small lobby leads to the bedrooms and the master suite at the quiet back. No corridors.',
  },
  {
    key: 'hub-generous', name: 'Garden wing', livingW: 5.4, mirror: true, project: 1.2, wing: 3.0,
    blurb: 'A forward living-room wing and a recessed entrance at the front; across the back, a bedroom wing that runs out past the side '
      + 'of the house into the garden, making an L round a side terrace.',
  },
  {
    key: 'hub-pavilion', name: 'Living pavilion', livingW: 5.4, mirror: true, project: 2.4, wing: 2.4, wingBoth: true, pavilion: true,
    blurb: 'The living room is a single-storey pavilion stepping well forward of the two-storey house, under its own lower roof, with tall '
      + 'glass to the garden side; you arrive beside it into the hall, and every bedroom is upstairs in the main house.',
  },
  {
    key: 'hub-compact', name: 'Compact hall', livingW: 4.2, mirror: false, project: 0, wing: 0,
    blurb: 'The most economical form: one compact block, hall at the centre and rooms all round it in three rows, every bedroom a step '
      + 'from its lobby.',
  },
];
export const HOSTING_VARIANT: HubVariant = {
  key: 'hub-hosting', name: 'Wide living and dining', livingW: 5.7, diningW: 3.75, frontDepthM: 5.4,
  mirror: false, project: 0, wing: 0,
  blurb: 'A broad front with room for a larger dining table and seating area, arranged around a central entrance.',
};
export const ENTRY_COURT_VARIANT: HubVariant = {
  key: 'hub-entry-court', name: 'Entry Court House', livingW: 4.8, mirror: false, project: 2.1, wing: 0,
  entryCourt: true, blurb: 'The living and dining wings frame an open-air court, with the front door set between them at the back of the court.',
};

/**
 * Hub plans (houses of one to three storeys) on a three-by-three grid, the way architects lay out a compact house.
 * Front row: living room, entrance hall (guest WC in its front corner, away from food), dining room, each lit from
 * the street. Middle row: bedrooms and bathroom on one side; in the middle a short square lobby (one storey) or the
 * stair with a small hall each side; kitchen and stores on the other side. Back row: two suites whose doors open
 * off the end of the lobby, so circulation stops there instead of running on. Upstairs the same grid: the family
 * lounge over the entrance hall, bedrooms all round, the master suite across the back. No corridors anywhere.
 */
export function hubPlan(plot: Plot, brief: DesignBrief, cfg: DesignConfig, v: HubVariant): Design | null {
  if (!isHouse(brief.type)) return null;
  if (v.pavilion && brief.storeys < 2) return null;
  const { envelope: site, fy0 } = siteFrame(plot, brief, cfg);
  const envelope = cmInside(site);
  const floors = programme(cfg, brief);
  const S = floors.length;
  const stairW = cfg.stair.widthM; const run = cfg.stair.minRunM;
  const ens = cfg.rooms.ensuite;
  // Column widths: living side, the centre (lobby, or stair with a hall each side), the dining/kitchen side.
  const hasLift = floors.some((f) => [...f.front, ...f.rear].some((i) => i.kind === 'lift'));
  // The centre: a lobby (one storey), or the stair with a hall each side (and a lift beside it when asked for).
  const c = S === 1 ? 2.4 : round(stairW + 2 * 1.2 + (hasLift ? 2.4 - 1.2 : 0), 2);
  const R = v.diningW ?? 3.6;
  // Upstairs the living-room column holds bedrooms with an ensuite strip: a little wider in storeyed houses.
  const W = round(Math.min(envelope.w, v.livingW + (S > 1 && v.livingW < 5.4 ? 0.6 : 0) + c + R), 2);
  const L = round(W - c - R, 2);
  if (L < 4.2 - 1e-6) return null;
  const split = round(L + c / 2, 2); // the back row divides under the middle of the centre column

  // ---- the programme, floor by floor, into cells
  type Cells = {
    fl: Item[]; fr: Item[]; ml: Item[]; mr: Item[]; bl: Item[]; br: Item[]; hub: 'hall' | 'lounge' | 'none'; mlSuite?: boolean;
    /** The middle suite's room takes the outside wall (rooms stand in front of and behind it). */
    mlOuter?: boolean;
    /** Upstairs: the lounge over the entrance hall, as the programme asked for it. */
    loungeItem?: Item;
  };
  const isMaster = (i: Item) => !!i.withEnsuite || i.kind === 'master';
  const ground = [...floors[0]!.front, ...floors[0]!.rear].filter((i) => i.kind !== 'stair' && i.kind !== 'lift');
  // Takes up to `n` of the items that match out of `xs`.
  const take = (xs: Item[], pred: (i: Item) => boolean, n = Infinity) => {
    const out: Item[] = [];
    for (const i of [...xs]) if (out.length < n && pred(i)) { out.push(i); xs.splice(xs.indexOf(i), 1); }
    return out;
  };
  const g = [...ground];
  const living = take(g, (i) => i.kind === 'living' || i.kind === 'living-kitchen');
  if (!living.length) return null;
  const wc = take(g, (i) => i.kind === 'wc', 1);
  const dining = take(g, (i) => i.kind === 'dining');
  const kitchen = take(g, (i) => i.kind === 'kitchen');
  const service = take(g, (i) => i.kind === 'store' || i.kind === 'laundry');
  const loud = take(g, (i) => i.kind === 'gaming' || i.kind === 'cinema' || i.kind === 'gym');
  const lounges = take(g, (i) => i.kind === 'lounge');
  const open = living[0]!.kind === 'living-kitchen';
  const cells: Cells[] = [];
  let twoRows = false;
  if (S === 1) {
    const master = take(g, isMaster, 1);
    const beds = take(g, (i) => i.kind === 'bedroom');
    const baths = take(g, (i) => i.kind === 'bathroom');
    // The master across the back; the next bedroom beside it (with an ensuite when there is a second bathroom).
    const br = beds.length ? [beds.shift()!] : [];
    const brEns = baths.length > 1 ? baths.pop()! : null;
    // With an open-plan kitchen there is no dining room for the front-right cell: a bedroom takes it (lit from the
    // street, off the entrance hall), the bathroom goes behind it and the stores behind the kitchen as its pantry.
    const frontBed = open && !dining.length && !lounges.length && beds.length ? [beds.shift()!] : [];
    cells.push({
      fl: living, fr: dining.length ? dining : lounges.length ? [lounges.shift()!] : frontBed.length ? frontBed : [item(cfg, 'study', 'Study')],
      ml: arrange(frontBed.length ? [...service, ...beds, ...lounges, ...g, ...loud] : [...beds, ...baths, ...lounges, ...g], living[0]!.kind),
      mr: frontBed.length ? [...baths] : [...kitchen, ...loud, ...service],
      bl: master, br: brEns ? [{ ...br[0]!, withEnsuite: true }] : br, hub: 'hall',
    });
  } else {
    // The guest WC off the stair hall at the start of the middle-left stack (behind its own lobby, with a window).
    // The guest bedroom downstairs is an ensuite suite; a study and a family room when there is a back row.
    const guestBed = take(g, (i) => i.kind === 'bedroom', 1).map((i) => ({ ...i, name: 'Guest bedroom', withEnsuite: true }));
    take(g, (i) => i.kind === 'bathroom', 1); // its bathroom becomes the guest ensuite
    // Noisy rooms (cinema, gym, games) stay on the ground floor of a two-storey house, by the family room and away
    // from every bedroom; a third floor keeps its own.
    if (S === 2) {
      for (const f of floors.slice(1)) for (const band of [f.front, f.rear]) {
        for (let i = band.length - 1; i >= 0; i--) if (['cinema', 'gym', 'gaming'].includes(band[i]!.kind)) loud.push(...band.splice(i, 1));
      }
    }
    const social = [...lounges];
    const study = take(g, (i) => i.kind === 'study', 1);
    const upBeds = floors.slice(1).reduce((n, f) => Math.max(n, [...f.front, ...f.rear].filter((i) => i.kind === 'bedroom' || isMaster(i)).length), 0);
    // Over a living pavilion the upper floor loses its front corner, so it needs four bedrooms to fill the rest;
    // with fewer, the leftover cells (and the ground floor under them) would only hold filler rooms.
    if (v.pavilion && upBeds < 4) return null;
    twoRows = !v.pavilion && upBeds <= 3 && social.length + study.length + g.length + loud.length <= 1 && !loud.length;
    if (twoRows) {
      cells.push({
        fl: living, fr: dining.length ? dining : [social.length ? social.shift()! : item(cfg, 'lounge', 'Family lounge')],
        // Without a guest suite the middle-left cell holds a study (asked for or not) and the guest WC, not a big store.
        ml: guestBed.length ? guestBed : (() => {
          const first = [...study, ...social, ...g].slice(0, 1);
          return (first.length ? first : [item(cfg, 'study', 'Study')]).concat(wc.splice(0));
        })(),
        mlSuite: guestBed.length > 0,
        mr: [...kitchen, ...service], bl: [], br: [], hub: 'hall',
      });
    } else if (loud.length) {
      // With noisy rooms: the guest suite in the middle row, the family room behind it, the noisy rooms behind the
      // kitchen, so no bedroom shares a wall with them.
      cells.push({
        fl: living, fr: dining.length ? dining : [social.length ? social.shift()! : item(cfg, 'lounge', 'Family lounge')],
        ml: guestBed.length ? guestBed : [...study], mlSuite: guestBed.length > 0, mlOuter: true,
        mr: [...kitchen, ...loud.slice(1), ...service],
        bl: social.length ? [social.shift()!] : [item(cfg, 'lounge', 'Family room')], br: loud.slice(0, 1), hub: 'hall',
      });
    } else {
      cells.push({
        fl: living, fr: dining.length ? dining : [social.length ? social.shift()! : item(cfg, 'lounge', 'Family lounge')],
        ml: [...wc.splice(0).map((w) => ({ ...w, lobby: true })), ...(study.length ? study : [item(cfg, 'study', 'Study')])], mr: [...kitchen, ...service],
        bl: social.length ? [social.shift()!] : [item(cfg, 'lounge', 'Family room')],
        // Never a bedroom the brief did not ask for (it would change the count): a guest lounge fills the cell.
        br: guestBed.length ? guestBed : social.length ? [social.shift()!] : [item(cfg, 'lounge', 'Guest lounge')],
        hub: 'hall',
      });
    }
    const unplacedStudy = guestBed.length && (twoRows || loud.length) ? study : [];
    const leftover = [...social, ...g, ...unplacedStudy];
    for (const f of floors.slice(1)) {
      const items = [...f.front, ...f.rear, ...(cells.length === 1 ? leftover : [])].filter((i) => i.kind !== 'stair' && i.kind !== 'lift');
      const lounge = take(items, (i) => i.kind === 'lounge', 1);
      const master = take(items, isMaster, 1);
      const beds = take(items, (i) => i.kind === 'bedroom');
      const baths = take(items, (i) => i.kind === 'bathroom' || i.kind === 'wc');
      const rest = items;
      // The master suite across the quiet back; bedrooms in the front corners (balconies to the street), then the back
      // right, then the middle. Every bedroom has its own ensuite in a strip along its outer wall.
      const ensuite = (xs: Item[]) => xs.map((i) => (i.kind === 'bedroom' ? { ...i, withEnsuite: true } : i));
      if (twoRows) {
        // Two rows: the master suite in the middle row beside the landing, bedrooms in the front corners.
        const fl2 = ensuite(beds.splice(0, 1)); const fr2 = ensuite(beds.splice(0, 1));
        const ms = master.length ? master : ensuite(beds.splice(0, 1));
        // The front-right bedroom is too narrow for an ensuite strip: its ensuite sits behind it, at the top of the
        // right-hand stack, with the shared bathroom after it.
        const frEns = fr2[0] && R - 1.8 < 3.0 ? [{ ...item(cfg, 'ensuite', `${fr2[0].name} ensuite`) }] : [];
        cells.push({
          fl: fl2.length ? fl2 : rest.splice(0, 1), fr: fr2.length ? fr2 : rest.splice(0, 1), ml: ms, mlSuite: true,
          mr: [...frEns, ...baths.splice(0, 1), ...beds, ...baths, ...rest], bl: [], br: [], hub: 'lounge', loungeItem: lounge[0],
        });
        continue;
      }
      const bl = master.length ? master : ensuite(beds.splice(0, 1));
      // Over a living pavilion there is only its roof.
      const fl = v.pavilion ? [] : ensuite(beds.splice(0, 1)); const fr = ensuite(beds.splice(0, 1));
      const br = ensuite(beds.splice(0, 1)); const ml = beds.splice(0, 1);
      // With every bedroom ensuite, one bathroom stays shared (for the family lounge and guests) in the middle row.
      const shared = baths.splice(0, 1);
      const extra = [...beds, ...rest];
      const frEns = fr[0] && fr[0].kind === 'bedroom' && R - 1.8 < 3.0 ? [item(cfg, 'ensuite', `${fr[0].name} ensuite`)] : [];
      // A middle cell left over in front of the master suite becomes its private sitting room (the ground floor
      // already has the study), rather than a second study.
      const mlRoom = ml.length ? [...ml, ...extra.splice(0, 1)] : extra.splice(0, 1);
      if (!mlRoom.length && master.length) mlRoom.push(item(cfg, 'lounge', "Master's lounge"));
      cells.push({
        fl: v.pavilion ? [] : fl.length ? fl : extra.splice(0, 1), fr: fr.length ? fr : extra.splice(0, 1),
        ml: mlRoom,
        mr: [...frEns, ...shared, ...extra.splice(0)],
        bl, br: br.length ? br : extra.splice(0, 1), hub: 'lounge', loungeItem: lounge[0],
      });
    }
  }
  // Keep the middle row shallow: stores and the laundry move from the kitchen side to the other side while that helps.
  for (const k of cells) {
    if (k.mlSuite) continue;
    for (let guard = 0; guard < 4; guard++) {
      const i = k.mr.findIndex((x, n) => n > 0 && (x.kind === 'store' || x.kind === 'laundry'));
      // Only while it helps: the other side must still end up shallower than the kitchen side was.
      if (i < 0 || bandLength(k.mr, R) <= bandLength(k.ml, L) + 0.6 || bandLength(k.ml, L) + baseWidth(k.mr[i]!, L) >= bandLength(k.mr, R) - 1e-6) break;
      k.ml.push(...k.mr.splice(i, 1));
    }
  }
  // Beside a lift the hall only starts behind its shaft: upstairs the rooms that need the hall go to the back of that stack.
  if (hasLift) for (const k of cells.slice(1)) {
    const rank = (i: Item) => (i.kind === 'ensuite' ? 0 : i.kind === 'store' || i.kind === 'laundry' ? 2 : WET.has(i.kind) ? 3 : 1);
    k.mr = [...k.mr].sort((x, y) => rank(x) - rank(y) || y.target - x.target);
    const end = k.mr[k.mr.length - 1]; if (end && WET.has(end.kind) && end.kind !== 'ensuite') k.mr[k.mr.length - 1] = { ...end, pinEnd: true };
  }
  // A stack whose first room would fight the room in front of it (a bathroom behind an open kitchen) starts with a
  // store as a buffer, taken from the other side's stores when there are any.
  for (const k of cells) {
    if (k.mlSuite || !k.ml[0] || !k.fl[0] || affinity(k.fl[0].kind, k.ml[0].kind) > -2) continue;
    const i = k.mr.findIndex((x) => x.kind === 'store');
    k.ml.unshift(i >= 0 ? k.mr.splice(i, 1)[0]! : item(cfg, 'store', 'Store'));
  }
  // Empty cells get something useful (the block's floor is always filled).
  const fill = (xs: Item[], name: string, kind: RuledKind = 'study') => (xs.length ? xs : [item(cfg, kind, name)]);

  // ---- depths: the front row from its rooms, the middle row from its stacks (and the stair), the back from the suites
  const front = (xs: Item[], w: number) => Math.max(0, ...xs.map((i) => Math.max(i.minDim, i.target / w, i.min / w)));
  const f = round(Math.min(5.4, Math.max(v.frontDepthM ?? 3.6, ...cells.flatMap((k) => [front(k.fl, L), front(k.fr, R)]), wc.length ? 1.8 + 1.2 : 0)), 2);
  // A suite in the middle row: its room's target area across the column (less the ensuite strip), but never so deep that
  // the stair halls beside it would run past a passage's limit, as long as the room keeps its minimum area.
  const suiteLen = (xs: Item[], w: number) => Math.max(0, ...xs.map((i) => {
    const inner = Math.max(1, w - (w - 1.8 >= 3.6 ? 1.8 : ens.minDimM));
    const want = (isMaster(i) ? cfg.rooms.master.targetM2 : i.target) / inner;
    return Math.max(i.minDim, i.min / inner, Math.min(want, cfg.maxHousePassageM));
  }));
  const stacks = (k: Cells) => ({ ml: fill(k.ml, 'Study'), mr: fill(k.mr, 'Store', 'store') });
  const rowDepth = () => round(Math.max(S > 1 ? run : 2.4,
    ...cells.flatMap((k) => [k.mlSuite ? suiteLen(k.ml, L) : bandLength(stacks(k).ml, L), bandLength(stacks(k).mr, R)])), 2);
  let m = rowDepth();
  // A middle row past its limit (a bungalow's lobby running on, or beside the stair a landing needed behind it) first
  // lets its secondary rooms (stores, laundry, study, lounges, leisure) drop to their minimum size, and a bungalow then
  // every room in the side stacks; the band hands any spare length back when it is laid out.
  const limit = S > 1 ? cfg.maxHousePassageM : cfg.maxHouseHallM;
  const SECONDARY: ReadonlySet<RoomKind> = new Set(['store', 'laundry', 'study', 'lounge', 'gym', 'gaming', 'cinema']);
  const tighten = (ok: (i: Item) => boolean) => {
    const t = (xs: Item[]) => xs.map((i) => (!i.fixedW && ok(i) ? { ...i, target: i.min } : i));
    for (const k of cells) { if (!k.mlSuite) k.ml = t(k.ml); k.mr = t(k.mr); }
    m = rowDepth();
  };
  if (m > limit + 1e-6) tighten((i) => SECONDARY.has(i.kind));
  if (m > limit + 1e-6) tighten((i) => (S === 1 ? true : i.kind === 'kitchen'));
  // Beside the stair the halls stay short: a middle row deeper than a passage may run gets a proper landing behind.
  if (S > 1 && m > cfg.maxHousePassageM + 1e-6) m = round(Math.max(m, run + (hasLift ? Math.max(1.6, cfg.corridorM) : cfg.corridorM)), 2);
  if (S === 1 && m > cfg.maxHouseHallM + 1e-6) return null;
  // Back row: two suites, the left one from the house's side to the middle of the centre column, the right one on to
  // the other side, each wider by however far the wing runs past that side. A bedroom gives up a strip on its outer
  // side for the ensuite and wardrobe; other rooms take the whole width.
  const backIt = (k: Cells, s: number): [Item, Item] => [
    fill(k.bl, s === 0 && S > 1 ? 'Family room' : 'Study', s === 0 && S > 1 ? 'lounge' : 'study')[0]!,
    fill(k.br, 'Study')[0]!,
  ];
  const areaOf = (i: Item) => (i.kind === 'master' ? cfg.rooms.master.targetM2 : i.target);
  const strip = (i: Item, w: number) => (i.kind === 'master' || i.kind === 'bedroom' ? (w - 1.8 >= 3.6 ? Math.max(ens.minDimM, 1.8) : ens.minDimM) : 0);
  const depthFor = (eL: number, e: number) => round(Math.min(5.0, Math.max(3.6, ...cells.flatMap((k, s) => backIt(k, s).map((i, n) => {
    const w = n === 0 ? split + eL : W - split + e;
    return Math.max(i.minDim, areaOf(i) / Math.max(1, w - strip(i, w)));
  })))), 2);
  // The back wing runs past the side walls (both sides for a T, one for an L), but only as far as its rooms can use
  // (a room up to 1.6 times its target area), and at least 1.2 m so the form still reads.
  const spare = Math.max(0, envelope.w - W);
  const maxL = twoRows || !v.wingBoth ? 0 : round(Math.min(v.wing / 2, spare / 2), 2);
  const maxR = twoRows ? 0 : v.wingBoth ? maxL : round(Math.min(v.wing, spare), 2);
  let b = twoRows ? 0 : depthFor(maxL, maxR);
  let eL = maxL; let e = maxR;
  if (b > 0 && maxR > 0) {
    const need = (w0: number, n: 0 | 1) => Math.max(0, ...cells.map((k, s) => {
      const i = backIt(k, s)[n];
      const want = Math.max(i.minDim, (1.6 * areaOf(i)) / b);
      return want + strip(i, want + 1.8) - w0;
    }));
    const ext = (x: number, max: number) => round(Math.min(max, Math.max(Math.min(1.2, max), x)), 2);
    if (v.wingBoth) eL = e = ext(Math.max(need(split, 0), need(W - split, 1)), maxL);
    else e = ext(need(W - split, 1), maxR);
    b = depthFor(eL, e);
  }
  // Form: the living-room column projects in front of the rest (the entrance sits in the recess beside it).
  const p = round(v.project, 2);
  if (fy0 + p + f + m + b > envelope.y + envelope.d + 1e-6) return null;
  // A bedroom in a side stack is as deep as the column is wide allows, at most 1.6 : 1 (a 5.4 m column with a 2.7 m
  // bedroom reads as a strip). Where the plot's depth, the hall limit and the coverage limit all allow, the middle row
  // deepens to give it that; the band hands the extra to the bedroom first.
  const proportioned = (xs: Item[], w: number) => xs.map((i) => (!i.fixedW && !i.withEnsuite && (i.kind === 'bedroom' || i.kind === 'master')
    ? { ...i, target: Math.max(i.target, (w * w) / BEDROOM_RATIO) } : i));
  const mPref = round(Math.max(m, ...cells.flatMap((k) => [
    k.mlSuite ? 0 : bandLength(proportioned(stacks(k).ml, L), L), bandLength(proportioned(stacks(k).mr, R), R),
  ])), 2);
  const o = cfg.outbuilding;
  const coverUpper = (W + eL + e) * (p + f + mPref + b) + (brief.bq ? o.roomD * (o.roomW + o.showerW) : 0);
  if (mPref > m + 1e-6 && mPref <= limit && m <= limit
    && fy0 + p + f + mPref + b <= envelope.y + envelope.d + 1e-6
    && coverUpper <= (cfg.maxCoveragePct / 100) * plot.widthM * plot.depthM) m = mPref;

  const x0 = round(envelope.x + eL, 3); const yF = fy0; const yFC = round(fy0 + p, 3); const yM = round(yFC + f, 3); const yB = round(yM + m, 3);
  const bk = (id: string, name: string, r: Rect): Block => ({ id, name, kind: 'house', storeys: S, ...roundRect(r), ridge: r.w >= r.d ? 'x' : 'y' });
  const xC0 = round(x0 + L, 3);
  let houseBlocks: Block[] = p > 0
    ? [bk('b1', 'Living wing', { x: x0, y: yF, w: L, d: p + f + m }), bk('b2', 'House', { x: xC0, y: yFC, w: W - L, d: f + m })]
    : [bk('b1', 'House', { x: x0, y: yF, w: W, d: f + m })];
  if (v.entryCourt) {
    const right = round(xC0 + c, 3);
    houseBlocks = [
      bk('b1', 'Living wing', { x: x0, y: yF, w: L, d: p + f + m }),
      bk('b2', 'Entrance and hall', { x: xC0, y: yFC, w: c, d: f + m }),
      bk('b3', 'Dining wing', { x: right, y: yF, w: R, d: p + f + m }),
    ];
  }
  const wingBlock = () => bk('b4', 'Bedroom wing', { x: x0 - eL, y: yB, w: W + eL + e, d: b });
  if (v.pavilion) {
    // A single-storey living pavilion in front; the two-storey house is the hall-and-dining block and the rows behind.
    houseBlocks = [
      { ...bk('b1', 'Living pavilion', { x: x0, y: yF, w: L, d: p + f }), storeys: 1 },
      bk('b2', 'House', { x: xC0, y: yFC, w: W - L, d: f }),
      ...(eL + e > 0 && b > 0
        ? [bk('b3', 'Main house', { x: x0, y: yM, w: W, d: m }), wingBlock()]
        : [bk('b3', 'Main house', { x: x0, y: yM, w: W, d: m + b })]),
    ];
  } else if (b > 0) {
    if (p === 0 && e === 0) houseBlocks = [bk('b1', 'House', { x: x0, y: yF, w: W, d: f + m + b })];
    else houseBlocks.push(wingBlock());
  }
  const rooms: Placed[] = [];
  const put = (kind: RoomKind, name: string, s: number, r: Rect) => {
    if (r.w > 0.05 && r.d > 0.05) rooms.push({ kind, name, storey: s, block: 'b1', ...roundRect(r) });
  };
  const xL = x0; const xC = round(x0 + L, 3); const xR = round(xC + c, 3); const xS = round(x0 + split, 3);
  // A stack of rooms front to back in a column (the centre is on `side`).
  const stack = (items: Item[], x: number, w: number, s: number, side: 'start' | 'end') => {
    for (const p of layBand(items, { a: yM, b: x, la: m, lb: w }, side, cfg, { big: null, small: { kind: 'store', name: 'Store' } })) {
      put(p.item.kind, p.item.name, s, { x: p.r.b, y: p.r.a, w: p.r.lb, d: p.r.la });
      if (p.ensuite) put('ensuite', ensuiteName(p.item), s, { x: p.ensuite.b, y: p.ensuite.a, w: p.ensuite.lb, d: p.ensuite.la });
    }
  };
  // A suite: the room on the inner side (towards the centre), its ensuite and wardrobe in a strip on the outer side.
  const suite = (it: Item | undefined, x: number, w: number, y: number, d: number, s: number, innerRight: boolean) => {
    if (!it) return;
    const wantsEns = !!it.withEnsuite || it.kind === 'master';
    // A 1.8 m strip, or the 1.5 m minimum when the room would otherwise be narrower than 3.6 m.
    const strip = round(w - 1.8 >= 3.6 ? Math.max(ens.minDimM, 1.8) : ens.minDimM, 2);
    const bedroomish = it.kind === 'master' || it.kind === 'bedroom';
    if (!bedroomish || w - strip < Math.max(it.minDim, 3.0)) { put(it.kind, it.name, s, { x, y, w, d }); return; }
    const sx = innerRight ? x : x + w - strip; const rx = innerRight ? x + strip : x;
    put(it.kind, it.name, s, { x: rx, y, w: w - strip, d });
    if (wantsEns) {
      const ed = round(Math.min(d - 1.2, Math.max(ens.minDimM, ens.targetM2 / strip)), 2);
      put('ensuite', it.kind === 'master' ? 'Ensuite' : `${it.name} ensuite`, s, { x: sx, y: innerRight ? y + d - ed : y, w: strip, d: ed });
      put('store', it.kind === 'master' ? 'Walk-in wardrobe' : 'Wardrobe', s, { x: sx, y: innerRight ? y : y + ed, w: strip, d: d - ed });
    } else {
      put('store', 'Wardrobe', s, { x: sx, y, w: strip, d });
    }
  };
  // One room filling a front-row cell (a bedroom upstairs may take an ensuite along its outer side).
  const cell = (xs: Item[], x: number, w: number, y: number, d: number, s: number, outerLeft: boolean, fallback: string) => {
    const it = xs[0] ?? item(cfg, 'study', fallback);
    if (it.withEnsuite) { suite(it, x, w, y, d, s, outerLeft); return; }
    put(it.kind, it.name, s, { x, y, w, d });
  };
  cells.forEach((k, s) => {
    // Front row: the living-room column runs forward by the projection; the hall and the right column start behind it.
    // Upstairs the living wing's projection is a loggia (a covered terrace under the wing's roof): the room behind it
    // starts on the house's front line, so it is no deeper than the rooms beside it.
    if (!(v.pavilion && s > 0)) cell(k.fl, xL, L, s > 0 ? yFC : yF, s > 0 ? f : p + f, s, true, 'Study');
    const courtSide = v.entryCourt && s === 0;
    cell(k.fr, xR, R, courtSide ? yF : yFC, courtSide ? f + p : f, s, false, 'Study');
    if (s === 0) {
      // The entrance hall; the guest WC in its front corner on the side away from food.
      const foodLeft = open; const foodRight = k.fr[0]?.kind === 'dining' || k.fr[0]?.kind === 'kitchen';
      if (wc.length) {
        // A bungalow's guest WC: the hall's front corner (a window to the street), on the side away from food.
        const wcX = foodLeft && !foodRight ? xR - 1.2 : xC;
        put('wc', wc[0]!.name, 0, { x: wcX, y: yFC, w: 1.2, d: 1.8 });
        put('corridor', 'Entrance hall', 0, { x: wcX === xC ? xC + 1.2 : xC, y: yFC, w: c - 1.2, d: 1.8 });
        put('corridor', 'Hall', 0, { x: xC, y: yFC + 1.8, w: c, d: f - 1.8 });
      } else {
        put('corridor', 'Entrance hall', 0, { x: xC, y: yFC, w: c, d: f });
      }
    } else {
      const li = k.loungeItem;
      put('lounge', li && li.name !== 'Upstairs lounge' ? li.name : 'Family lounge', s, { x: xC, y: yFC, w: c, d: f });
    }
    // Middle row: the side stacks, and the lobby or the stair with a hall each side.
    if (k.mlSuite) suite(k.ml[0], xL, L, yM, m, s, !k.mlOuter);
    else stack(fill(k.ml, 'Study'), xL, L, s, 'end');
    stack(fill(k.mr, 'Store', 'store'), xR, R, s, 'start');
    if (S === 1) {
      put('corridor', 'Bedroom lobby', 0, { x: xC, y: yM, w: c, d: m });
    } else {
      // The stair with a short hall each side; behind them (when the row is deeper than the stair) a cross landing that
      // reaches the back row, or in a two-row house a store. The halls never run on past the stair.
      const sx = round(xC + 1.2, 3);
      const deep = m - run >= Math.min(1.0, cfg.corridorM) - 1e-6 && m > cfg.maxHousePassageM;
      const hallD = deep ? run : m;
      put('corridor', s === 0 ? 'Stair hall' : 'Landing', s, { x: xC, y: yM, w: 1.2, d: hallD });
      put('stair', 'Stair', s, { x: sx, y: yM, w: stairW, d: deep ? run : m });
      if (hasLift) {
        // The lift at the front of the right-hand side, opening onto the hall; a short hall behind it.
        put('lift', 'Lift', s, { x: sx + stairW, y: yM, w: 2.4, d: 2.4 });
        put('corridor', s === 0 ? 'Stair hall' : 'Landing', s, { x: sx + stairW, y: yM + 2.4, w: 2.4, d: hallD - 2.4 });
      } else {
        put('corridor', s === 0 ? 'Stair hall' : 'Landing', s, { x: sx + stairW, y: yM, w: 1.2, d: hallD });
      }
      const closet = twoRows && !hasLift;
      const behind = closet ? (s === 0 ? 'Store' : 'Linen cupboard') : s === 0 ? 'Back hall' : 'Back landing';
      if (deep) put(closet ? 'store' : 'corridor', behind, s, { x: xC, y: yM + run, w: c, d: m - run });
    }
    // Back row: two suites opening off the end of the lobby.
    if (twoRows) return;
    const blIt = fill(k.bl, s === 0 && S > 1 ? 'Family room' : 'Study', s === 0 && S > 1 ? 'lounge' : 'study')[0];
    const brIt = fill(k.br, 'Study')[0];
    suite(blIt, xL - eL, xS - xL + eL, yB, b, s, true);
    suite(brIt, xS, x0 + W + e - xS, yB, b, s, false);
  });
  // Each room belongs to the volume that contains it.
  const inside = (r: Rect, k: Rect) => r.x >= k.x - 1e-3 && r.y >= k.y - 1e-3 && r.x + r.w <= k.x + k.w + 1e-3 && r.y + r.d <= k.y + k.d + 1e-3;
  for (const r of rooms) { const k = houseBlocks.find((x) => inside(r, x)); if (!k) return null; r.block = k.id; }
  let placed = rooms;
  let blocks = houseBlocks;
  if (v.mirror) {
    const flip = flipIn(envelope); blocks = blocks.map(flip); placed = placed.map(flip);
  }
  return finish(plot, brief, cfg, site, { key: v.key, name: v.name, blurb: v.blurb, typology: 'hub' }, blocks, placed);
}
