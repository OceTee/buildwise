import { describe, expect, it } from 'vitest';
import { LIBRARY_PATTERNS, layoutFamily, findDesign, ideaOf, normalisePattern, recipeFromKey, recipeIdea, recipeKey, remixGallery, remixRecipes, distinctDesigns, type PlanPattern } from '../src/index';

const plot = { widthM: 15.24, depthM: 30.48 };
const wide = { widthM: 18.29, depthM: 36.58 };

describe('plan patterns', () => {
  it('keeps only Kọ́léNest vocabulary and plain words from a model or a client', () => {
    const p = normalisePattern({ name: '<b>Courtyard</b> bungalow', arrangement: 'offset', kitchen: 'wing', storeys: 1, upper: 'terrace', tags: ['garden', 'spaceship', 'privacy'], moves: ['An L **round** a court', 42] }, { kind: 'web', url: 'https://example.com/plan', title: 'A plan' })!;
    expect(p.name).toBe('Courtyard bungalow');
    expect(p.name).not.toMatch(/[<>*]/);
    expect(p.arrangement).toBe('offset');
    expect(p.upper).toBeUndefined(); // a one-storey pattern has no upper floor
    expect(p.tags).toEqual(['garden', 'privacy']);
    expect(p.moves).toEqual(['An L round a court']);
    expect(p.source).toEqual({ kind: 'web', url: 'https://example.com/plan', title: 'A plan' });
    expect(normalisePattern({ name: 'x', arrangement: 'castle' }, { kind: 'web' })).toBeNull();
    expect(normalisePattern({ arrangement: 'behind' }, { kind: 'upload' })).toBeNull();
    expect(normalisePattern({ name: 'x', arrangement: 'behind' }, { kind: 'web', url: 'javascript:alert(1)' })!.source.url).toBeUndefined();
  });

  it('recipes round-trip through their key and carry a deterministic name', () => {
    const r = { arrangement: 'pavilion' as const, kitchen: 'wing' as const, bedrooms: 'gallery' as const, upper: 'terrace' as const };
    expect(recipeFromKey(recipeKey(r))).toEqual(r);
    expect(recipeFromKey('mix.castle.w.g.none')).toBeNull();
    expect(recipeIdea(r, 2).title).toBe('Sky Terrace Pavilion House');
    expect(recipeIdea(r, 1).title).toBe('Gallery Pavilion House'); // no upper floor on one storey
    expect(recipeIdea(r, 2).title).toBe(recipeIdea(r, 2).title);
  });

  it('crosses patterns into many recipes, and a person’s own upload leads', () => {
    const upload: PlanPattern = { id: 'upload:x', name: 'My favourite', source: { kind: 'upload' }, arrangement: 'split-wings', kitchen: 'wing', tags: [], moves: [] };
    const rs = remixRecipes([...LIBRARY_PATTERNS, upload], { taste: 'modern' }, 1, () => 0.5);
    expect(rs.length).toBeGreaterThan(15);
    expect(rs[0]!.recipe.arrangement).toBe('split-wings');
    expect(rs[0]!.parents.some((p) => p.id === 'upload:x')).toBe(true);
    // Two-storey-only patterns never feed a bungalow.
    expect(remixRecipes(LIBRARY_PATTERNS.filter((p) => p.storeys === 2), {}, 1)).toEqual([]);
  });
});

// Each gallery draws a few hundred houses: allow for a slow, busy machine.
describe('the options gallery', { timeout: 60_000 }, () => {
  it('gives a page of four to six checked houses for a duplex, one of each layout family, and a second page of new ones', () => {
    const prefs = { taste: 'modern' as const, priorities: ['garden' as const] };
    const p1 = remixGallery(plot, { type: 'duplex', bedrooms: 4 }, prefs, { seed: 42 });
    expect(p1.options.length).toBeGreaterThanOrEqual(4); expect(p1.options.length).toBeLessThanOrEqual(6);
    // One option per layout family; each says what makes it different, never a vague badge.
    expect(new Set(p1.options.map((o) => layoutFamily(o.design))).size).toBe(p1.options.length);
    for (const o of p1.options) expect(o.tag).not.toBe('A different take');
    for (const o of p1.options) {
      expect(o.design.checks.every((c) => c.status !== 'fail')).toBe(true);
      expect(o.title).toBeTruthy();
      expect(o.points.length).toBeGreaterThan(1);
    }
    expect(new Set(p1.options.map((o) => o.title)).size).toBe(p1.options.length); // never two names alike on a page
    const ids = p1.options.map((o) => o.design.id);
    const p2 = remixGallery(plot, { type: 'duplex', bedrooms: 4 }, prefs, { seed: 42, avoidIds: ids });
    expect(p2.options.length).toBeGreaterThanOrEqual(3);
    for (const o of p2.options) {
      expect(ids).not.toContain(o.design.id);
      expect(p1.options.every((a) => distinctDesigns(a.design, o.design))).toBe(true);
    }
  });

  it('every remix rebuilds from its id, title included, for the drawings and the Studio', () => {
    const p = remixGallery(wide, { type: 'bungalow', bedrooms: 4 }, {}, { seed: 7, count: 6 });
    const mix = p.options.filter((o) => o.design.id.includes('-mix.'));
    expect(mix.length).toBeGreaterThan(2);
    for (const o of mix) {
      const again = findDesign(wide, { type: 'bungalow', bedrooms: 4 }, o.design.id)!;
      expect(again.id).toBe(o.design.id);
      expect(again.concept?.title).toBe(o.design.concept?.title);
      expect(ideaOf(o.design.id)).toMatch(/^mix\./);
    }
  });

  it('“More like this” leans towards the liked option’s arrangement', () => {
    const p = remixGallery(wide, { type: 'bungalow', bedrooms: 4 }, {}, { seed: 11 });
    const liked = p.options.find((o) => o.design.id.includes('-mix.'))!;
    const arr = recipeFromKey(ideaOf(liked.design.id)!)!.arrangement;
    const more = remixGallery(wide, { type: 'bungalow', bedrooms: 4 }, {}, { seed: 12, likeId: liked.design.id, avoidIds: p.options.map((o) => o.design.id), count: 6 });
    const same = more.options.filter((o) => ideaOf(o.design.id)?.startsWith(`mix.${arr}.`)).length;
    expect(same).toBeGreaterThanOrEqual(Math.min(3, more.options.length));
  });

  it('other buildings keep the engine’s designs', () => {
    const p = remixGallery({ widthM: 20, depthM: 35 }, { type: 'apartments', storeys: 4 }, {}, { seed: 1 });
    expect(p.options.length).toBeGreaterThan(0);
    expect(p.options.every((o) => !o.design.id.startsWith('free-'))).toBe(true);
  });
});
