
import { remixGallery } from '../src/remix';
import { ideaOf } from '../src/ideas';
import { seededRandom } from '../src/solver';
import { randomCase } from './policy-data';
const r = seededRandom(99); const N = Number(process.argv[2] ?? 60);
const cases = Array.from({ length: N }, () => randomCase(r));
const run = (guide: boolean, budget: number) => { let opts = 0, sc = 0, full = 0, arr = 0, none = 0, top3 = 0, top3n = 0; const t0 = performance.now(); let cons = 0;
  cases.forEach((c, i) => { const p = remixGallery(c.plot, c.brief, {}, { seed: 1000 + i, guide, budget }); cons += p.considered; opts += p.options.length; if (p.options.length >= 12) full++; if (!p.options.length) none++; for (const o of p.options) sc += o.design.review.score; const t = p.options.map((o) => o.design.review.score).sort((a, b) => b - a).slice(0, 3); for (const x of t) { top3 += x; top3n++; } arr += new Set(p.options.map((o) => (ideaOf(o.design.id) ?? o.design.id).split('.')[1])).size; });
  console.log(guide ? 'guide' : 'plain', budget, 'options/page', (opts / N).toFixed(2), 'full pages', full, 'empty', none, 'mean score', (sc / Math.max(1, opts)).toFixed(2), 'top3', (top3 / Math.max(1, top3n)).toFixed(2), 'arrangements', (arr / N).toFixed(2), 'drawn', (cons / N).toFixed(1), 'ms', Math.round((performance.now() - t0) / N)); };
run(false, 700); run(true, 700);
