/**
 * Small neural networks, trained here and run anywhere: no service, no GPU, no dependency.
 *
 *  - A text encoder: hashed word and letter-group embeddings, pooled, then a residual hidden layer, giving one vector
 *    per text. Trained contrastively (neural-train.ts) so a question lands near the answer that serves it, whatever
 *    words it uses and however it is spelt; a second head reads the kind of message.
 *  - A plain multi-layer network (`Mlp`) for tabular inputs (layout-policy.ts).
 *
 * Forward passes only. Weights ship as 8-bit numbers (`packNet`), so a model is a few hundred kilobytes.
 */
import { words } from './assistant';
import { CONCEPTS } from './knowledge/thesaurus';

export interface TextNet {
  buckets: number; dim: number; hidden: number;
  /** buckets × dim */ emb: Float32Array;
  /** hidden × dim, hidden */ w1: Float32Array; b1: Float32Array;
  /** dim × hidden */ w2: Float32Array;
  labels: string[];
  /** labels × dim, labels */ head: Float32Array; hb: Float32Array;
}

const SMALL = new Set('a an the and or but if of to in on at for with from by as is are was were be been am i me my we our you your it its this that these those there here so do does did can could will would shall should just very really please'.split(' '));

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export const stem = (w: string) => (w.length > 4 ? w.replace(/(ings?|ed|ies|es|s)$/, '') : w);

/** Every concept phrase as its words, longest first, so "soak away pit" is found before "pit". */
let phrases: Map<string, { ws: string[]; c: number }[]> | null = null;
function phraseTable() {
  if (phrases) return phrases;
  const t = new Map<string, { ws: string[]; c: number }[]>();
  CONCEPTS.forEach((list, c) => { for (const p of list) { const ws = words(p).map(stem); const k = ws[0]!; const l = t.get(k) ?? []; l.push({ ws, c }); t.set(k, l); } });
  for (const l of t.values()) l.sort((a, b) => b.ws.length - a.ws.length);
  phrases = t;
  return t;
}

/** The thesaurus concepts a text mentions. */
export function conceptsOf(text: string): number[] {
  const ws = words(text).map(stem); const t = phraseTable(); const out: number[] = [];
  for (let i = 0; i < ws.length; i++) {
    const hit = t.get(ws[i]!)?.find((p) => p.ws.every((w, k) => ws[i + k] === w));
    if (hit) out.push(hit.c);
  }
  return out;
}

/** Hashed features of a text with their weights: stems, letter groups (so misspellings still match) and word pairs. */
export function textFeatures(text: string, buckets: number): { ids: number[]; ws: number[] } {
  const ids: number[] = []; const ws: number[] = [];
  const add = (f: string, w: number) => { ids.push(fnv(f) % buckets); ws.push(w); };
  const all = words(text);
  const content = all.filter((w) => !SMALL.has(w));
  for (const w of content) {
    if (w === '<num>') { add('n', 0.3); continue; }
    add(`w:${stem(w)}`, 1);
    if (w.length >= 4) {
      const p = `#${w}#`;
      const n = p.length - 3;
      for (let i = 0; i < n; i++) add(`g:${p.slice(i, i + 4)}`, 1 / Math.sqrt(n));
    }
  }
  for (let i = 0; i + 1 < content.length; i++) add(`p:${stem(content[i]!)}_${stem(content[i + 1]!)}`, 0.5);
  const cs = [...new Set(conceptsOf(text))];
  for (const c of cs) add(`c:${c}`, 1.4);
  for (let i = 0; i < cs.length && i < 6; i++) for (let k = i + 1; k < cs.length && k < 6; k++) add(`cc:${Math.min(cs[i]!, cs[k]!)}_${Math.max(cs[i]!, cs[k]!)}`, 0.5);
  if (all.length) add(`s:${all[0]}`, 0.3);
  return { ids, ws };
}

/** The pooled, normalised-input vector: the mean embedding, scaled so length does not matter. */
export function pool(net: TextNet, f: { ids: number[]; ws: number[] }, out: Float32Array): number {
  out.fill(0);
  let s2 = 0;
  for (let k = 0; k < f.ids.length; k++) {
    const w = f.ws[k]!; s2 += w * w;
    const o = f.ids[k]! * net.dim;
    for (let j = 0; j < net.dim; j++) out[j]! += w * net.emb[o + j]!;
  }
  const scale = s2 > 0 ? 1 / Math.sqrt(s2) : 0;
  for (let j = 0; j < net.dim; j++) out[j]! *= scale;
  return scale;
}

/** h → h + W2·relu(W1·h + b1). */
export function residual(net: TextNet, h: Float32Array, z: Float32Array, a: Float32Array): void {
  const { dim, hidden } = net;
  for (let i = 0; i < hidden; i++) {
    let s = net.b1[i]!; const o = i * dim;
    for (let j = 0; j < dim; j++) s += net.w1[o + j]! * h[j]!;
    a[i] = s > 0 ? s : 0;
  }
  for (let j = 0; j < dim; j++) {
    let s = h[j]!; const o = j * hidden;
    for (let i = 0; i < hidden; i++) s += net.w2[o + i]! * a[i]!;
    z[j] = s;
  }
}

export interface Encoded { vec: Float32Array; scores: Record<string, number> }

/** A text as a unit vector, and how likely each label of the second head is. */
export function encodeText(net: TextNet, text: string): Encoded {
  const h = new Float32Array(net.dim); const z = new Float32Array(net.dim); const a = new Float32Array(net.hidden);
  pool(net, textFeatures(text, net.buckets), h);
  residual(net, h, z, a);
  const logits = net.labels.map((_, l) => { let s = net.hb[l]!; for (let j = 0; j < net.dim; j++) s += net.head[l * net.dim + j]! * z[j]!; return s; });
  const max = Math.max(...logits);
  const ex = logits.map((x) => Math.exp(x - max)); const sum = ex.reduce((p, c) => p + c, 0);
  const scores = Object.fromEntries(net.labels.map((l, i) => [l, ex[i]! / sum]));
  let n = 0; for (let j = 0; j < net.dim; j++) n += z[j]! * z[j]!;
  n = Math.sqrt(n) || 1;
  for (let j = 0; j < net.dim; j++) z[j]! /= n;
  return { vec: z, scores };
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0; for (let j = 0; j < a.length; j++) s += a[j]! * b[j]!;
  return s;
}

/** How a knowledge document is read by the encoder. */
export const docText = (d: { question: string; answer: string; tags: string[] }) => `${d.question} ${d.question} ${d.tags.join(' ')} ${d.answer}`;

// ---------------------------------------------------------------- plain multi-layer network

export interface Mlp { sizes: number[]; w: Float32Array[]; b: Float32Array[] }

/** Forward pass with ReLU hidden layers and a linear output. */
export function mlpForward(net: Mlp, x: ArrayLike<number>): Float32Array {
  let cur = Float32Array.from(x as ArrayLike<number>);
  for (let l = 0; l < net.w.length; l++) {
    const inN = net.sizes[l]!; const outN = net.sizes[l + 1]!;
    const next = new Float32Array(outN); const w = net.w[l]!; const b = net.b[l]!;
    for (let i = 0; i < outN; i++) {
      let s = b[i]!; const o = i * inN;
      for (let j = 0; j < inN; j++) s += w[o + j]! * cur[j]!;
      next[i] = l < net.w.length - 1 && s < 0 ? 0 : s;
    }
    cur = next;
  }
  return cur;
}

// ---------------------------------------------------------------- packing

/** Each row (of `rowLen`) as signed bytes with its own scale: about four times smaller, and as accurate in practice. */
export interface Packed { n: number; rowLen: number; scales: string; data: string }

const toB64 = (u: Uint8Array): string => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = (s: string): Uint8Array => { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };

export function pack(x: Float32Array, rowLen: number): Packed {
  const rows = Math.ceil(x.length / rowLen);
  const scales = new Float32Array(rows); const data = new Int8Array(x.length);
  for (let r = 0; r < rows; r++) {
    let m = 0; for (let j = r * rowLen; j < Math.min(x.length, (r + 1) * rowLen); j++) m = Math.max(m, Math.abs(x[j]!));
    scales[r] = m / 127;
    if (m > 0) for (let j = r * rowLen; j < Math.min(x.length, (r + 1) * rowLen); j++) data[j] = Math.round(x[j]! / scales[r]!);
  }
  return { n: x.length, rowLen, scales: toB64(new Uint8Array(scales.buffer)), data: toB64(new Uint8Array(data.buffer)) };
}
export function unpack(p: Packed): Float32Array {
  const scales = new Float32Array(fromB64(p.scales).buffer); const data = new Int8Array(fromB64(p.data).buffer);
  const x = new Float32Array(p.n);
  for (let i = 0; i < p.n; i++) x[i] = data[i]! * scales[Math.floor(i / p.rowLen)]!;
  return x;
}

export interface PackedTextNet { buckets: number; dim: number; hidden: number; labels: string[]; emb: Packed; w1: Packed; b1: Packed; w2: Packed; head: Packed; hb: Packed }
export const packNet = (t: TextNet): PackedTextNet => ({
  buckets: t.buckets, dim: t.dim, hidden: t.hidden, labels: t.labels, emb: pack(t.emb, t.dim), w1: pack(t.w1, t.dim), b1: pack(t.b1, t.hidden),
  w2: pack(t.w2, t.hidden), head: pack(t.head, t.dim), hb: pack(t.hb, t.labels.length),
});
export const unpackNet = (p: PackedTextNet): TextNet => ({
  buckets: p.buckets, dim: p.dim, hidden: p.hidden, labels: p.labels, emb: unpack(p.emb), w1: unpack(p.w1), b1: unpack(p.b1), w2: unpack(p.w2), head: unpack(p.head), hb: unpack(p.hb),
});
export interface PackedMlp { sizes: number[]; w: Packed[]; b: Packed[] }
export const packMlp = (m: Mlp): PackedMlp => ({ sizes: m.sizes, w: m.w.map((x, l) => pack(x, m.sizes[l]!)), b: m.b.map((x) => pack(x, x.length)) });
export const unpackMlp = (p: PackedMlp): Mlp => ({ sizes: p.sizes, w: p.w.map(unpack), b: p.b.map(unpack) });
