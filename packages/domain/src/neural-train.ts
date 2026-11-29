/**
 * Training for neural.ts, by plain backpropagation with Adam. Used by scripts/train-ai.ts and the tests, never at run
 * time. Everything is seeded, so the same data gives the same model.
 */
import { pool, residual, textFeatures, type Mlp, type TextNet } from './neural';
import { seededRandom } from './solver';

type Rng = () => number;
const gauss = (r: Rng) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const init = (n: number, scale: number, r: Rng) => { const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = gauss(r) * scale; return x; };

class Adam {
  private m: Float32Array; private v: Float32Array; private last: Int32Array | null = null; private t = 0;
  constructor(private x: Float32Array, private lr: number, private decay = 0, private rowLen = 0) { this.m = new Float32Array(x.length); this.v = new Float32Array(x.length); if (rowLen) this.last = new Int32Array(x.length / rowLen); }
  tick() { this.t++; }
  private one(i: number, g: number, c1: number, c2: number) {
    this.m[i] = 0.9 * this.m[i]! + 0.1 * g; this.v[i] = 0.999 * this.v[i]! + 0.001 * g * g;
    this.x[i]! -= this.lr * ((this.m[i]! / c1) / (Math.sqrt(this.v[i]! / c2) + 1e-8) + this.decay * this.x[i]!);
  }
  step(g: Float32Array, rows?: Set<number>) {
    const c1 = 1 - 0.9 ** this.t; const c2 = 1 - 0.999 ** this.t;
    if (rows && this.rowLen) { for (const r of rows) { const o = r * this.rowLen; for (let j = o; j < o + this.rowLen; j++) { this.one(j, g[j]!, c1, c2); g[j] = 0; } } return; }
    for (let i = 0; i < g.length; i++) { this.one(i, g[i]!, c1, c2); g[i] = 0; }
  }
  set rate(lr: number) { this.lr = lr; }
}

// ---------------------------------------------------------------- the text encoder

export interface Pair { query: string; doc: number }
export interface Labelled { text: string; label: number }
export interface TextTrainOptions { buckets: number; dim: number; hidden: number; epochs: number; batch: number; lr: number; temp: number; seed: number; labels: string[]; labelWeight: number; drop: number; decay: number; noise: number }
export const TEXT_DEFAULTS: TextTrainOptions = { buckets: 8192, dim: 48, hidden: 96, epochs: 40, batch: 64, lr: 0.004, temp: 0.08, seed: 7, labels: [], labelWeight: 0.6, drop: 0.2, decay: 0.002, noise: 0.25 };

const PREFIX = ['', '', '', 'please ', 'abeg ', 'i want to know ', 'can you tell me ', 'explain ', 'pls ', 'good day ', 'how i go take know '];
/** The way people really type: a letter missing, doubled or swapped, a word left out, a polite opening. */
export function roughen(text: string, r: Rng, p: number): string {
  const ws = text.split(' ').filter((_, i, all) => all.length < 4 || r() > p * 0.3).map((w) => {
    if (w.length < 4 || r() > p * 0.5) return w;
    const i = 1 + Math.floor(r() * (w.length - 2)); const k = r();
    return k < 0.35 ? w.slice(0, i) + w.slice(i + 1) : k < 0.65 ? w.slice(0, i) + w[i] + w.slice(i) : w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2);
  });
  return (r() < p ? PREFIX[Math.floor(r() * PREFIX.length)]! : '') + ws.join(' ');
}

interface Pass { f: { ids: number[]; ws: number[] }; scale: number; h: Float32Array; z: Float32Array; a: Float32Array; u: Float32Array; n: number }

export function trainTextNet(docs: string[], pairs: Pair[], labelled: Labelled[], o: TextTrainOptions, onEpoch?: (e: number, loss: number, net: TextNet) => void): TextNet {
  const r = seededRandom(o.seed);
  const L = Math.max(1, o.labels.length);
  const net: TextNet = {
    buckets: o.buckets, dim: o.dim, hidden: o.hidden, labels: o.labels,
    emb: init(o.buckets * o.dim, 0.1, r), w1: init(o.hidden * o.dim, 1 / Math.sqrt(o.dim), r), b1: new Float32Array(o.hidden),
    w2: init(o.dim * o.hidden, 0.2 / Math.sqrt(o.hidden), r), head: init(L * o.dim, 0.05, r), hb: new Float32Array(L),
  };
  const G = { emb: new Float32Array(net.emb.length), w1: new Float32Array(net.w1.length), b1: new Float32Array(net.b1.length), w2: new Float32Array(net.w2.length), head: new Float32Array(net.head.length), hb: new Float32Array(net.hb.length) };
  const opt = { emb: new Adam(net.emb, o.lr, 0, o.dim), w1: new Adam(net.w1, o.lr / 2, o.decay), b1: new Adam(net.b1, o.lr / 2), w2: new Adam(net.w2, o.lr / 2, o.decay), head: new Adam(net.head, o.lr, o.decay), hb: new Adam(net.hb, o.lr) };
  const touched = new Set<number>();

  const forward = (text: string, drop: number): Pass => {
    let f = textFeatures(text, o.buckets);
    if (drop > 0 && f.ids.length > 3) { const keep = f.ids.map(() => r() >= drop); if (keep.some(Boolean)) f = { ids: f.ids.filter((_, i) => keep[i]), ws: f.ws.filter((_, i) => keep[i]) }; }
    const h = new Float32Array(o.dim); const z = new Float32Array(o.dim); const a = new Float32Array(o.hidden);
    const scale = pool(net, f, h); residual(net, h, z, a);
    let n = 0; for (let j = 0; j < o.dim; j++) n += z[j]! * z[j]!;
    n = Math.sqrt(n) || 1;
    const u = new Float32Array(o.dim); for (let j = 0; j < o.dim; j++) u[j] = z[j]! / n;
    return { f, scale, h, z, a, u, n };
  };
  /** Backward from the gradient at z. */
  const backZ = (p: Pass, gz: Float32Array) => {
    const gh = Float32Array.from(gz); const ga = new Float32Array(o.hidden);
    for (let j = 0; j < o.dim; j++) { const g = gz[j]!; const q = j * o.hidden; for (let i = 0; i < o.hidden; i++) { const ai = p.a[i]!; if (ai > 0) { ga[i]! += net.w2[q + i]! * g; G.w2[q + i]! += g * ai; } } }
    for (let i = 0; i < o.hidden; i++) {
      if (p.a[i]! <= 0) continue;
      const g = ga[i]!; const q = i * o.dim; G.b1[i]! += g;
      for (let j = 0; j < o.dim; j++) { G.w1[q + j]! += g * p.h[j]!; gh[j]! += net.w1[q + j]! * g; }
    }
    for (let k = 0; k < p.f.ids.length; k++) { const id = p.f.ids[k]!; touched.add(id); const q = id * o.dim; const w = p.f.ws[k]! * p.scale; for (let j = 0; j < o.dim; j++) G.emb[q + j]! += gh[j]! * w; }
  };
  /** From the gradient at the unit vector u to the gradient at z. */
  const backU = (p: Pass, gu: Float32Array) => {
    let dot = 0; for (let j = 0; j < o.dim; j++) dot += gu[j]! * p.u[j]!;
    const gz = new Float32Array(o.dim); for (let j = 0; j < o.dim; j++) gz[j] = (gu[j]! - dot * p.u[j]!) / p.n;
    backZ(p, gz);
  };
  const shuffle = <T>(xs: T[]) => { for (let i = xs.length - 1; i > 0; i--) { const k = Math.floor(r() * (i + 1)); [xs[i], xs[k]] = [xs[k]!, xs[i]!]; } return xs; };
  const step = () => { for (const k of ['emb', 'w1', 'b1', 'w2', 'head', 'hb'] as const) { opt[k].tick(); opt[k].step(G[k], k === 'emb' ? touched : undefined); } touched.clear(); };

  for (let e = 0; e < o.epochs; e++) {
    const lr = o.lr * 0.5 * (1 + Math.cos((Math.PI * e) / o.epochs)) + o.lr * 0.02;
    opt.emb.rate = lr; opt.w1.rate = lr / 2; opt.b1.rate = lr / 2; opt.w2.rate = lr / 2; opt.head.rate = lr; opt.hb.rate = lr;
    const queue = shuffle([...pairs]); const lab = shuffle([...labelled]); let lp = 0; let loss = 0; let steps = 0;
    for (let s = 0; s < queue.length; s += o.batch) {
      const group = queue.slice(s, s + o.batch);
      const ids = [...new Set(group.map((g) => g.doc))];
      // Every batch also carries some documents no question here asks for: more to tell apart.
      while (ids.length < Math.min(docs.length, o.batch * 2)) { const k = Math.floor(r() * docs.length); if (!ids.includes(k)) ids.push(k); }
      const D = ids.map((i) => forward(docs[i]!, o.drop)); const at = new Map(ids.map((i, k) => [i, k]));
      const gD = D.map(() => new Float32Array(o.dim));
      for (const g of group) {
        const q = forward(roughen(g.query, r, o.noise), o.drop);
        const sims = D.map((d) => { let x = 0; for (let j = 0; j < o.dim; j++) x += d.u[j]! * q.u[j]!; return x / o.temp; });
        const mx = Math.max(...sims); const ex = sims.map((x) => Math.exp(x - mx)); const sum = ex.reduce((p, c) => p + c, 0);
        const t = at.get(g.doc)!; loss -= Math.log(ex[t]! / sum + 1e-12);
        const gu = new Float32Array(o.dim);
        for (let k = 0; k < D.length; k++) {
          const c = (ex[k]! / sum - (k === t ? 1 : 0)) / (o.temp * group.length);
          for (let j = 0; j < o.dim; j++) { gu[j]! += c * D[k]!.u[j]!; gD[k]![j]! += c * q.u[j]!; }
        }
        backU(q, gu);
      }
      D.forEach((d, k) => backU(d, gD[k]!));
      if (o.labels.length && lab.length) {
        const share = Math.max(8, Math.ceil((lab.length / Math.max(1, queue.length)) * o.batch));
        for (let k = 0; k < share; k++) {
          const ex0 = lab[lp++ % lab.length]!;
          const p = forward(roughen(ex0.text, r, o.noise), o.drop);
          const logits = o.labels.map((_, l) => { let x = net.hb[l]!; for (let j = 0; j < o.dim; j++) x += net.head[l * o.dim + j]! * p.z[j]!; return x; });
          const mx = Math.max(...logits); const ex = logits.map((x) => Math.exp(x - mx)); const sum = ex.reduce((a, b) => a + b, 0);
          const gz = new Float32Array(o.dim);
          for (let l = 0; l < o.labels.length; l++) {
            const c = ((ex[l]! / sum - (l === ex0.label ? 1 : 0)) * o.labelWeight) / share;
            G.hb[l]! += c;
            for (let j = 0; j < o.dim; j++) { G.head[l * o.dim + j]! += c * p.z[j]!; gz[j]! += c * net.head[l * o.dim + j]!; }
          }
          backZ(p, gz);
        }
      }
      step(); steps += group.length;
    }
    onEpoch?.(e, loss / Math.max(1, steps), net);
  }
  return net;
}

// ---------------------------------------------------------------- the plain network

export interface MlpTrainOptions { hidden: number[]; epochs: number; batch: number; lr: number; decay: number; seed: number; /** Outputs trained as probabilities (logits); the rest by squared error. */ logits: number }

/** x: rows × nIn, y: rows × nOut, mask: which targets count. */
export function trainMlp(x: Float32Array[], y: Float32Array[], mask: Uint8Array[], o: MlpTrainOptions, onEpoch?: (e: number, loss: number, net: Mlp) => void): Mlp {
  const r = seededRandom(o.seed);
  const sizes = [x[0]!.length, ...o.hidden, y[0]!.length];
  const net: Mlp = { sizes, w: [], b: [] };
  for (let l = 0; l + 1 < sizes.length; l++) { net.w.push(init(sizes[l]! * sizes[l + 1]!, Math.sqrt(2 / sizes[l]!) * (l + 2 === sizes.length ? 0.1 : 1), r)); net.b.push(new Float32Array(sizes[l + 1]!)); }
  const Gw = net.w.map((w) => new Float32Array(w.length)); const Gb = net.b.map((b) => new Float32Array(b.length));
  const Ow = net.w.map((w) => new Adam(w, o.lr, o.decay)); const Ob = net.b.map((b) => new Adam(b, o.lr));
  const order = x.map((_, i) => i);
  for (let e = 0; e < o.epochs; e++) {
    const lr = o.lr * 0.5 * (1 + Math.cos((Math.PI * e) / o.epochs)) + o.lr * 0.02; for (const q of [...Ow, ...Ob]) q.rate = lr;
    for (let i = order.length - 1; i > 0; i--) { const k = Math.floor(r() * (i + 1)); [order[i], order[k]] = [order[k]!, order[i]!]; }
    let loss = 0;
    for (let s = 0; s < order.length; s += o.batch) {
      const grp = order.slice(s, s + o.batch);
      for (const i of grp) {
        const act: Float32Array[] = [x[i]!];
        for (let l = 0; l < net.w.length; l++) {
          const inN = sizes[l]!; const outN = sizes[l + 1]!; const out = new Float32Array(outN); const prev = act[l]!;
          for (let a = 0; a < outN; a++) { let t = net.b[l]![a]!; const q = a * inN; for (let j = 0; j < inN; j++) t += net.w[l]![q + j]! * prev[j]!; out[a] = l < net.w.length - 1 && t < 0 ? 0 : t; }
          act.push(out);
        }
        const out = act[act.length - 1]!; let g = new Float32Array(out.length);
        for (let k = 0; k < out.length; k++) {
          if (!mask[i]![k]) continue;
          const t = y[i]![k]!;
          if (k < o.logits) { const p = 1 / (1 + Math.exp(-out[k]!)); loss -= t * Math.log(p + 1e-9) + (1 - t) * Math.log(1 - p + 1e-9); g[k] = (p - t) / grp.length; }
          else { const d = out[k]! - t; loss += d * d; g[k] = (2 * d) / grp.length; }
        }
        for (let l = net.w.length - 1; l >= 0; l--) {
          const inN = sizes[l]!; const prev = act[l]!; const gp = new Float32Array(inN);
          for (let a = 0; a < g.length; a++) {
            const ga = g[a]!; if (ga === 0 || (l < net.w.length - 1 && act[l + 1]![a]! <= 0)) continue;
            Gb[l]![a]! += ga; const q = a * inN;
            for (let j = 0; j < inN; j++) { Gw[l]![q + j]! += ga * prev[j]!; gp[j]! += net.w[l]![q + j]! * ga; }
          }
          g = gp;
        }
      }
      Ow.forEach((q, l) => { q.tick(); q.step(Gw[l]!); }); Ob.forEach((q, l) => { q.tick(); q.step(Gb[l]!); });
    }
    onEpoch?.(e, loss / order.length, net);
  }
  return net;
}
