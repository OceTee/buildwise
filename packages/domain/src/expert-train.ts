/** Training for expert.ts: the encoder, then the ranker on questions held out of the encoder (cross-fitted). */
import { ASSISTANT_INTENTS, type TrainingExample } from './assistant';
import { RANK_FEATURES, candidates, expertIndex, type ExpertModel, type SearchDoc } from './expert';
import { docText, mlpForward, type TextNet } from './neural';
import { TEXT_DEFAULTS, trainMlp, trainTextNet, type Pair, type TextTrainOptions } from './neural-train';

const sentences = (t: string) => t.split(/(?<=[.!?])\s+/).filter((s) => s.length > 30);

export function trainEncoder(docs: SearchDoc[], intents: TrainingExample[], o: Partial<TextTrainOptions> = {}): TextNet {
  const pairs: Pair[] = [];
  docs.forEach((d, i) => {
    for (const q of [d.question, d.tags.join(' '), ...(d.asks ?? []), ...(d.asks ?? [])]) pairs.push({ query: q, doc: i });
    for (const s of sentences(d.answer)) pairs.push({ query: s, doc: i });
  });
  return trainTextNet(docs.map(docText), pairs, intents.map((e) => ({ text: e.text, label: ASSISTANT_INTENTS.indexOf(e.intent) })), { ...TEXT_DEFAULTS, buckets: 16384, dim: 64, epochs: 10, drop: 0.15, labels: ASSISTANT_INTENTS, ...o });
}

export const FOLDS = 5;
/** The documents with the asks of one fold taken out, and those asks as test questions. */
export function holdOut(docs: SearchDoc[], folds: number[]): { docs: SearchDoc[]; held: { query: string; id: string }[] } {
  const held: { query: string; id: string }[] = [];
  const kept = docs.map((d, i) => {
    const asks = (d.asks ?? []).filter((a, k) => { const out = folds.includes((k + i) % FOLDS); if (out) held.push({ query: a, id: d.id }); return !out; });
    return { ...d, asks };
  });
  return { docs: kept, held };
}

/** Answer outright when the top three are together at least this likely (`ExpertHit.sure`; checked against the blind set's totals in bench/blind-eval.ts). */
export const ANSWER_AT = 0.25;

export interface ExpertTrainReport { rows: number; answerAt: number; answered: number; precision: number; offTopicAnswered: number; top1: number; top3: number }

/** Trains the ranker on questions each fold's encoder never saw, then the encoder on everything. */
export function trainExpert(docs: SearchDoc[], intents: TrainingExample[], o: { folds: number[]; offTopic: string[]; encoder?: Partial<TextTrainOptions>; version: string; log?: (m: string) => void }): { model: ExpertModel; report: ExpertTrainReport } {
  const groups: { rows: { x: Float32Array; y: number }[]; off: boolean }[] = [];
  for (const f of o.folds) {
    const { docs: kept, held } = holdOut(docs, [f]);
    const net = trainEncoder(kept, intents, o.encoder); const ix = expertIndex(kept, net);
    for (const h of held) groups.push({ off: false, rows: candidates(ix, net, h.query).map((c) => ({ x: c.x, y: kept[c.i]!.id === h.id ? 1 : 0 })) });
    for (const t of o.offTopic) groups.push({ off: true, rows: candidates(ix, net, t).map((c) => ({ x: c.x, y: 0 })) });
    o.log?.(`fold ${f}: ${held.length} questions`);
  }
  const X = groups.flatMap((g) => g.rows);
  const mean = Array.from({ length: RANK_FEATURES }, (_, k) => X.reduce((s, r) => s + r.x[k]!, 0) / X.length);
  const std = mean.map((m, k) => Math.sqrt(X.reduce((s, r) => s + (r.x[k]! - m) ** 2, 0) / X.length) || 1);
  const norm = (x: Float32Array) => Float32Array.from(x, (v, k) => (v - mean[k]!) / std[k]!);
  const fit = (rows: typeof X, seed: number) => trainMlp(rows.map((r) => norm(r.x)), rows.map((r) => Float32Array.of(r.y)), rows.map(() => Uint8Array.of(1)), { hidden: [8], epochs: 25, batch: 64, lr: 0.004, decay: 0.05, seed, logits: 1 });
  // Honest numbers: the ranker is scored on halves it was not trained on.
  const tops: { p: number; ok: boolean; off: boolean }[] = []; let t1 = 0; let t3 = 0; let nq = 0;
  for (const half of [0, 1]) {
    const net = fit(groups.filter((_, i) => i % 2 !== half).flatMap((g) => g.rows), 5);
    for (const g of groups.filter((_, i) => i % 2 === half)) {
      const r = g.rows.map((x) => ({ y: x.y, p: 1 / (1 + Math.exp(-mlpForward(net, norm(x.x))[0]!)) })).sort((a, b) => b.p - a.p);
      tops.push({ p: r[0]!.p, ok: r[0]!.y === 1, off: g.off });
      if (!g.off) { nq++; if (r[0]!.y) t1++; if (r.slice(0, 3).some((x) => x.y)) t3++; }
    }
  }
  // The bar. Several documents often answer one question and share its probability, so it sits well under a half; the
  // off-topic messages (many full of building words) say how low it may go.
  const off = tops.filter((t) => t.off).map((t) => t.p).sort((a, b) => a - b);
  const answerAt = ANSWER_AT;
  const answered = tops.filter((t) => !t.off && t.p >= answerAt);
  const model: ExpertModel = { net: trainEncoder(docs, intents, o.encoder), ranker: fit(X, 5), mean, std, answerAt, version: o.version };
  return { model, report: { rows: X.length, answerAt, answered: answered.length / nq, precision: answered.filter((t) => t.ok).length / Math.max(1, answered.length), offTopicAnswered: off.filter((p) => p >= answerAt).length / Math.max(1, off.length), top1: t1 / nq, top3: t3 / nq } };
}
