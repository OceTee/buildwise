import { describe, expect, it } from 'vitest';
import {
  accessProblems, designFromLayout, fillFrame, fitLengths, flatProblems, framesFor, framesPrompt, getMarket, institutionalProblems, normaliseBrief, planDistance,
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

  it('tells the model the programme it must keep and each strip, never coordinates to draw', () => {
    const c = CASES[0];
    const brief = normaliseBrief(c);
    const p = framesPrompt(framesFor(c.plot, brief, cfg), brief, cfg);
    expect(p.programmeAtLeast['guest-room']).toBeGreaterThanOrEqual(16);
    const strip = p.frames[0]!.strips[0]!;
    expect(strip).toHaveProperty('lengthM');
    expect(strip).toHaveProperty('opensOnto');
    expect(strip).not.toHaveProperty('x');
    expect(strip).not.toHaveProperty('now');
    expect(p.frames[0]!.roomsToPlace[0]!.rooms.some((r) => r.kind === 'guest-room')).toBe(true);
  });
});
