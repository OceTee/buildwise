/**
 * Expert search: finds the knowledge that answers a question, and how sure it is.
 *
 * Three readings of the question are combined: keyword search (BM25) over each answer, its tags, the other ways people
 * ask it and thesaurus concepts; the neural encoder's closeness to the answer and to those other phrasings; and the
 * overlap of concepts. A small network (the ranker), trained on questions the encoder had not seen, weighs them into a
 * probability that a document answers the question. Below `answerAt` the assistant says it does not know.
 */
import { words, type KnowledgeDoc } from './assistant';
import { conceptsOf, cosine, docText, encodeText, mlpForward, type Mlp, type TextNet } from './neural';

export interface ExpertModel { net: TextNet; ranker: Mlp; mean: number[]; std: number[]; /** Answer directly at or above this probability. */ answerAt: number; version: string }
export interface SearchDoc extends KnowledgeDoc { asks?: string[]; discipline?: string }
export interface ExpertHit { doc: SearchDoc; score: number; prob: number; /** How likely it is that this or the next two answer it: several documents often answer one question and share its probability. */ sure: number }

const STOP = new Set('a an the and or but if of to in on at for with from by as is are was were be been am i me my we our you your it its this that these those there here so do does did can could would will shall should just very really please want wants need needs like also some any about into than then how what'.split(' '));
const stem = (w: string) => (w.length > 4 ? w.replace(/(ings?|ed|ies|es|s)$/, '') : w);

/** Search terms: stems and concepts (`~12`). */
export function terms(text: string): string[] {
  return [...conceptsOf(text).map((c) => `~${c}`), ...words(text).filter((w) => !STOP.has(w) && w !== '<num>').map(stem)];
}

export interface ExpertIndex {
  docs: SearchDoc[];
  tf: Map<string, number>[]; len: number[]; avg: number; df: Map<string, number>;
  head: Set<string>[]; asks: Set<string>[][]; concepts: Set<number>[];
  vec: Float32Array[]; askVec: Float32Array[][];
}

export function expertIndex(docs: SearchDoc[], net: TextNet): ExpertIndex {
  const head = docs.map((d) => terms(`${d.question} ${d.tags.join(' ')}`));
  const bags = docs.map((d, i) => [...head[i]!, ...head[i]!, ...terms(d.answer), ...(d.asks ?? []).flatMap(terms)]);
  const tf = bags.map((t) => { const m = new Map<string, number>(); for (const x of t) m.set(x, (m.get(x) ?? 0) + 1); return m; });
  const df = new Map<string, number>(); for (const m of tf) for (const k of m.keys()) df.set(k, (df.get(k) ?? 0) + 1);
  const len = bags.map((b) => b.length);
  return {
    docs, tf, len, df, avg: len.reduce((a, b) => a + b, 0) / Math.max(1, len.length),
    head: head.map((h, i) => new Set([...h, ...(docs[i]!.asks ?? []).flatMap(terms)])),
    asks: docs.map((d) => [d.question, ...(d.asks ?? [])].map((a) => new Set(terms(a)))),
    concepts: docs.map((d) => new Set(conceptsOf(`${d.question} ${d.tags.join(' ')}`))),
    vec: docs.map((d) => encodeText(net, docText(d)).vec),
    askVec: docs.map((d) => [d.question, ...(d.asks ?? [])].map((a) => encodeText(net, a).vec)),
  };
}

const idf = (ix: ExpertIndex, t: string) => { const n = ix.df.get(t) ?? 0; return Math.log(1 + (ix.docs.length - n + 0.5) / (n + 0.5)); };

export const RANK_FEATURES = 12;

/** The best candidates for a question with the features the ranker weighs. */
export function candidates(ix: ExpertIndex, net: TextNet, query: string, keep = 12): { i: number; x: Float32Array; base: number }[] {
  const q = [...new Set(terms(query))]; const qc = new Set(conceptsOf(query)); const v = encodeText(net, query).vec;
  const qMass = q.reduce((s, t) => s + idf(ix, t), 0) || 1;
  const bm = ix.tf.map((m, i) => { let s = 0; for (const t of q) { const f = m.get(t); if (f) s += idf(ix, t) * ((f * 2.4) / (f + 1.4 * (0.25 + (0.75 * ix.len[i]!) / ix.avg))); } return s; });
  const cd = ix.vec.map((d) => cosine(d, v)); const ca = ix.askVec.map((as) => Math.max(...as.map((a) => cosine(a, v))));
  const mxB = Math.max(1e-6, ...bm); const mxD = Math.max(1e-6, ...cd); const mxA = Math.max(1e-6, ...ca);
  const base = bm.map((b, i) => b / mxB + 0.4 * cd[i]! + 0.4 * ca[i]!);
  const order = base.map((s, i) => ({ s, i })).sort((a, b) => b.s - a.s).slice(0, keep);
  const second = order[1]?.s ?? 0;
  return order.map(({ i, s }, rank) => {
    const covered = q.reduce((t, w) => t + (ix.tf[i]!.has(w) ? idf(ix, w) : 0), 0) / qMass;
    const headCov = q.reduce((t, w) => t + (ix.head[i]!.has(w) ? idf(ix, w) : 0), 0) / qMass;
    let jac = 0; for (const a of ix.asks[i]!) { let n = 0; for (const t of q) if (a.has(t)) n += idf(ix, t); let m = 0; for (const t of a) m += idf(ix, t); jac = Math.max(jac, n / (qMass + m - n || 1)); }
    let co = 0; for (const c of qc) if (ix.concepts[i]!.has(c)) co++;
    return { i, base: s, x: Float32Array.from([bm[i]! / mxB, Math.log1p(bm[i]!), Math.log1p(mxB), cd[i]!, cd[i]! / mxD, ca[i]!, ca[i]! / mxA, covered, headCov, jac, qc.size ? co / qc.size : 0, rank === 0 ? s - second : s - order[0]!.s]) };
  });
}

/** The answers to a question, likeliest first. */
export function searchExpert(ix: ExpertIndex, model: ExpertModel, query: string, limit = 5): ExpertHit[] {
  if (!terms(query).length) return [];
  const hits = candidates(ix, model.net, query).map(({ i, x }): ExpertHit => {
    const n = Float32Array.from(x, (v, k) => (v - model.mean[k]!) / model.std[k]!);
    const logit = mlpForward(model.ranker, n)[0]!;
    return { doc: ix.docs[i]!, score: logit, prob: 1 / (1 + Math.exp(-logit)), sure: 0 };
  }).sort((a, b) => b.score - a.score);
  for (let i = 0; i < hits.length; i++) hits[i]!.sure = 1 - hits.slice(i, i + 3).reduce((t, h) => t * (1 - h.prob), 1);
  return hits.slice(0, limit);
}
