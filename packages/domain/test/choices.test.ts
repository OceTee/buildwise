import { describe, expect, it } from 'vitest';
import { ENGINE_CHOICE, choiceKey, ideaOf, leanWeight, leaningFor, learnLeanings, recipeFromKey, remixGallery, seededRandom, type GalleryChoice } from '../src/index';

const KEYS = ['mix.court.a.l.none', 'mix.offset.w.l.none', 'mix.behind.r.g.none', 'mix.spine.r.l.none', 'mix.split.a.l.none', ENGINE_CHOICE];
const shuffled = (r: () => number) => [...KEYS].map((k) => ({ k, v: r() })).sort((a, b) => a.v - b.v).map((x) => x.k);
const people = (n: number, choose: (shown: string[], r: () => number) => string, taste: string | null = null, seed = 1, from = 0): GalleryChoice[] => {
  const r = seededRandom(seed);
  return Array.from({ length: n }, (_, i) => { const shown = shuffled(r); return { session: `s${from + i}`, shown, chosen: choose(shown, r), taste }; });
};
const random = (shown: string[], r: () => number) => shown[Math.floor(r() * shown.length)]!;
const likesCourts = (shown: string[], r: () => number) => (r() < 0.6 ? KEYS[0]! : random(shown, r));

describe('learning from what people choose in the gallery', () => {
  it('leans towards a part people choose, and no way when they choose blind', () => {
    const liked = learnLeanings(people(80, likesCourts)).any!;
    expect(liked['a:court']!).toBeGreaterThan(0.3); expect(liked['a:offset']!).toBeLessThan(0);
    for (const v of Object.values(learnLeanings(people(400, random)).any ?? {})) expect(Math.abs(v!)).toBeLessThan(0.3);
  });
  it('does not mistake the first place on the page for a liking', () => {
    // Everyone takes the first card, and the courtyard house always has it.
    const rows = people(200, (s) => s[0]!).map((c) => { const shown = [KEYS[0]!, ...c.shown.filter((k) => k !== KEYS[0])]; return { ...c, shown, chosen: shown[0]! }; });
    const always = learnLeanings(rows).any!['a:court'] ?? 0;
    // Half of them take it from wherever it stands: that is a liking.
    const anywhere = learnLeanings(people(200, (s, r) => (r() < 0.5 ? KEYS[0]! : s[0]!))).any!['a:court']!;
    expect(Math.abs(always)).toBeLessThan(anywhere);
    expect(Math.abs(always)).toBeLessThan(0.2);
  });
  it('waits for enough people, and one person counts once however often they choose', () => {
    expect(learnLeanings(people(11, likesCourts))).toEqual({});
    const one = Array.from({ length: 500 }, (_, i): GalleryChoice => ({ session: 'busy', shown: KEYS, chosen: KEYS[3]!, taste: i % 2 ? 'modern' : null }));
    expect(learnLeanings(one)).toEqual({});
    const quiet = learnLeanings(people(40, random)).any ?? {}, crowded = learnLeanings([...people(40, random), ...one]).any ?? {};
    expect(Math.abs((crowded['a:spine'] ?? 0) - (quiet['a:spine'] ?? 0))).toBeLessThan(0.25);
  });
  it('keeps each taste to itself, over what everyone likes', () => {
    const l = learnLeanings([...people(60, likesCourts, 'tropical', 2), ...people(60, (s, r) => (r() < 0.6 ? KEYS[4]! : random(s, r)), 'modern', 3, 100)]);
    expect(leaningFor(l, 'tropical')['a:court']!).toBeGreaterThan(0.2); expect(leaningFor(l, 'modern')['a:split']!).toBeGreaterThan(0.2);
    expect(leaningFor(l, 'grand')).toEqual(l.any); expect(leaningFor(null, 'grand')).toEqual({});
  });
  it('ignores choices it cannot read, such as the ideas recorded before remixes', () => {
    const old = Array.from({ length: 50 }, (_, i): GalleryChoice => ({ session: `o${i}`, shown: ['breezeway', 'quiet-wing'], chosen: 'breezeway', taste: null }));
    expect(learnLeanings(old)).toEqual({});
    expect(choiceKey(null)).toBe(ENGINE_CHOICE); expect(choiceKey('breezeway')).toBe(ENGINE_CHOICE); expect(choiceKey(KEYS[0]!)).toBe(KEYS[0]);
  });
  it('moves what leads in the gallery a little, and changes nothing until something is learned', () => {
    for (const k of KEYS) { expect(leanWeight(k)).toBe(1); expect(leanWeight(k, { 'a:court': 9, 'k:row': -9 })).toBeLessThanOrEqual(1.7); expect(leanWeight(k, { 'k:row': -9 })).toBeGreaterThanOrEqual(0.6); }
    const draw = (lean?: Record<string, number>) => remixGallery({ widthM: 22, depthM: 40 }, { type: 'bungalow', storeys: 1, bedrooms: 3 }, { taste: 'modern' }, { seed: 4, count: 12, ...(lean ? { lean } : {}) }).options;
    const ids = (o: ReturnType<typeof draw>) => o.map((x) => x.design.id);
    const plain = draw(); expect(ids(draw({}))).toEqual(ids(plain));
    const wings = (o: ReturnType<typeof draw>) => o.filter((x) => recipeFromKey(ideaOf(x.design.id) ?? '')?.kitchen === 'wing').length;
    const more = draw({ 'k:wing': 0.5, 'k:row': -0.5, 'k:any': -0.5 });
    expect(wings(more)).toBeGreaterThanOrEqual(wings(plain)); expect(more.length).toBeGreaterThanOrEqual(plain.length - 1); // a lean may change what the wider round draws, never empty the page
    expect(more.every((x) => x.design.checks.every((c) => c.status !== 'fail'))).toBe(true);
    // The special layouts stay on the page whatever was learned.
    expect(new Set(draw({ 'a:court': -0.5, 'a:round': -0.5 }).map((x) => recipeFromKey(ideaOf(x.design.id) ?? '')?.arrangement)).size).toBeGreaterThan(3);
  }, 60_000);
});
