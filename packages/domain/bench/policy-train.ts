import { writeModel } from './training/write-model';
import { DEFAULT_DESIGN_CONFIG } from '../src/design';
import { policyInputs } from '../src/layout-policy';
import { mlpForward, packMlp, type Mlp } from '../src/neural';
import { trainMlp } from '../src/neural-train';
import { seededRandom } from '../src/solver';
import { attempt, randomCase, randomRecipe } from './policy-data';
const seed = process.argv[4] === undefined ? undefined : Number(process.argv[4]);
if (seed !== undefined && (!Number.isSafeInteger(seed) || seed < 0 || seed >= 900000)) throw Error('Invalid development seed');
const N = Number(process.argv[2] ?? 600000); const r = seededRandom(seed ?? 20261129); const t0 = Date.now();
const X: Float32Array[] = []; const Y: Float32Array[] = []; const M: Uint8Array[] = [];
for (let i = 0; i < N; i++) { const { plot, brief } = randomCase(r); const rec = randomRecipe(r, brief.storeys); const a = attempt(plot, brief, rec, Math.floor(r() * (seed === undefined ? 1e9 : 900000))); X.push(policyInputs(plot, brief, rec, DEFAULT_DESIGN_CONFIG)); Y.push(Float32Array.of(a.ok ? 1 : 0, a.score / 100)); M.push(Uint8Array.of(1, a.ok ? 1 : 0)); if (i % 100000 === 99999) console.log('data', i + 1, Math.round((Date.now() - t0) / 1000) + 's'); }
const cut = Math.floor(N * 0.95);
const report = (net: Mlp) => {
  const idx = Array.from({ length: N - cut }, (_, i) => cut + i); const p = idx.map((i) => { const o = mlpForward(net, X[i]!); return { p: 1 / (1 + Math.exp(-o[0]!)), q: o[1]!, y: Y[i]![0]!, s: Y[i]![1]! }; });
  const pos = p.filter((x) => x.y); const sorted = [...p].sort((a, b) => a.p - b.p); let rank = 0; sorted.forEach((x, i) => { if (x.y) rank += i + 1; });
  const auc = (rank - (pos.length * (pos.length + 1)) / 2) / (pos.length * (p.length - pos.length));
  const ll = -p.reduce((s, x) => s + (x.y ? Math.log(x.p + 1e-9) : Math.log(1 - x.p + 1e-9)), 0) / p.length;
  const base = pos.length / p.length; const ms = pos.reduce((s, x) => s + x.s, 0) / pos.length; const r2 = 1 - pos.reduce((s, x) => s + (x.s - x.q) ** 2, 0) / pos.reduce((s, x) => s + (x.s - ms) ** 2, 0);
  const top = sorted.slice(-Math.floor(p.length * 0.12)); return `auc ${auc.toFixed(3)} logloss ${ll.toFixed(3)} (base ${(-(base * Math.log(base) + (1 - base) * Math.log(1 - base))).toFixed(3)}) precision@12% ${(top.filter((x) => x.y).length / top.length).toFixed(3)} score R2 ${r2.toFixed(3)}`;
};
const net = trainMlp(X.slice(0, cut), Y.slice(0, cut), M.slice(0, cut), { hidden: [64, 48], epochs: 10, batch: 256, lr: 0.003, decay: 0.0005, seed: seed ?? 4, logits: 1 }, (e, loss, n) => console.log('epoch', e + 1, loss.toFixed(4), report(n), Math.round((Date.now() - t0) / 1000) + 's'));
writeModel(new URL('../src/layout-policy.generated.json', import.meta.url), packMlp(net), process.argv[3]); console.log('saved', report(net));
