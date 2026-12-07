/**
 * Frames: the engine's halls, stairs and lifts kept from a passing design (light models drawing taller buildings lose
 * the stair and leave gaps), the rooms between them strips along a hall that an AI fills by order and length.
 */
import { isHouse } from './building';
import { candidateDesigns, type Design, type DesignBrief, type DesignConfig, type Plot, type RoomKind } from './design';
import { AI_ROOM_KINDS, layoutFromDesign, type AiLayout, type AiLayoutRoom } from './ai-layout';
import { flatFrontM } from './flats';
import { CELLS, INSTITUTIONAL, joinSpans } from './institutional';
import { lap } from './geom';
import { r2 as cm, sumOf, unique } from './num';

/** What people walk through: kept where the engine put it. */
const KEPT: ReadonlySet<RoomKind> = new Set(['corridor', 'stair', 'lift', 'lobby', 'hall']);
const ACCESS: ReadonlySet<RoomKind> = new Set(['corridor', 'lobby', 'hall']);
export const FRAME_ROOM_KINDS: RoomKind[] = AI_ROOM_KINDS.filter((k) => !KEPT.has(k));
const E = 0.02;
const near = (a: number, b: number) => Math.abs(a - b) < E;

export interface FrameStrip {
  id: string; block: string; storey: number; x: number; y: number; w: number; d: number; along: 'x' | 'y';
  /** False when the hall does not run the strip's whole length: then only what its rooms are for may change. */
  splittable: boolean;
  opensOnto: string;
  /** The straight run of the hall it opens onto (m). */
  hallM: number;
  rooms: { name: string; kind: RoomKind; lengthM: number }[];
}
export interface Frame { key: string; brief: DesignBrief; design: Design; layout: AiLayout; strips: FrameStrip[] }

type Box = { x: number; y: number; w: number; d: number };
type Side = 'n' | 's' | 'w' | 'e';
const len = (s: { along: 'x' | 'y'; w: number; d: number }) => (s.along === 'x' ? s.w : s.d);
const depthOf = (s: FrameStrip) => (s.along === 'x' ? s.d : s.w);

/** How much of one edge of a rectangle touches a hall or lobby on the same floor (m). */
function touching(rooms: AiLayoutRoom[], storey: number, r: Box, side: Side): number {
  const meets = (a: AiLayoutRoom) => (side === 'n' ? near(a.y + a.d, r.y) : side === 's' ? near(a.y, r.y + r.d) : side === 'w' ? near(a.x + a.w, r.x) : near(a.x, r.x + r.w));
  return sumOf(rooms.filter((a) => a.storey === storey && ACCESS.has(a.kind) && meets(a)), (a) => (side === 'n' || side === 's' ? lap(a.x, a.x + a.w, r.x, r.x + r.w) : lap(a.y, a.y + a.d, r.y, r.y + r.d)));
}
/** The straight length of the corridors along one side of a rectangle, collinear pieces joined (m). */
function hallRun(rooms: AiLayoutRoom[], storey: number, r: Box, side: Side): number {
  const alongX = side === 'n' || side === 's';
  const edge = side === 'n' ? r.y : side === 's' ? r.y + r.d : side === 'w' ? r.x : r.x + r.w;
  const halls = rooms.filter((a) => a.storey === storey && a.kind === 'corridor' && (alongX ? a.w >= a.d : a.d >= a.w));
  const touches = halls.filter((a) => near(alongX ? a.y + a.d : a.x + a.w, edge) || near(alongX ? a.y : a.x, edge));
  if (!touches.length) return 0;
  const mid = (a: AiLayoutRoom) => (alongX ? a.y + a.d / 2 : a.x + a.w / 2);
  const spans = halls.filter((a) => touches.some((t) => Math.abs(mid(a) - mid(t)) < 0.5)).map((a): [number, number] => (alongX ? [a.x, a.x + a.w] : [a.y, a.y + a.d]));
  return Math.max(0, ...joinSpans(spans, 0.1).map(([a, b]) => b - a));
}
const SIDE_WORDS = { n: 'the north side (smaller y)', s: 'the south side (larger y)', w: 'the west side (smaller x)', e: 'the east side (larger x)' };

/** Runs of rooms side by side along x (same y and depth) or along y (same x and width). */
function runs(rooms: AiLayoutRoom[], along: 'x' | 'y'): AiLayoutRoom[][] {
  const key = (r: AiLayoutRoom) => (along === 'x' ? `${cm(r.y)}|${cm(r.d)}` : `${cm(r.x)}|${cm(r.w)}`);
  const groups = new Map<string, AiLayoutRoom[]>();
  for (const r of rooms) groups.set(key(r), [...(groups.get(key(r)) ?? []), r]);
  const out: AiLayoutRoom[][] = [];
  for (const g of groups.values()) {
    let prev: AiLayoutRoom | undefined;
    for (const r of [...g].sort((a, b) => (along === 'x' ? a.x - b.x : a.y - b.y))) {
      if (prev && (along === 'x' ? near(prev.x + prev.w, r.x) : near(prev.y + prev.d, r.y))) out[out.length - 1]!.push(r); else out.push([r]);
      prev = r;
    }
  }
  return out;
}

/** The strips of one passing design: every room that is not walked through belongs to exactly one. */
export function stripsOf(layout: AiLayout, storeys: number[] = [0, 1]): FrameStrip[] {
  const strips: FrameStrip[] = [];
  for (const storey of storeys) {
    for (const block of layout.blocks) {
      const free = layout.rooms.filter((r) => r.storey === storey && r.block === block.id && !KEPT.has(r.kind));
      const used = new Set<AiLayoutRoom>();
      const touch = (r: Box, s: Side) => touching(layout.rooms, storey, r, s);
      const take = (run: AiLayoutRoom[], along: 'x' | 'y') => {
        run.forEach((r) => used.add(r));
        const { x, y, w: w0, d: d0 } = run[0]!;
        const w = along === 'x' ? sumOf(run, (r) => r.w) : w0, d = along === 'y' ? sumOf(run, (r) => r.d) : d0;
        const rect = { x, y, w, d };
        const best = ((along === 'x' ? ['n', 's'] : ['w', 'e']) as Side[]).map((s) => ({ s, t: touch(rect, s) })).sort((a, b) => b.t - a.t)[0]!;
        strips.push({
          id: `s${storey}-${strips.length + 1}`, block: block.id, storey, x, y, w, d, along,
          splittable: best.t >= (along === 'x' ? w : d) - E,
          opensOnto: best.t > 0 ? SIDE_WORDS[best.s] : 'no hall', hallM: hallRun(layout.rooms, storey, rect, best.s),
          rooms: run.map((r) => ({ name: r.name, kind: r.kind, lengthM: cm(along === 'x' ? r.w : r.d) })),
        });
      };
      for (const run of runs(free, 'x').filter((r) => r.length > 1)) take(run, 'x');
      for (const run of runs(free.filter((r) => !used.has(r)), 'y').filter((r) => r.length > 1)) take(run, 'y');
      for (const r of free.filter((q) => !used.has(q))) {
        // One room on its own: it can be split along the side that meets a hall.
        take([r], Math.max(touch(r, 'n'), touch(r, 's')) / r.w >= Math.max(touch(r, 'w'), touch(r, 'e')) / r.d ? 'x' : 'y');
      }
    }
  }
  return strips;
}

/** Frames for a building other than a home: the engine's passing designs, best first, at most `max`. */
export function framesFor(plot: Plot, brief: DesignBrief, cfg: DesignConfig, max = 4): Frame[] {
  if (isHouse(brief.type)) return [];
  return candidateDesigns(plot, brief, cfg).slice(0, max).map((design, i) => { const layout = layoutFromDesign(design); return { key: `f${i + 1}`, brief, design, layout, strips: stripsOf(layout) }; });
}

function tally(rooms: { kind: RoomKind; lengthM: number }[]) {
  const by = new Map<RoomKind, number[]>();
  for (const r of rooms) by.set(r.kind, [...(by.get(r.kind) ?? []), r.lengthM]);
  return [...by].map(([kind, ls]) => ({ kind, count: ls.length, typicalLengthM: cm(sumOf(ls, (l) => l) / ls.length) }));
}

/** What the model is shown: each frame's halls, its empty strips and the rooms each floor holds. */
export function framesPrompt(frames: Frame[], brief: DesignBrief, cfg: DesignConfig) {
  return {
    upperFloors: brief.storeys > 2 ? `Floors 2 to ${brief.storeys - 1} repeat floor 1.` : undefined,
    frames: frames.map((f) => ({
      frame: f.key, name: f.design.name,
      blocks: f.layout.blocks.map(({ id, name, w, d, storeys }) => ({ id, name, widthM: cm(w), depthM: cm(d), storeys })),
      halls: f.layout.rooms.filter((r) => r.storey <= 1 && KEPT.has(r.kind)).map((r) => `${r.name} (${r.kind}, floor ${r.storey}, ${cm(r.w)} × ${cm(r.d)} m)`),
      strips: f.strips.map((s) => {
        const kinds = unique(f.strips.filter((x) => x.storey === s.storey).flatMap((x) => x.rooms.map((r) => r.kind)));
        const holdsAtMost = Object.fromEntries(kinds.map((k) => [k, mostOf(s, k, brief, cfg)]));
        // On a long hall few rooms like guest rooms may open off it; more would read as a prison.
        return { id: s.id, floor: s.storey, block: s.block, lengthM: cm(len(s)), depthM: cm(depthOf(s)), opensOnto: s.opensOnto, hallM: cm(s.hallM), holdsAtMost,
          ...(s.hallM > INSTITUTIONAL.hallM ? { unitsAtMost: s.rooms.filter((r) => CELLS.has(r.kind)).length } : {}), ...(s.splittable ? {} : { fixedCount: s.rooms.length }) };
      }),
      // By kind, not by place, so the model arranges the rooms rather than copying them.
      roomsToPlace: [0, 1].map((floor) => ({ floor, rooms: tally(f.strips.filter((s) => s.storey === floor).flatMap((s) => s.rooms)) })).filter((x) => x.rooms.length),
    })),
  };
}

export const FRAME_INSTRUCTIONS = `You are given frames: the halls, lobbies, stairs and lifts of passing designs for this building, and the strips of space between them. Each strip is a run of rooms along a hall; rooms follow one another along its length and every one opens onto the hall on the side named.
For each option, choose a frame and fill its strips with the rooms in roomsToPlace (that floor's rooms, by kind), in an order and with sizes you decide, giving each room's length in metres. Fill every strip; a strip's lengths are scaled to fill it. You do not draw coordinates: Kọ́léNest lays the rooms out, so they always meet the hall and fill the strip exactly.
- Each option must be a different building from the frame as it stands, not the same rooms renamed: an answer that keeps the frame's rooms in the same order is rejected. Move the service rooms (toilets, laundry, stores, offices) to another strip or the other end, gather the public and shared rooms (lounge, restaurant, meeting, gym, shops) by the entrance on the ground floor, put the generous rooms where the light and the view are, make some rooms larger and others smaller for how they are used.
- Two options must differ from each other as much as from the frame.
- Place every room in roomsToPlace on its floor: none may be left out. Respect minimum room sizes (a room is as deep as its strip): holdsAtMost says how many rooms of each kind a strip can take at their smallest; never put more in it.
- A strip with fixedCount keeps that many rooms; you may only change what they are for and their names.
- Floors above floor 1 repeat floor 1. You may add a lounge, meeting room, gym or other shared room where a strip has length to spare.
- Never more than four identical rooms in a row without a lounge, store or different room between them.
- unitsAtMost (on strips along a hall longer than 16 m): at most that many guest rooms, flats, offices, classrooms, consulting rooms, wards or bedrooms in the strip. Put the rest on strips along shorter halls, and keep lounges, stores and service rooms on the long halls to break them.`;

/** The JSON schema of an answer. */
export function frameSchema(maxOptions = 2) {
  const str = { type: 'string' }, obj = (properties: object, required: string[]) => ({ type: 'object', properties, required });
  const room = obj({ name: str, kind: { type: 'string', enum: FRAME_ROOM_KINDS }, lengthM: { type: 'number' } }, ['name', 'kind', 'lengthM']);
  return obj({
    options: {
      type: 'array', minItems: 1, maxItems: maxOptions,
      items: obj({
        frame: str,
        name: { ...str, description: 'A short name for this design.' },
        idea: { ...str, description: 'One or two sentences: what makes it good to use.' },
        strips: { type: 'array', items: obj({ id: str, rooms: { type: 'array', minItems: 1, maxItems: 12, items: room } }, ['id', 'rooms']) },
      }, ['frame', 'name', 'idea', 'strips']),
    },
  }, ['options']);
}

interface Choice { frame?: unknown; name?: unknown; idea?: unknown; strips?: unknown }
const answered = (c: Choice) => (Array.isArray(c.strips) ? c.strips as { id?: unknown; rooms?: unknown }[] : []);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[<>{}*#`]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** The shortest a room of this kind may be along its strip at this depth (a flat: the outside wall its rooms need). */
export function shortestLength(kind: RoomKind, depth: number, brief: DesignBrief, cfg: DesignConfig): number {
  if (kind === 'flat') return flatFrontM(brief);
  const rule = cfg.rooms[kind as keyof DesignConfig['rooms']] as { minM2?: number; minDimM?: number } | undefined;
  return Math.max(rule?.minDimM ?? 0, rule?.minM2 ? rule.minM2 / depth : 0);
}

/** The engine's own room lengths in a strip: proof that a room of that kind fits it that short. */
function provenIn(s: FrameStrip): Partial<Record<RoomKind, number>> {
  const out: Partial<Record<RoomKind, number>> = {};
  for (const r of s.rooms) out[r.kind] = Math.min(out[r.kind] ?? Infinity, r.lengthM);
  return out;
}
/** At most how many of a kind the strip holds at their smallest, and never fewer than it holds now. */
const mostOf = (s: FrameStrip, k: RoomKind, brief: DesignBrief, cfg: DesignConfig) => Math.max(s.rooms.filter((r) => r.kind === k).length,
  Math.floor((len(s) + E) / Math.max(0.5, Math.min(shortestLength(k, depthOf(s), brief, cfg), provenIn(s)[k] ?? Infinity))));

/** Room lengths that fill the strip exactly, in proportion to what was asked but never under a room's smallest (when all fit). */
export function fitLengths(total: number, depth: number, rooms: { kind: RoomKind; lengthM: number }[], cfg: DesignConfig, brief: DesignBrief, proven: Partial<Record<RoomKind, number>> = {}): number[] {
  const min = rooms.map((r) => Math.min(shortestLength(r.kind, depth, brief, cfg), proven[r.kind] ?? Infinity));
  const asked = rooms.map((r) => r.lengthM);
  const sum = sumOf(asked, (l) => l);
  let out = asked.map((l) => (l / sum) * total);
  if (sumOf(min, (m) => m) <= total) {
    const fixed = new Set<number>();
    for (let pass = 0; pass < rooms.length; pass++) {
      const short = out.flatMap((l, i) => (!fixed.has(i) && l < min[i]! - 1e-6 ? [i] : []));
      if (!short.length) break;
      short.forEach((i) => fixed.add(i));
      const left = total - sumOf([...fixed], (i) => min[i]!);
      const restSum = sumOf(asked.filter((_, i) => !fixed.has(i)), (a) => a);
      out = out.map((_, i) => (fixed.has(i) ? min[i]! : (asked[i]! / restSum) * left));
    }
  }
  return out;
}

/** Lays one strip's rooms out from their order and lengths, filling the strip exactly. */
function lay(s: FrameStrip, rooms: { name: string; kind: RoomKind; lengthM: number }[], cfg: DesignConfig, brief: DesignBrief): AiLayoutRoom[] {
  const total = len(s);
  const lengths = fitLengths(total, depthOf(s), rooms, cfg, brief, provenIn(s));
  let at = 0;
  return rooms.map((r, i) => {
    const l = i === rooms.length - 1 ? total - at : cm(lengths[i]!);
    const room = { block: s.block, storey: s.storey, kind: r.kind, name: r.name, ...(s.along === 'x' ? { x: s.x + at, y: s.y, w: l, d: s.d } : { x: s.x, y: s.y + at, w: s.w, d: l }) };
    at += l;
    return room;
  });
}

/** What an answer got wrong against the frame, in words a model can act on. */
export function frameAnswerProblems(frames: Frame[], choice: Choice, cfg: DesignConfig): string[] {
  const frame = frames.find((f) => f.key === choice.frame);
  if (!frame) return [`There is no frame "${String(choice.frame)}": choose one of ${frames.map((f) => f.key).join(', ')}.`];
  const out: string[] = [];
  const given = new Map(answered(choice).filter((s) => typeof s.id === 'string' && Array.isArray(s.rooms)).map((s) => [s.id as string, (s.rooms as { kind?: unknown }[]).map((r) => r.kind as RoomKind)]));
  const kindsIn = (s: FrameStrip) => given.get(s.id) ?? s.rooms.map((r) => r.kind), count = (ks: RoomKind[], k: RoomKind) => ks.filter((x) => x === k).length;
  for (const s of frame.strips) {
    const kinds = kindsIn(s);
    for (const k of new Set(kinds)) {
      const n = count(kinds, k), most = mostOf(s, k, frame.brief, cfg);
      if (n > most) out.push(`Strip ${s.id} has ${n} ${k} rooms but holds at most ${most}: move ${n - most} to another strip on floor ${s.storey}.`);
    }
    const cells = kinds.filter((k) => CELLS.has(k)).length, allowed = s.rooms.filter((r) => CELLS.has(r.kind)).length;
    if (s.hallM > INSTITUTIONAL.hallM && cells > allowed) out.push(`Strip ${s.id} lies on a ${cm(s.hallM)} m hall and has ${cells} rooms like guest rooms, flats or offices; at most ${allowed} may open there: move ${cells - allowed} to a strip on a shorter hall and put a lounge, store or service room here instead.`);
  }
  for (const floor of [0, 1]) {
    const on = frame.strips.filter((s) => s.storey === floor);
    const have = on.flatMap(kindsIn);
    for (const w of tally(on.flatMap((s) => s.rooms))) {
      const n = count(have, w.kind);
      if (n < w.count) out.push(`Floor ${floor} has ${n} ${w.kind} rooms; place all ${w.count}.`);
    }
  }
  return out;
}

/** The layout an answer describes, or null when it names no frame; floor 1's strips repeat on the floors above. */
export function fillFrame(frames: Frame[], choice: Choice, cfg: DesignConfig): AiLayout | null {
  const frame = frames.find((f) => f.key === choice.frame);
  if (!frame) return null;
  const given = new Map<string, { name: string; kind: RoomKind; lengthM: number }[]>();
  for (const s of answered(choice)) {
    const strip = frame.strips.find((x) => x.id === s.id);
    if (!strip || !Array.isArray(s.rooms)) continue;
    const rooms = (s.rooms as { name?: unknown; kind?: unknown; lengthM?: unknown }[])
      .filter((r) => FRAME_ROOM_KINDS.includes(r.kind as RoomKind) && typeof r.lengthM === 'number' && Number.isFinite(r.lengthM) && r.lengthM > 0)
      .slice(0, 12)
      .map((r) => ({ name: text(r.name, 40) || String(r.kind), kind: r.kind as RoomKind, lengthM: r.lengthM as number }));
    if (!rooms.length) continue;
    given.set(strip.id, strip.splittable ? rooms : strip.rooms.map((old, i) => ({ ...old, ...(rooms[i] ? { name: rooms[i]!.name, kind: rooms[i]!.kind } : {}) })));
  }
  const inStrip = (r: AiLayoutRoom, s: FrameStrip) => r.block === s.block && r.x >= s.x - E && r.y >= s.y - E && r.x + r.w <= s.x + s.w + E && r.y + r.d <= s.y + s.d + E;
  const rooms: AiLayoutRoom[] = [];
  const replaced = new Set<AiLayoutRoom>();
  const fillIn = (s: FrameStrip, fill: { name: string; kind: RoomKind; lengthM: number }[]) => {
    for (const r of frame.layout.rooms) if (r.storey === s.storey && inStrip(r, s)) replaced.add(r);
    return lay(s, fill, cfg, frame.brief);
  };
  for (const s of frame.strips) { const fill = given.get(s.id); if (fill) rooms.push(...fillIn(s, fill)); }
  const top = Math.max(...frame.layout.blocks.map((b) => b.storeys));
  for (let storey = 2; storey < top; storey++) {
    for (const s of frame.strips.filter((x) => x.storey === 1)) {
      const fill = given.get(s.id);
      const same = fill && stripsOf(frame.layout, [storey]).find((x) => x.block === s.block && near(x.x, s.x) && near(x.y, s.y) && near(x.w, s.w) && near(x.d, s.d) && x.along === s.along);
      if (same) rooms.push(...fillIn(same, fill).map((r) => ({ ...r, name: r.name.replace(/\b1(\d\d)\b/, `${storey}$1`) })));
    }
  }
  const { planning: _p, concept: _c, ...base } = frame.layout;
  return { ...base, name: text(choice.name, 60) || frame.design.name, idea: text(choice.idea, 300) || frame.design.blurb, rooms: [...frame.layout.rooms.filter((r) => !replaced.has(r)), ...rooms] };
}
