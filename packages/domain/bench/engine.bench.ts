/**
 * Design engine benchmark: times the hot paths the browser and the API run, and prints a fingerprint of their output
 * so a speed change can be shown to leave every design identical.
 *
 *   pnpm --filter @bw/api exec tsx ../../packages/domain/bench/engine.bench.ts
 *   BENCH_RUNS=9 pnpm --filter @bw/api exec tsx ../../packages/domain/bench/engine.bench.ts
 *
 * Each step reports its first call (what a person meets on a new brief), then the median of BENCH_RUNS more (default 5).
 */
import { createHash } from 'node:crypto';
import {
  DEFAULT_BRIEF, DEFAULT_DESIGN_CONFIG, DEFAULT_PROJECT, billOfMaterials, candidateDesigns, conceptSet, findDesign, furnishFloor, generateDesigns, planDistance,
  massingDistance, planProject, type Design, type DesignBrief, type Plot,
} from '../src/index';

const RUNS = Number(process.env.BENCH_RUNS ?? 5);
const cfg = DEFAULT_DESIGN_CONFIG;
const prefs = { taste: null, priorities: [], purpose: null } as const;

interface Case { name: string; plot: Plot; brief: Partial<DesignBrief> }
const CASES: Case[] = [
  { name: 'bungalow 3 bed 15x30', plot: { widthM: 15, depthM: 30 }, brief: { ...DEFAULT_BRIEF } },
  { name: 'bungalow 4 bed 18x36', plot: { widthM: 18, depthM: 36 }, brief: { ...DEFAULT_BRIEF, bedrooms: 4, study: true } },
  { name: 'duplex 4 bed 18x30', plot: { widthM: 18, depthM: 30 }, brief: { ...DEFAULT_BRIEF, type: 'duplex', storeys: 2, bedrooms: 4 } },
  { name: 'duplex 5 bed 12x30 narrow', plot: { widthM: 12, depthM: 30 }, brief: { ...DEFAULT_BRIEF, type: 'duplex', storeys: 2, bedrooms: 5 } },
  { name: 'apartments 4 storey 30x40', plot: { widthM: 30, depthM: 40 }, brief: { ...DEFAULT_BRIEF, type: 'apartments', storeys: 4, units: 8, bedrooms: 2 } },
  { name: 'office 6 storey 30x40', plot: { widthM: 30, depthM: 40 }, brief: { ...DEFAULT_BRIEF, type: 'office', storeys: 6 } },
];

const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x)) ?? 'undefined').digest('hex').slice(0, 12);
/** The first call (what a person meets on a new brief), then the median of RUNS more. */
function time<T>(fn: () => T): { first: number; ms: number; out: T } {
  const t0 = performance.now(); fn(); const first = performance.now() - t0;
  const ms: number[] = [];
  let out!: T;
  for (let i = 0; i < RUNS; i++) { const t = performance.now(); out = fn(); ms.push(performance.now() - t); }
  ms.sort((a, b) => a - b);
  return { first, ms: ms[Math.floor(ms.length / 2)]!, out };
}

const rows: { case: string; step: string; first: number | null; ms: number; fingerprint: string }[] = [];
const all = createHash('sha256');
let nextSeed = 1000;
for (const c of CASES) {
  const add = (step: string, r: { first: number | null; ms: number }, out: unknown) => { const f = out === undefined ? '' : hash(out); if (f) all.update(`${c.name}/${step}/${f}`); rows.push({ case: c.name, step, first: r.first, ms: r.ms, fingerprint: f }); };
  // The concept set first, so its first call is cold for this brief (as on the "Choose your design" step).
  const set = time(() => conceptSet(c.plot, c.brief, prefs, { cfg, seed: 12345 }));
  add('conceptSet (seed 12345)', set, set.out);
  // "Show me new ideas": the same brief with a fresh seed each time.
  const fresh = time(() => conceptSet(c.plot, c.brief, prefs, { cfg, seed: nextSeed++ }));
  add('conceptSet (new seed each run)', fresh, undefined);
  const gen = time(() => generateDesigns(c.plot, c.brief, cfg));
  add('generateDesigns', gen, gen.out);
  const cand = time(() => candidateDesigns(c.plot, c.brief, cfg));
  add('candidateDesigns', cand, cand.out.map((d) => [d.id, d.score, d.rooms.length]));
  const design: Design | undefined = set.out.options[0]?.design ?? gen.out.designs[0];
  if (!design) continue;
  const found = time(() => findDesign(c.plot, c.brief, design.id, cfg));
  add('findDesign', found, found.out?.id ?? null);
  const furn = time(() => Array.from({ length: design.storeys }, (_, s) => furnishFloor(design, s)));
  add('furnishFloor (all floors)', furn, furn.out);
  const bom = time(() => billOfMaterials(design, cfg));
  add('billOfMaterials', bom, bom.out);
  const plans = time(() => planProject(design, DEFAULT_PROJECT));
  add('planProject', plans, plans.out);
  const other = set.out.options[1]?.design ?? gen.out.designs[1];
  if (other) {
    const dist = time(() => [planDistance(design, other), massingDistance(design, other)]);
    add('planDistance + massingDistance', dist, dist.out);
  }
}

const w = Math.max(...rows.map((r) => r.case.length));
const s = Math.max(...rows.map((r) => r.step.length));
console.log(`Design engine benchmark: first call, then the median of ${RUNS} more (Node ${process.version})\n`);
console.log(`${'case'.padEnd(w)}  ${'step'.padEnd(s)}  ${'first ms'.padStart(9)}  ${'median ms'.padStart(9)}  output`);
for (const r of rows) console.log(`${r.case.padEnd(w)}  ${r.step.padEnd(s)}  ${(r.first ?? NaN).toFixed(1).padStart(9)}  ${r.ms.toFixed(1).padStart(9)}  ${r.fingerprint}`);
console.log(`\nOutput fingerprint: ${all.digest('hex').slice(0, 16)}`);
if (process.env.BENCH_JSON) console.log(JSON.stringify(rows));
