/**
 * Frames: the engine's halls, stairs and lifts with the rooms left for an AI to arrange.
 *
 * A light model draws single-storey buildings well but not taller ones: it loses the stair, leaves rooms with no door
 * onto a hall and leaves gaps between rooms. Here the engine keeps everything people walk through (corridors, lobbies,
 * halls, stairs, lifts) from one of its own passing designs, and the rooms between them become strips: runs of rooms
 * along a hall. The model only says what goes in each strip, in order, and how long each room is; the code lays them
 * out, so every room meets its hall, the stair keeps its landings and nothing is left uncovered. The result is checked
 * like any other AI layout.
 */
import { isHouse } from './building';
import { candidateDesigns, type Design, type DesignBrief, type DesignConfig, type Plot, type RoomKind } from './design';
import { AI_ROOM_KINDS, layoutFromDesign, type AiLayout, type AiLayoutRoom } from './ai-layout';
import { flatFrontM } from './flats';
import { CELLS, INSTITUTIONAL } from './institutional';

/** What people walk through: kept where the engine put it. */
const KEPT: ReadonlySet<RoomKind> = new Set(['corridor', 'stair', 'lift', 'lobby', 'hall']);
/** What a room may open onto. */
const ACCESS: ReadonlySet<RoomKind> = new Set(['corridor', 'lobby', 'hall']);
/** Kinds a strip may hold: any room an AI may draw except circulation. */
export const FRAME_ROOM_KINDS: RoomKind[] = AI_ROOM_KINDS.filter((k) => !KEPT.has(k));
const E = 0.02;
const near = (a: number, b: number) => Math.abs(a - b) < E;
const cm = (n: number) => Math.round(n * 100) / 100;

export interface FrameStrip {
  id: string; block: string; storey: number; x: number; y: number; w: number; d: number;
  /** The direction rooms follow one another in. */
  along: 'x' | 'y';
  /** False when the hall does not run the strip's whole length: then only what its rooms are for may change. */
  splittable: boolean;
  /** Which side opens onto a hall or lobby, in plan terms. */
  opensOnto: string;
  /** How long the hall it opens onto runs in a straight line (m). */
  hallM: number;
  rooms: { name: string; kind: RoomKind; lengthM: number }[];
}
export interface Frame { key: string; brief: DesignBrief; design: Design; layout: AiLayout; strips: FrameStrip[] }

const len = (s: { along: 'x' | 'y'; w: number; d: number }) => (s.along === 'x' ? s.w : s.d);

/** How much of one edge of a rectangle touches a hall or lobby on the same floor (metres). */
function touching(rooms: AiLayoutRoom[], storey: number, r: { x: number; y: number; w: number; d: number }, side: 'n' | 's' | 'w' | 'e'): number {
  let t = 0;
  for (const a of rooms) {
    if (a.storey !== storey || !ACCESS.has(a.kind)) continue;
    if (side === 'n' && near(a.y + a.d, r.y)) t += Math.max(0, Math.min(a.x + a.w, r.x + r.w) - Math.max(a.x, r.x));
    if (side === 's' && near(a.y, r.y + r.d)) t += Math.max(0, Math.min(a.x + a.w, r.x + r.w) - Math.max(a.x, r.x));
    if (side === 'w' && near(a.x + a.w, r.x)) t += Math.max(0, Math.min(a.y + a.d, r.y + r.d) - Math.max(a.y, r.y));
    if (side === 'e' && near(a.x, r.x + r.w)) t += Math.max(0, Math.min(a.y + a.d, r.y + r.d) - Math.max(a.y, r.y));
  }
  return t;
}
/** The straight length of the corridors along one side of a rectangle, collinear pieces joined (m). */
function hallRun(rooms: AiLayoutRoom[], storey: number, r: { x: number; y: number; w: number; d: number }, side: 'n' | 's' | 'w' | 'e'): number {
  const alongX = side === 'n' || side === 's';
  const edge = side === 'n' ? r.y : side === 's' ? r.y + r.d : side === 'w' ? r.x : r.x + r.w;
  const halls = rooms.filter((a) => a.storey === storey && a.kind === 'corridor' && (alongX ? a.w >= a.d : a.d >= a.w));
  const touches = halls.filter((a) => (alongX ? near(a.y + a.d, edge) || near(a.y, edge) : near(a.x + a.w, edge) || near(a.x, edge)));
  if (!touches.length) return 0;
  const mid = (a: AiLayoutRoom) => (alongX ? a.y + a.d / 2 : a.x + a.w / 2);
  const line = halls.filter((a) => touches.some((t) => Math.abs(mid(a) - mid(t)) < 0.5));
  const span = (a: AiLayoutRoom): [number, number] => (alongX ? [a.x, a.x + a.w] : [a.y, a.y + a.d]);
  const spans = line.map(span).sort((p, q) => p[0] - q[0]);
  let best = 0, from = spans[0]![0], to = spans[0]![1];
  for (const [a, b] of spans.slice(1)) { if (a <= to + 0.1) to = Math.max(to, b); else { best = Math.max(best, to - from); from = a; to = b; } }
  return Math.max(best, to - from);
}
const SIDE_WORDS = { n: 'the north side (smaller y)', s: 'the south side (larger y)', w: 'the west side (smaller x)', e: 'the east side (larger x)' };

/** Runs of rooms side by side along x (same y and depth) or along y (same x and width). */
function runs(rooms: AiLayoutRoom[], along: 'x' | 'y'): AiLayoutRoom[][] {
  const key = (r: AiLayoutRoom) => (along === 'x' ? `${cm(r.y)}|${cm(r.d)}` : `${cm(r.x)}|${cm(r.w)}`);
  const groups = new Map<string, AiLayoutRoom[]>();
  for (const r of rooms) groups.set(key(r), [...(groups.get(key(r)) ?? []), r]);
  const out: AiLayoutRoom[][] = [];
  for (const g of groups.values()) {
    const sorted = [...g].sort((a, b) => (along === 'x' ? a.x - b.x : a.y - b.y));
    let run: AiLayoutRoom[] = [];
    for (const r of sorted) {
      const prev = run[run.length - 1];
      if (prev && (along === 'x' ? near(prev.x + prev.w, r.x) : near(prev.y + prev.d, r.y))) run.push(r);
      else { if (run.length) out.push(run); run = [r]; }
    }
    if (run.length) out.push(run);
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
      const take = (run: AiLayoutRoom[], along: 'x' | 'y') => {
        run.forEach((r) => used.add(r));
        const x = run[0]!.x, y = run[0]!.y;
        const w = along === 'x' ? run.reduce((s, r) => s + r.w, 0) : run[0]!.w;
        const d = along === 'y' ? run.reduce((s, r) => s + r.d, 0) : run[0]!.d;
        const rect = { x, y, w, d };
        const sides = (along === 'x' ? ['n', 's'] : ['w', 'e']) as ('n' | 's' | 'w' | 'e')[];
        const best = sides.map((s) => ({ s, t: touching(layout.rooms, storey, rect, s) })).sort((a, b) => b.t - a.t)[0]!;
        const hallM = hallRun(layout.rooms, storey, rect, best.s);
        strips.push({
          id: `s${storey}-${strips.length + 1}`, block: block.id, storey, x, y, w, d, along,
          splittable: best.t >= (along === 'x' ? w : d) - E,
          opensOnto: best.t > 0 ? SIDE_WORDS[best.s] : 'no hall', hallM,
          rooms: run.map((r) => ({ name: r.name, kind: r.kind, lengthM: cm(along === 'x' ? r.w : r.d) })),
        });
      };
      for (const run of runs(free, 'x').filter((r) => r.length > 1)) take(run, 'x');
      for (const run of runs(free.filter((r) => !used.has(r)), 'y').filter((r) => r.length > 1)) take(run, 'y');
      for (const r of free.filter((q) => !used.has(q))) {
        // One room on its own: it can be split along the side that meets a hall.
        const ns = Math.max(touching(layout.rooms, storey, r, 'n'), touching(layout.rooms, storey, r, 's'));
        const we = Math.max(touching(layout.rooms, storey, r, 'w'), touching(layout.rooms, storey, r, 'e'));
        take([r], ns / r.w >= we / r.d ? 'x' : 'y');
      }
    }
  }
  return strips;
}

/** Frames for a building other than a home: the engine's passing designs, best first, at most `max`. */
export function framesFor(plot: Plot, brief: DesignBrief, cfg: DesignConfig, max = 4): Frame[] {
  if (isHouse(brief.type)) return [];
  return candidateDesigns(plot, brief, cfg).slice(0, max).map((design, i) => {
    const layout = layoutFromDesign(design);
    return { key: `f${i + 1}`, brief, design, layout, strips: stripsOf(layout) };
  });
}

/** Rooms by kind: how many and how long they usually are. */
function tally(rooms: { kind: RoomKind; lengthM: number }[]) {
  const by = new Map<RoomKind, number[]>();
  for (const r of rooms) by.set(r.kind, [...(by.get(r.kind) ?? []), r.lengthM]);
  return [...by].map(([kind, ls]) => ({ kind, count: ls.length, typicalLengthM: cm(ls.reduce((t, l) => t + l, 0) / ls.length) }));
}

/** What the model is shown: each frame's halls, its empty strips and the rooms each floor holds. */
export function framesPrompt(frames: Frame[], brief: DesignBrief, cfg: DesignConfig) {
  return {
    upperFloors: brief.storeys > 2 ? `Floors 2 to ${brief.storeys - 1} repeat floor 1.` : undefined,
    frames: frames.map((f) => ({
      frame: f.key, name: f.design.name,
      blocks: f.layout.blocks.map((b) => ({ id: b.id, name: b.name, widthM: cm(b.w), depthM: cm(b.d), storeys: b.storeys })),
      halls: f.layout.rooms.filter((r) => r.storey <= 1 && KEPT.has(r.kind)).map((r) => `${r.name} (${r.kind}, floor ${r.storey}, ${cm(r.w)} × ${cm(r.d)} m)`),
      strips: f.strips.map((s) => {
        const depth = s.along === 'x' ? s.d : s.w;
        const kinds = [...new Set(f.strips.filter((x) => x.storey === s.storey).flatMap((x) => x.rooms.map((r) => r.kind)))];
        // At most how many of each of this floor's kinds the strip holds at their smallest, and never fewer than it holds now.
        const proven = provenIn(s);
        const holdsAtMost = Object.fromEntries(kinds.map((k) => [k, Math.max(s.rooms.filter((r) => r.kind === k).length,
          Math.floor((len(s) + E) / Math.max(0.5, Math.min(shortestLength(k, depth, brief, cfg), proven[k] ?? Infinity))))]));
        // On a long hall the frame keeps few rooms like guest rooms, flats and offices opening off it; more would read as a prison.
        const cells = s.rooms.filter((r) => CELLS.has(r.kind)).length;
        const long = s.hallM > INSTITUTIONAL.hallM;
        return { id: s.id, floor: s.storey, block: s.block, lengthM: cm(len(s)), depthM: cm(depth), opensOnto: s.opensOnto, hallM: cm(s.hallM), holdsAtMost,
          ...(long ? { unitsAtMost: cells } : {}), ...(s.splittable ? {} : { fixedCount: s.rooms.length }) };
      }),
      // What the frame holds per floor, by kind and not by place, so the model arranges the rooms rather than copying them.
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
  return {
    type: 'object',
    properties: {
      options: {
        type: 'array', minItems: 1, maxItems: maxOptions,
        items: {
          type: 'object',
          properties: {
            frame: { type: 'string' },
            name: { type: 'string', description: 'A short name for this design.' },
            idea: { type: 'string', description: 'One or two sentences: what makes it good to use.' },
            strips: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  rooms: { type: 'array', minItems: 1, maxItems: 12, items: { type: 'object', properties: { name: { type: 'string' }, kind: { type: 'string', enum: FRAME_ROOM_KINDS }, lengthM: { type: 'number' } }, required: ['name', 'kind', 'lengthM'] } },
                },
                required: ['id', 'rooms'],
              },
            },
          },
          required: ['frame', 'name', 'idea', 'strips'],
        },
      },
    },
    required: ['options'],
  };
}

interface Choice { frame?: unknown; name?: unknown; idea?: unknown; strips?: unknown }
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[<>{}*#`]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '');

/**
 * Room lengths that fill the strip exactly: in proportion to what was asked, but never under a room's smallest width
 * or the length its smallest area needs at this depth (when the strip can hold every room at its smallest).
 */
/** The shortest a room of this kind may be along its strip at this depth (a flat: the outside wall its rooms need). */
export function shortestLength(kind: RoomKind, depth: number, brief: DesignBrief, cfg: DesignConfig): number {
  if (kind === 'flat') return flatFrontM(brief);
  const rule = cfg.rooms[kind as keyof DesignConfig['rooms']] as { minM2?: number; minDimM?: number } | undefined;
  return Math.max(rule?.minDimM ?? 0, rule?.minM2 ? rule.minM2 / depth : 0);
}

/** What a strip already holds at the engine's own sizes: proof that a room of that kind fits it that short. */
function provenIn(s: FrameStrip): Partial<Record<RoomKind, number>> {
  const out: Partial<Record<RoomKind, number>> = {};
  for (const r of s.rooms) out[r.kind] = Math.min(out[r.kind] ?? Infinity, r.lengthM);
  return out;
}

export function fitLengths(total: number, depth: number, rooms: { kind: RoomKind; lengthM: number }[], cfg: DesignConfig, brief: DesignBrief, proven: Partial<Record<RoomKind, number>> = {}): number[] {
  const min = rooms.map((r) => Math.min(shortestLength(r.kind, depth, brief, cfg), proven[r.kind] ?? Infinity));
  const asked = rooms.map((r) => r.lengthM);
  const sum = asked.reduce((t, l) => t + l, 0);
  let out = asked.map((l) => (l / sum) * total);
  if (min.reduce((t, m) => t + m, 0) <= total) {
    const fixed = new Set<number>();
    for (let pass = 0; pass < rooms.length; pass++) {
      const short = out.map((l, i) => (!fixed.has(i) && l < min[i]! - 1e-6 ? i : -1)).filter((i) => i >= 0);
      if (!short.length) break;
      short.forEach((i) => fixed.add(i));
      const left = total - [...fixed].reduce((t, i) => t + min[i]!, 0);
      const rest = out.map((_, i) => i).filter((i) => !fixed.has(i));
      const restSum = rest.reduce((t, i) => t + asked[i]!, 0);
      out = out.map((_, i) => (fixed.has(i) ? min[i]! : (asked[i]! / restSum) * left));
    }
  }
  return out;
}

/** Lays one strip's rooms out from their order and lengths, filling the strip exactly. */
function lay(s: FrameStrip, rooms: { name: string; kind: RoomKind; lengthM: number }[], cfg: DesignConfig, brief: DesignBrief): AiLayoutRoom[] {
  const total = len(s);
  const lengths = fitLengths(total, s.along === 'x' ? s.d : s.w, rooms, cfg, brief, provenIn(s));
  let at = 0;
  return rooms.map((r, i) => {
    const l = i === rooms.length - 1 ? total - at : cm(lengths[i]!);
    const room: AiLayoutRoom = s.along === 'x'
      ? { block: s.block, storey: s.storey, kind: r.kind, name: r.name, x: s.x + at, y: s.y, w: l, d: s.d }
      : { block: s.block, storey: s.storey, kind: r.kind, name: r.name, x: s.x, y: s.y + at, w: s.w, d: l };
    at += l;
    return room;
  });
}

/**
 * What an answer got wrong against the frame, strip by strip, in words a model can act on: rooms left out of a floor,
 * more rooms of a kind than a strip holds, more rooms like guest rooms on a long hall than the frame had there.
 */
export function frameAnswerProblems(frames: Frame[], choice: Choice, cfg: DesignConfig): string[] {
  const frame = frames.find((f) => f.key === choice.frame);
  if (!frame) return [`There is no frame "${String(choice.frame)}": choose one of ${frames.map((f) => f.key).join(', ')}.`];
  const out: string[] = [];
  const given = new Map((Array.isArray(choice.strips) ? choice.strips as { id?: unknown; rooms?: unknown }[] : [])
    .filter((s) => typeof s.id === 'string' && Array.isArray(s.rooms)).map((s) => [s.id as string, (s.rooms as { kind?: unknown }[]).map((r) => r.kind as RoomKind)]));
  for (const s of frame.strips) {
    const kinds = given.get(s.id) ?? s.rooms.map((r) => r.kind);
    const depth = s.along === 'x' ? s.d : s.w;
    const proven = provenIn(s);
    for (const k of new Set(kinds)) {
      const n = kinds.filter((x) => x === k).length;
      const most = Math.max(s.rooms.filter((r) => r.kind === k).length, Math.floor((len(s) + E) / Math.max(0.5, Math.min(shortestLength(k, depth, frame.brief, cfg), proven[k] ?? Infinity))));
      if (n > most) out.push(`Strip ${s.id} has ${n} ${k} rooms but holds at most ${most}: move ${n - most} to another strip on floor ${s.storey}.`);
    }
    const cells = kinds.filter((k) => CELLS.has(k)).length, allowed = s.rooms.filter((r) => CELLS.has(r.kind)).length;
    if (s.hallM > INSTITUTIONAL.hallM && cells > allowed) out.push(`Strip ${s.id} lies on a ${cm(s.hallM)} m hall and has ${cells} rooms like guest rooms, flats or offices; at most ${allowed} may open there: move ${cells - allowed} to a strip on a shorter hall and put a lounge, store or service room here instead.`);
  }
  for (const floor of [0, 1]) {
    const want = tally(frame.strips.filter((s) => s.storey === floor).flatMap((s) => s.rooms));
    const have = frame.strips.filter((s) => s.storey === floor).flatMap((s) => given.get(s.id) ?? s.rooms.map((r) => r.kind));
    for (const w of want) {
      const n = have.filter((k) => k === w.kind).length;
      if (n < w.count) out.push(`Floor ${floor} has ${n} ${w.kind} rooms; place all ${w.count}.`);
    }
  }
  return out;
}

/**
 * The layout an answer describes, or null when it names no frame. Strips it leaves out keep the engine's rooms; a
 * strip it changes on floor 1 changes the same strip on every floor above.
 */
export function fillFrame(frames: Frame[], choice: Choice, cfg: DesignConfig): AiLayout | null {
  const frame = frames.find((f) => f.key === choice.frame);
  if (!frame) return null;
  const given = new Map<string, { name: string; kind: RoomKind; lengthM: number }[]>();
  for (const s of Array.isArray(choice.strips) ? choice.strips as { id?: unknown; rooms?: unknown }[] : []) {
    const strip = frame.strips.find((x) => x.id === s.id);
    if (!strip || !Array.isArray(s.rooms)) continue;
    const rooms = (s.rooms as { name?: unknown; kind?: unknown; lengthM?: unknown }[])
      .filter((r) => FRAME_ROOM_KINDS.includes(r.kind as RoomKind) && typeof r.lengthM === 'number' && Number.isFinite(r.lengthM) && r.lengthM > 0)
      .slice(0, 12)
      .map((r) => ({ name: text(r.name, 40) || String(r.kind), kind: r.kind as RoomKind, lengthM: r.lengthM as number }));
    if (!rooms.length) continue;
    // Where the hall does not run the whole length, the rooms keep their places and only change use.
    given.set(strip.id, strip.splittable ? rooms : strip.rooms.map((old, i) => ({ ...old, ...(rooms[i] ? { name: rooms[i]!.name, kind: rooms[i]!.kind } : {}) })));
  }
  const inStrip = (r: AiLayoutRoom, s: FrameStrip) => r.block === s.block && r.x >= s.x - E && r.y >= s.y - E && r.x + r.w <= s.x + s.w + E && r.y + r.d <= s.y + s.d + E;
  const upper = frame.strips.filter((s) => s.storey === 1);
  const rooms: AiLayoutRoom[] = [];
  const replaced = new Set<AiLayoutRoom>();
  for (const s of frame.strips) {
    const fill = given.get(s.id);
    if (!fill) continue;
    frame.layout.rooms.filter((r) => r.storey === s.storey && inStrip(r, s)).forEach((r) => replaced.add(r));
    rooms.push(...lay(s, fill, cfg, frame.brief));
  }
  // Floors above floor 1 repeat it, strip for strip, wherever their strip is the same.
  const top = Math.max(...frame.layout.blocks.map((b) => b.storeys));
  for (let storey = 2; storey < top; storey++) {
    for (const s of upper) {
      const fill = given.get(s.id);
      if (!fill) continue;
      const same = stripsOf(frame.layout, [storey]).find((x) => x.block === s.block && near(x.x, s.x) && near(x.y, s.y) && near(x.w, s.w) && near(x.d, s.d) && x.along === s.along);
      if (!same) continue;
      frame.layout.rooms.filter((r) => r.storey === storey && inStrip(r, same)).forEach((r) => replaced.add(r));
      rooms.push(...lay(same, fill, cfg, frame.brief).map((r) => ({ ...r, storey, name: r.name.replace(/\b1(\d\d)\b/, `${storey}$1`) })));
    }
  }
  const name = text(choice.name, 60) || frame.design.name;
  const idea = text(choice.idea, 300) || frame.design.blurb;
  const { planning: _p, concept: _c, ...base } = frame.layout;
  return { ...base, name, idea, rooms: [...frame.layout.rooms.filter((r) => !replaced.has(r)), ...rooms] };
}
