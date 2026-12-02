import { describe, expect, it } from 'vitest';
import {
  accessProblems, designFromLayout, fillFrame, frameAnswerProblems, fitLengths, flatProblems, framesFor, framesPrompt, getMarket, institutionalProblems, normaliseBrief, planDistance,
  type AiLayoutRoom, type Frame,
} from '../src/index';

const cfg = getMarket('demo-2026.1').design;
const KEPT = new Set(['corridor', 'stair', 'lift', 'lobby', 'hall']);
const CASES = [
  { type: 'hotel', storeys: 2, units: 16, plot: { widthM: 40, depthM: 60 } },
  { type: 'apartments', storeys: 3, units: 4, plot: { widthM: 35, depthM: 50 } },
  { type: 'office', storeys: 2, units: 4, plot: { widthM: 35, depthM: 50 } },
] as const;
const problemsOf = (c: (typeof CASES)[number], layout: ReturnType<typeof fillFrame>) => {
  const r = designFromLayout(c.plot, normaliseBrief(c), layout!, 'ai-test', cfg);
  return { design: r.design, problems: r.design ? [...r.problems, ...accessProblems(r.design), ...flatProblems(r.design), ...institutionalProblems(r.design)] : r.problems };
};
const asItIs = (f: Frame) => ({ frame: f.key, name: 'As it is', idea: 'The frame unchanged.', strips: f.strips.map((s) => ({ id: s.id, rooms: s.rooms })) });

describe('frames: the engine keeps the halls and stairs, an AI arranges the rooms', () => {
  it('splits every room that is not walked through into exactly one strip along a hall', () => {
    for (const c of CASES) {
      const frames = framesFor(c.plot, normaliseBrief(c), cfg);
      expect(frames.length, c.type).toBeGreaterThan(0);
      for (const f of frames) {
        const free = f.layout.rooms.filter((r) => r.storey <= 1 && !KEPT.has(r.kind));
        expect(f.strips.reduce((n, s) => n + s.rooms.length, 0), `${c.type} ${f.key}`).toBe(free.length);
        expect(f.strips.every((s) => s.opensOnto !== 'no hall'), `${c.type} ${f.key}`).toBe(true);
      }
    }
  });

  it('gives back a passing design when the rooms are left as they are', () => {
    for (const c of CASES) {
      const frames = framesFor(c.plot, normaliseBrief(c), cfg);
      for (const f of frames.slice(0, 2)) expect(problemsOf(c, fillFrame(frames, asItIs(f), cfg)).problems, `${c.type} ${f.key}`).toEqual([]);
    }
  });

  it('lays out rearranged rooms so that they still meet the hall and fill the strip, and the plan changes', () => {
    const c = CASES[0];
    const frames = framesFor(c.plot, normaliseBrief(c), cfg);
    const f = frames[0]!;
    const layout = fillFrame(frames, { ...asItIs(f), name: 'Reversed', strips: f.strips.map((s) => ({ id: s.id, rooms: [...s.rooms].reverse() })) }, cfg)!;
    const { design, problems } = problemsOf(c, layout);
    expect(problems).toEqual([]);
    expect(planDistance(design!, f.design)).toBeGreaterThan(0.1);
    expect(layout.name).toBe('Reversed');
  });

  it('never lets a room fall under its smallest size when the strip can hold them all', () => {
    const lengths = fitLengths(12, 6, [{ kind: 'toilets', lengthM: 0.2 }, { kind: 'guest-room', lengthM: 10 }, { kind: 'store', lengthM: 0.1 }], cfg, normaliseBrief({ type: 'hotel', storeys: 2 }));
    expect(lengths.reduce((t, l) => t + l, 0)).toBeCloseTo(12, 6);
    expect(lengths[0]).toBeGreaterThanOrEqual(cfg.rooms.toilets.minDimM - 1e-9);
    expect(lengths[2]).toBeGreaterThanOrEqual(cfg.rooms.store.minDimM - 1e-9);
  });

  it('keeps halls, stairs and lifts out of an answer, ignores unknown frames and strips, and repeats floor 1 above it', () => {
    const c = CASES[1];
    const frames = framesFor(c.plot, normaliseBrief(c), cfg);
    expect(fillFrame(frames, { frame: 'nope', strips: [] }, cfg)).toBeNull();
    const f = frames[0]!;
    const up = f.strips.find((s) => s.storey === 1)!;
    const layout = fillFrame(frames, { frame: f.key, name: 'x', idea: 'y', strips: [
      { id: 'missing', rooms: [{ name: 'Gym', kind: 'gym', lengthM: 4 }] },
      { id: up.id, rooms: [...up.rooms.map((r) => ({ ...r })), { name: 'Sneaky stair', kind: 'stair', lengthM: 3 }] },
    ] }, cfg)!;
    expect(layout.rooms.some((r) => r.name === 'Sneaky stair' || r.name === 'Gym')).toBe(false);
    expect(layout.rooms.filter((r) => KEPT.has(r.kind)).length).toBe(f.layout.rooms.filter((r) => KEPT.has(r.kind)).length);
    // Floor 2 gets floor 1's rooms in the same places.
    const at = (r: AiLayoutRoom) => `${r.kind}@${r.x.toFixed(2)},${r.y.toFixed(2)}`;
    const one = layout.rooms.filter((r) => r.storey === 1 && !KEPT.has(r.kind)).map(at).sort();
    const two = layout.rooms.filter((r) => r.storey === 2 && !KEPT.has(r.kind)).map(at).sort();
    expect(two).toEqual(one);
  });

  it('counts a strip as holding at least what the engine already put in it, even a flat turned across its hall', () => {
    const brief = normaliseBrief({ type: 'apartments', storeys: 3, units: 4 });
    const frames = framesFor({ widthM: 35, depthM: 50 }, brief, cfg);
    const p = framesPrompt(frames, brief, cfg);
    for (const [i, f] of p.frames.entries()) for (const [j, s] of f.strips.entries()) {
      const now = frames[i]!.strips[j]!.rooms.filter((r) => r.kind === 'flat').length;
      expect((s.holdsAtMost as Record<string, number>).flat ?? 0, `${f.frame} ${s.id}`).toBeGreaterThanOrEqual(now);
    }
  });

  it('tells a tall building to place each floor\'s rooms, not a total multiplied twice by the floors', () => {
    const brief = normaliseBrief({ type: 'hotel', storeys: 5, units: 40 });
    const frames = framesFor({ widthM: 40, depthM: 60 }, brief, cfg);
    expect(frames.length).toBeGreaterThan(0);
    const p = framesPrompt(frames, brief, cfg);
    expect(p).not.toHaveProperty('programmeAtLeast');
    expect(p.upperFloors).toMatch(/Floors 2 to 4 repeat floor 1/);
    const f = frames[0]!;
    expect(problemsOf({ type: 'hotel', storeys: 5, units: 40, plot: { widthM: 40, depthM: 60 } } as never, fillFrame(frames, asItIs(f), cfg)).problems).toEqual([]);
  });

  it('says strip by strip what an answer got wrong: rooms left out, too many in a strip, too many on a long hall', () => {
    const brief = normaliseBrief({ type: 'hotel', storeys: 5, units: 40 });
    const frames = framesFor({ widthM: 40, depthM: 60 }, brief, cfg);
    const f = frames[0]!;
    expect(frameAnswerProblems(frames, asItIs(f), cfg)).toEqual([]);
    const long = f.strips.find((s) => s.storey === 0 && s.hallM > 16 && s.rooms.some((r) => r.kind === 'guest-room'))!;
    const ground = f.strips.filter((s) => s.storey === 0);
    // Every guest room on the ground floor piled into the strip on the long hall, the others left with their service rooms.
    const guests = ground.flatMap((s) => s.rooms.filter((r) => r.kind === 'guest-room'));
    const piled = { ...asItIs(f), strips: ground.map((s) => ({ id: s.id, rooms: s === long ? guests : s.rooms.filter((r) => r.kind !== 'guest-room') })).filter((s) => s.rooms.length) };
    const said = frameAnswerProblems(frames, piled, cfg).join(' ');
    expect(said).toMatch(new RegExp(`Strip ${long.id} lies on a [0-9.]+ m hall and has ${guests.length} rooms like guest rooms`));
    const first = long.rooms.findIndex((r) => r.kind === 'guest-room');
    const dropped = { ...asItIs(f), strips: [{ id: long.id, rooms: long.rooms.filter((_, i) => i !== first) }] };
    expect(frameAnswerProblems(frames, dropped, cfg).join(' ')).toMatch(/Floor 0 has \d+ guest-room rooms; place all \d+/);
    expect(frameAnswerProblems(frames, { frame: 'f9' }, cfg)[0]).toMatch(/no frame "f9"/);
  });

  it('tells the model the programme it must keep and each strip, never coordinates to draw', () => {
    const c = CASES[0];
    const brief = normaliseBrief(c);
    const p = framesPrompt(framesFor(c.plot, brief, cfg), brief, cfg);
    const ground = p.frames[0]!.roomsToPlace.find((x) => x.floor === 0)!.rooms.find((r) => r.kind === 'guest-room')!;
    expect(ground.count).toBeGreaterThan(0);
    const strip = p.frames[0]!.strips[0]!;
    expect(strip).toHaveProperty('lengthM');
    expect(strip).toHaveProperty('opensOnto');
    expect(strip).not.toHaveProperty('x');
    expect(strip).not.toHaveProperty('now');
    expect(p.frames[0]!.roomsToPlace[0]!.rooms.some((r) => r.kind === 'guest-room')).toBe(true);
  });
});
