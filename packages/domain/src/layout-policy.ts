/**
 * The layout guide: a small network trained on the house solver's attempts that predicts how likely a recipe is to make
 * a checked, well-planned house on a plot, and how good. It only orders and repeats attempts; every house still passes every check.
 */
import type { DesignBrief, Plot, DesignConfig } from './design';
import { ARRANGEMENTS, recipeFromKey, type RemixRecipe } from './patterns';
import { mlpForward, unpackMlp, type Mlp, type PackedMlp } from './neural';
import packed from './layout-policy.generated.json' with { type: 'json' };

let guide: Mlp | null = null;
export function layoutGuide(): Mlp { guide ??= unpackMlp(packed as unknown as PackedMlp); return guide; }

export const POLICY_INPUTS = 40;
/** The arrangements the guide was trained on (later ones, such as clusters, are drawn without it). */
const TRAINED: readonly string[] = ARRANGEMENTS.slice(0, 12);

export function policyInputs(plot: Plot, b: DesignBrief, recipe: RemixRecipe, cfg: DesignConfig): Float32Array {
  const s = cfg.setbacksM; const w = plot.widthM - 2 * s.side; const d = plot.depthM - s.front - s.rear;
  const f = (c: unknown) => (c ? 1 : 0);
  const v = [w / 15, d / 20, (w * d) / 300, f(w < 13), f(w >= 16), w / Math.max(1, d), Math.min(w, 13) / 13 - 0.7,
    f(b.storeys === 2), b.bedrooms / 4, b.bathrooms / 2, f(b.ensuite), f(b.kitchen === 'open'),
    f(b.study), f(b.guestWc), f(b.store), b.parking / 2, f(b.bq), b.features.length / 3,
    (b.bedrooms * (b.storeys === 2 ? 0.6 : 1) * 60) / Math.max(40, w * d), f(b.roof === 'flat' || b.roof === 'hidden'),
    ...TRAINED.map((a) => f(recipe.arrangement === a)),
    f(recipe.kitchen === 'wing'), f(recipe.kitchen === 'row'), f(recipe.bedrooms === 'gallery'),
    f(recipe.upper === 'lounge'), f(recipe.upper === 'over-living'), f(recipe.upper === 'terrace'),
    f(b.allEnsuite), b.allEnsuite ? b.bedrooms / 4 : 0];
  if (v.length > POLICY_INPUTS) throw new Error('POLICY_INPUTS is too small');
  const x = new Float32Array(POLICY_INPUTS); x.set(v); return x;
}

/** `pass`: the chance one attempt makes a house worth showing; `quality`: its likely planning score, 0–1. */
export interface PolicyReading { pass: number; quality: number }

export function readPolicy(net: Mlp, plot: Plot, brief: DesignBrief, key: string, cfg: DesignConfig): PolicyReading | null {
  const recipe = recipeFromKey(key);
  if (!recipe || !TRAINED.includes(recipe.arrangement)) return null;
  const y = mlpForward(net, policyInputs(plot, brief, recipe, cfg));
  return { pass: 1 / (1 + Math.exp(-y[0]!)), quality: y[1]! };
}
