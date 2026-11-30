import { DEFAULT_DESIGN_CONFIG, normaliseBrief, type DesignBrief, type Plot } from '../src/design';
import { recipeKey, type RemixRecipe } from '../src/patterns';
import { freeDesign, seededRandom, wellPlanned } from '../src/solver';
export const pick = <T,>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
export function randomCase(r: () => number): { plot: Plot; brief: DesignBrief } {
  const storeys = r() < 0.5 ? 2 : 1;
  const plot = { widthM: Math.round((9 + r() * 21) * 10) / 10, depthM: Math.round((18 + r() * 24) * 10) / 10 };
  const b: Partial<DesignBrief> = { type: storeys === 2 ? 'duplex' : 'bungalow', storeys, bedrooms: pick(r, [2, 3, 3, 4, 4, 5]), ...(r() < 0.6 ? {} : { bathrooms: pick(r, [1, 1, 2, 3]) }), ensuite: r() < 0.85, allEnsuite: r() < 0.3, kitchen: r() < 0.4 ? 'open' : 'closed', study: r() < 0.35, guestWc: r() < 0.7, store: r() < 0.6, parking: pick(r, [0, 1, 2]), bq: r() < 0.15, roof: pick(r, ['hip', 'gable', 'flat', 'hidden'] as const), features: (['gym', 'family-lounge', 'laundry', 'prayer'] as const).filter(() => r() < 0.12) as never };
  return { plot, brief: normaliseBrief(b) };
}
export function randomRecipe(r: () => number, storeys: number): RemixRecipe {
  return { arrangement: pick(r, ['behind', 'offset', 'pavilion', 'side-wing', 'split-wings'] as const), kitchen: pick(r, ['wing', 'row', 'any'] as const), bedrooms: storeys === 1 ? pick(r, ['gallery', 'lobby'] as const) : 'lobby', upper: storeys === 2 ? pick(r, ['lounge', 'over-living', 'terrace', 'none'] as const) : 'none' };
}
export function attempt(plot: Plot, brief: DesignBrief, recipe: RemixRecipe, seed: number) {
  const d = freeDesign(plot, brief, seed, DEFAULT_DESIGN_CONFIG, { idea: recipeKey(recipe) });
  const ok = !!d && d.checks.every((c) => c.status !== 'fail') && wellPlanned(d);
  return { ok, score: ok ? d!.review.score : 0 };
}
if (process.argv[2] === 'probe') {
  const r = seededRandom(5); const t0 = Date.now(); let ok = 0; const scores: number[] = []; const N = 4000; let cells = new Map<string, number[]>();
  for (let i = 0; i < N; i++) { const { plot, brief } = randomCase(r); const rec = randomRecipe(r, brief.storeys); const a = attempt(plot, brief, rec, Math.floor(r() * 1e9)); if (a.ok) { ok++; scores.push(a.score); } const k = `${brief.storeys} ${rec.arrangement}`; const c = cells.get(k) ?? [0, 0]; c[0]!++; if (a.ok) c[1]!++; cells.set(k, c); }
  scores.sort((a, b) => a - b); console.log(N, 'ms', Date.now() - t0, 'ok', ok / N, 'score p10/50/90', scores[Math.floor(scores.length * 0.1)], scores[Math.floor(scores.length / 2)], scores[Math.floor(scores.length * 0.9)]); console.log([...cells].map(([k, [n, o]]) => `${k} ${(o! / n!).toFixed(3)}`).join(' | '));
}
