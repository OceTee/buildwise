/**
 * The layout guide: a small network that has watched the house solver try very many designs, and predicts for a plot,
 * a brief and a recipe how likely an attempt is to make a checked, well-planned house and how good it will be. It only
 * orders and repeats attempts (which recipes to try, and how often); every house still passes every check.
 */
import type { DesignBrief, Plot, DesignConfig } from './design';
import { ARRANGEMENTS, recipeFromKey, type RemixRecipe } from './patterns';
import { mlpForward, unpackMlp, type Mlp, type PackedMlp } from './neural';
import packed from './layout-policy.generated.json' with { type: 'json' };

let guide: Mlp | null = null;
/** The trained guide, unpacked once. */
export function layoutGuide(): Mlp { guide ??= unpackMlp(packed as unknown as PackedMlp); return guide; }

export const POLICY_INPUTS = 40;
/** The arrangements the guide was trained on (later ones, such as clusters, are drawn without it). */
const TRAINED: readonly string[] = ARRANGEMENTS.slice(0, 12);

/** What the network sees: the buildable land, the programme, and the recipe. */
export function policyInputs(plot: Plot, b: DesignBrief, recipe: RemixRecipe, cfg: DesignConfig): Float32Array {
  const s = cfg.setbacksM;
  const w = plot.widthM - 2 * s.side; const d = plot.depthM - s.front - s.rear;
  const x = new Float32Array(POLICY_INPUTS); let k = 0;
  const put = (v: number) => { x[k++] = v; };
  put(w / 15); put(d / 20); put((w * d) / 300); put(w < 13 ? 1 : 0); put(w >= 16 ? 1 : 0); put(w / Math.max(1, d)); put(Math.min(w, 13) / 13 - 0.7);
  put(b.storeys === 2 ? 1 : 0); put(b.bedrooms / 4); put(b.bathrooms / 2); put(b.ensuite ? 1 : 0); put(b.kitchen === 'open' ? 1 : 0);
  put(b.study ? 1 : 0); put(b.guestWc ? 1 : 0); put(b.store ? 1 : 0); put(b.parking / 2); put(b.bq ? 1 : 0); put(b.features.length / 3);
  put((b.bedrooms * (b.storeys === 2 ? 0.6 : 1) * 60) / Math.max(40, w * d)); put(b.roof === 'flat' || b.roof === 'hidden' ? 1 : 0);
  for (const a of TRAINED) put(recipe.arrangement === a ? 1 : 0);
  put(recipe.kitchen === 'wing' ? 1 : 0); put(recipe.kitchen === 'row' ? 1 : 0); put(recipe.bedrooms === 'gallery' ? 1 : 0);
  put(recipe.upper === 'lounge' ? 1 : 0); put(recipe.upper === 'over-living' ? 1 : 0); put(recipe.upper === 'terrace' ? 1 : 0);
  put(b.allEnsuite ? 1 : 0); put(b.allEnsuite ? b.bedrooms / 4 : 0);
  if (k > POLICY_INPUTS) throw new Error('POLICY_INPUTS is too small');
  return x;
}

export interface PolicyReading { /** Chance one attempt makes a house worth showing. */ pass: number; /** Its likely planning score, 0–1. */ quality: number }

export function readPolicy(net: Mlp, plot: Plot, brief: DesignBrief, key: string, cfg: DesignConfig): PolicyReading | null {
  const recipe = recipeFromKey(key);
  if (!recipe || !TRAINED.includes(recipe.arrangement)) return null;
  const y = mlpForward(net, policyInputs(plot, brief, recipe, cfg));
  return { pass: 1 / (1 + Math.exp(-y[0]!)), quality: y[1]! };
}
