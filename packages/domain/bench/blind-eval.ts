/** Scores the expert search on the blind questions (totals only). Run after train:ai. */
import { readFileSync } from 'node:fs';
import { SEED_EXAMPLES, SEED_KNOWLEDGE } from '../src/assistant-seed';
import { buildBrain, respond, trainIntentModel } from '../src/assistant';
import { candidates, expertIndex, searchExpert, type ExpertModel, type SearchDoc } from '../src/expert';
import { ARCHITECTURE_KNOWLEDGE, BUILDING_KNOWLEDGE, EXPERT_KNOWLEDGE, EXPERT_METHODS, MEP_KNOWLEDGE } from '../src/knowledge';
import { expertModel, methodDoc } from '../src/expert-entry';
import { unpackMlp, unpackNet } from '../src/neural';
import blind from '../test/fixtures/expert-blind.json' with { type: 'json' };
const load = (p: any): ExpertModel => ({ version: p.version, answerAt: p.answerAt, mean: p.mean, std: p.std, net: unpackNet(p.net), ranker: unpackMlp(p.ranker) });
const now = expertModel(); const nowDocs: SearchDoc[] = [...SEED_KNOWLEDGE, ...EXPERT_KNOWLEDGE];
const runs: [string, SearchDoc[], ExpertModel][] = [['now', nowDocs, now]];
if (process.argv[2]) runs.unshift(['before', [...SEED_KNOWLEDGE, ...ARCHITECTURE_KNOWLEDGE, ...BUILDING_KNOWLEDGE, ...MEP_KNOWLEDGE], load(JSON.parse(readFileSync(process.argv[2], 'utf8')))]);
const nb = trainIntentModel(SEED_EXAMPLES, '2026');
for (const [name, docs, m] of runs) {
  const ix = expertIndex(docs, m.net); const brain = buildBrain(nb, [], docs); brain.expert = { answerAt: m.answerAt, find: (q, l) => searchExpert(ix, m, q, l) };
  for (const set of ['simple', 'hard']) {
    const qs = blind.filter((q) => q.set === set); const ans = qs.filter((q) => q.answers.length); const none = qs.filter((q) => !q.answers.length);
    const top = (k: number, f: (q: string) => string[]) => (ans.filter((q) => f(q.text).slice(0, k).some((i) => (q.answers as string[]).includes(i))).length / ans.length).toFixed(3);
    const rk = (q: string) => searchExpert(ix, m, q, 5).map((h) => h.doc.id); const kw = (q: string) => candidates(ix, m.net, q, docs.length).sort((a, b) => b.x[1]! - a.x[1]!).slice(0, 5).map((c) => docs[c.i]!.id);
    console.log(name, set, 'answerable', ans.length, 'ranker top1', top(1, rk), 'top3', top(3, rk), 'top5', top(5, rk), '| keywords', top(1, kw), top(3, kw));
    for (const t of [m.answerAt, 0.2, 0.3, 0.4, 0.5]) { const r = ans.map((q) => ({ q, h: searchExpert(ix, m, q.text, 1)[0]! })); const a = r.filter((x) => x.h && x.h.sure >= t); const n = none.filter((q) => (searchExpert(ix, m, q.text, 1)[0]?.sure ?? 0) >= t); const off = n.filter((q) => q.discipline === 'outside').length; console.log('   at', t, 'answered', (a.length / ans.length).toFixed(2), 'right', (a.filter((x) => (x.q.answers as string[]).includes(x.h.doc.id)).length / Math.max(1, a.length)).toFixed(3), 'none-answered', `${n.length}/${none.length}`, 'off-topic', off); }
    const rs = ans.map((q) => respond(brain, q.text, { plot: null, brief: {} }).knowledgeId); console.log('   assistant: replied', (rs.filter(Boolean).length / ans.length).toFixed(2), 'right overall', (rs.filter((id, i) => id && (ans[i]!.answers as string[]).includes(id)).length / ans.length).toFixed(3));
  }
  if (name === 'now') { const mx = expertIndex(EXPERT_METHODS.map(methodDoc), m.net); const g = blind.filter((q) => q.methods.length); console.log('methods', g.length, 'top1', (g.filter((q) => (q.methods as string[]).includes(searchExpert(mx, m, q.text, 1)[0]?.doc.id ?? '')).length / g.length).toFixed(3), 'top2', (g.filter((q) => searchExpert(mx, m, q.text, 2).some((h) => (q.methods as string[]).includes(h.doc.id))).length / g.length).toFixed(3)); }
}
