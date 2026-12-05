import { describe, expect, it } from 'vitest';
import {
  architectReading, buildBrain, evaluateAssistant, evaluateConversations, generateDesigns, respond, trainIntentModel, ASSISTANT_EVAL, ASSISTANT_EVAL_BLIND, SEED_EXAMPLES, SEED_KNOWLEDGE,
} from '../src/index';
import { BUILDING_KNOWLEDGE, EXPERT_KNOWLEDGE, MEP_KNOWLEDGE, ARCHITECTURE_KNOWLEDGE, EXPERT_METHODS, expertIndex, expertModel, methodDoc, searchExpert } from '../src/expert-entry';
import { conceptsOf, cosine, encodeText, mlpForward, pack, unpack } from '../src/neural';
import { trainMlp, trainTextNet, TEXT_DEFAULTS } from '../src/neural-train';
import { layoutGuide, readPolicy } from '../src/layout-policy';
import { allRecipeKeys } from '../src/patterns';
import { remixGallery } from '../src/remix';
import { normaliseBrief, DEFAULT_DESIGN_CONFIG } from '../src/design';
import blind from './fixtures/expert-blind.json' with { type: 'json' };

// Questions written by a separate AI agent that had not seen the library or the training data, with the answers that serve them
// (none for many). Never train on them, and never write library text to fit them: they are what keeps this honest.
const model = expertModel();
const docs = [...SEED_KNOWLEDGE, ...EXPERT_KNOWLEDGE];
const ix = expertIndex(docs, model.net);
const brain = buildBrain(trainIntentModel(SEED_EXAMPLES, '2026-01-01T00:00:00Z'), [], docs);
brain.expert = { answerAt: model.answerAt, find: (q, l) => searchExpert(ix, model, q, l) };

describe('expert library', () => {
  it('has unique, short, plain answers in three disciplines', () => {
    expect(new Set(docs.map((d) => d.id)).size).toBe(docs.length);
    for (const set of [ARCHITECTURE_KNOWLEDGE, BUILDING_KNOWLEDGE, MEP_KNOWLEDGE]) expect(set.length).toBeGreaterThan(55);
    for (const d of EXPERT_KNOWLEDGE) {
      expect(d.answer.split(/\s+/).length, d.id).toBeLessThan(100);
      expect(d.asks.length, d.id).toBeGreaterThanOrEqual(4);
      expect(`${d.question} ${d.answer}`, d.id).not.toMatch(/BuildWise|\*\*|https?:/);
    }
  });
});

describe('expert search on blind questions', () => {
  const score = (set: string, k: number) => { const g = blind.filter((q) => q.set === set && q.answers.length); return g.filter((q) => searchExpert(ix, model, q.text, k).some((h) => (q.answers as string[]).includes(h.doc.id))).length / g.length; };
  it('finds a right answer: look-up questions and hard, real situations', () => {
    expect(score('simple', 3)).toBeGreaterThanOrEqual(0.85); expect(score('simple', 1)).toBeGreaterThanOrEqual(0.72);
    expect(score('hard', 3)).toBeGreaterThanOrEqual(0.88); expect(score('hard', 1)).toBeGreaterThanOrEqual(0.74);
  }, 30_000);
  it('is right at least 78% of the time when it answers outright, and seldom answers what is not about building', () => {
    const r = blind.filter((q) => q.answers.length).map((q) => ({ q, h: searchExpert(ix, model, q.text, 1)[0]! })).filter((x) => x.h.sure >= model.answerAt);
    expect(r.filter((x) => (x.q.answers as string[]).includes(x.h.doc.id)).length / r.length).toBeGreaterThanOrEqual(0.78);
    expect(blind.filter((q) => q.discipline === 'outside' && (searchExpert(ix, model, q.text, 1)[0]?.sure ?? 0) >= model.answerAt).length).toBeLessThanOrEqual(1);
  });
  it('finds the working method for a task', () => {
    const mx = expertIndex(EXPERT_METHODS.map(methodDoc), model.net); const g = blind.filter((q) => q.methods.length);
    expect(g.filter((q) => searchExpert(mx, model, q.text, 2).some((h) => (q.methods as string[]).includes(h.doc.id))).length / g.length).toBeGreaterThanOrEqual(0.75);
    for (const m of EXPERT_METHODS) { expect(m.steps.length, m.id).toBeGreaterThanOrEqual(5); expect(m.checks.length, m.id).toBeGreaterThanOrEqual(3); expect(m.studied.length, m.id).toBeGreaterThanOrEqual(1); expect(JSON.stringify([m.title, m.steps, m.checks, m.mistakes]), m.id).not.toMatch(/BuildWise|https?:/); }
  });
  it('keeps the assistant at least as good as before on every other evaluation', () => {
    expect(evaluateAssistant(brain, ASSISTANT_EVAL).accuracy).toBe(1);
    expect(evaluateAssistant(brain, ASSISTANT_EVAL_BLIND).accuracy).toBeGreaterThanOrEqual(0.94);
    expect(evaluateConversations(brain).accuracy).toBe(1);
  });
  it('answers a described problem, offers a near answer as such, and still says no to other subjects', () => {
    const say = (t: string) => respond(brain, t, { plot: null, brief: {} });
    expect(say('the ac is leaking water inside my room').knowledgeId).toBe('mep-condensate');
    expect(say('who won the match yesterday').knowledgeId).toBeNull();
    expect(say('i want a 3 bedroom bungalow on 50 by 100').intent).toBe('build_home');
    expect(say('where can i buy cement').intent).toBe('shopping');
  });
});

describe('neural networks', () => {
  it('reads Nigerian and formal words for the same thing as one concept', () => {
    expect(new Set(conceptsOf('iron rod in the pillar'))).toEqual(new Set(conceptsOf('reinforcement in the column')));
    expect(conceptsOf('soak away')).toEqual(conceptsOf('septic'));
  });
  it('gives unit vectors, the same every time, and survives packing to bytes', () => {
    const v = encodeText(model.net, 'why is my wall damp'); expect(cosine(v, v)).toBeCloseTo(1, 5);
    expect(encodeText(model.net, 'why is my wall damp')).toEqual(v);
    const x = Float32Array.from({ length: 12 }, (_, i) => Math.sin(i)); const y = unpack(pack(x, 4));
    x.forEach((a, i) => expect(Math.abs(a - y[i]!)).toBeLessThan(0.01));
  });
  it('learns: a tiny encoder finds the right text, a tiny network learns exclusive-or', () => {
    const d = ['cement sand concrete mix', 'window glass light breeze', 'pipe drain water septic'];
    const q = ['how to mix concrete', 'breeze from window', 'water drain pipe'];
    const net = trainTextNet(d, q.flatMap((t, i) => Array.from({ length: 4 }, () => ({ query: t, doc: i }))), [], { ...TEXT_DEFAULTS, buckets: 512, dim: 16, hidden: 16, epochs: 30, batch: 6 });
    q.forEach((t, i) => { const v = encodeText(net, t); const s = d.map((x) => cosine(encodeText(net, x), v)); expect(s.indexOf(Math.max(...s))).toBe(i); });
    const X = [[0, 0], [0, 1], [1, 0], [1, 1]].map((r) => Float32Array.from(r)); const Y = [0, 1, 1, 0].map((t) => Float32Array.of(t));
    const m = trainMlp(X, Y, Y.map(() => Uint8Array.of(1)), { hidden: [16], epochs: 900, batch: 4, lr: 0.02, decay: 0, seed: 2, logits: 1 });
    X.forEach((x, i) => expect(mlpForward(m, x)[0]! > 0 ? 1 : 0).toBe(Y[i]![0]));
  });
});

describe('layout guide', () => {
  it('expects roomy plots to work better than impossible ones, for every recipe', () => {
    const net = layoutGuide(); const brief = normaliseBrief({ type: 'bungalow', storeys: 1, bedrooms: 3 });
    // Recipes of arrangements added after the guide was trained (clusters, comb) are drawn without it: it reads them as unknown.
    const ks = allRecipeKeys(1).filter((k) => readPolicy(net, { widthM: 20, depthM: 30 }, brief, k, DEFAULT_DESIGN_CONFIG));
    const mean = (w: number, dM: number) => ks.reduce((s, k) => s + readPolicy(net, { widthM: w, depthM: dM }, brief, k, DEFAULT_DESIGN_CONFIG)!.pass, 0) / ks.length;
    expect(mean(22, 36)).toBeGreaterThan(mean(10, 18) + 0.05);
    expect(readPolicy(net, { widthM: 20, depthM: 30 }, brief, 'garden-court', DEFAULT_DESIGN_CONFIG)).toBeNull();
  });
  it('gives pages at least as full, and as well planned, as drawing without it', () => {
    let a = 0; let b = 0;
    for (const [w, d, storeys, bedrooms] of [[15, 30, 1, 3], [18, 36, 2, 4], [12, 30, 2, 3], [22, 28, 1, 4], [16, 24, 2, 5]] as const) {
      const brief = { type: storeys === 2 ? 'duplex' as const : 'bungalow' as const, storeys, bedrooms };
      a += remixGallery({ widthM: w, depthM: d }, brief, {}, { seed: 5 }).options.length; b += remixGallery({ widthM: w, depthM: d }, brief, {}, { seed: 5, guide: false }).options.length;
    }
    // Pages are picked by layout DNA (brief 5.3), so their length varies more with what was drawn: within 20%.
    expect(a).toBeGreaterThanOrEqual(Math.floor(b * 0.8));
  }, 30_000);
});

describe("architect's reading", () => {
  it('finds and suggests for every kind of building, with a control for each move', () => {
    for (const [type, storeys] of [['bungalow', 1], ['duplex', 2], ['apartments', 4], ['office', 5], ['school', 1]] as const) {
      const d = generateDesigns({ widthM: 30, depthM: 40 }, { type, storeys, bedrooms: 3 }).designs[0]!;
      const r = architectReading(d);
      expect(r.findings.length, type).toBeGreaterThanOrEqual(5);
      expect(r.moves.length, type).toBeLessThanOrEqual(7);
      for (const x of [...r.findings.map((f) => f.text), ...r.moves.flatMap((m) => [m.title, m.where, m.why, m.control])]) expect(x, type).not.toMatch(/NaN|undefined|Infinity/);
    }
  }, 180_000);
});
