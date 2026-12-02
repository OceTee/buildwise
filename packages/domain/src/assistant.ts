/**
 * The BuildWise assistant: a small, self-contained model that does exactly the build flow's jobs and nothing else.
 *
 *  - Intent: a multinomial naive Bayes classifier over word and word-pair features, trained on labelled examples
 *    (the seed set below plus examples confirmed by what people actually did on the platform).
 *  - Slots: the plot and the brief are read by explicit rules, plus a learned phrase list (for example "storey
 *    building" meaning two storeys) that only grows when several different people confirm the same meaning.
 *  - Knowledge: BM25 search over building questions and answers (seed answers, staff answers, and facts built from
 *    the platform's own data such as live prices).
 *  - Replies: fixed templates. Nothing is generated freely, and anything outside building gets a polite no.
 *  - When a model such as Gemini is connected (see the API's brain provider) it answers live instead, and its labels
 *    become training examples for this model, which stays the instant, offline fallback.
 *
 * Everything is deterministic and runs in a few milliseconds on the API server; no external AI service is used.
 */
import { BUILDING_TYPES, isHouse } from './building';
import { ROOF_FINISHES, ROOF_OPTIONS, normaliseBrief, parsePlotSize, readBriefText, type DesignBrief, type Plot } from './design';
import { TASTES, readPreferences, readRevision, routeFor, type BriefRevision, type PreferenceReading, type Route } from './preferences';
import { HOME_ROOMS, askedRooms } from './home-rooms';

// ---------------------------------------------------------------- text features

export type AssistantIntent = 'build_home' | 'other_project' | 'shopping' | 'question' | 'greeting' | 'thanks' | 'out_of_scope';
export const ASSISTANT_INTENTS: AssistantIntent[] = ['build_home', 'other_project', 'shopping', 'question', 'greeting', 'thanks', 'out_of_scope'];

/** Everyday words that say nothing about building: never enough on their own to count as in scope or to match an answer. */
const GENERIC = new Set(('what whats how why when where which who whom tell know get got make made give show find best good bad new old big small much many '
  + 'time today now day price prices cost costs cheap expensive buy sell help please thing things way ok okay yes no one two three '
  + 'four five six first last next more less most least lot lots kind type sort use used using work works go going come say said see look often always never usually much need needs').split(' '));

const STOP = new Set(('a an the and or but if of to in on at for with from by as is are was were be been am i me my we our you your it its this that these those '
  + 'there here so do does did can could would should will shall just very really please want wants need needs like would also some any about into than then').split(' '));

/** Lower-cased words; numbers become <num>; a few spelling variants are folded together. */
export function words(text: string): string[] {
  // Accents are folded first, so "Kọ́léNest" and other Yoruba words are one word, not pieces.
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[‘’']/g, '')
    .replace(/(\d)\s*(ft|feet|foot|m|metres?|meters?)\b/g, '$1 $2')
    .split(/[^a-z0-9<>]+/)
    .filter(Boolean)
    .map((w) => (/^\d+(\.\d+)?$/.test(w) ? '<num>' : w.replace(/^(storey|story|stories)$/, 'storey').replace(/^bedrooms?$/, 'bedroom').replace(/^bathrooms?$/, 'bathroom')));
}

/** Content words and adjacent word pairs: the classifier's features. */
export function features(text: string): string[] {
  const w = words(text);
  const content = w.filter((x) => !STOP.has(x));
  const pairs: string[] = [];
  for (let i = 0; i + 1 < w.length; i++) if (!(STOP.has(w[i]!) && STOP.has(w[i + 1]!))) pairs.push(`${w[i]}_${w[i + 1]}`);
  return [...content, ...pairs];
}

// ---------------------------------------------------------------- naive Bayes intent model

export interface TrainingExample { text: string; intent: AssistantIntent; weight?: number }

export interface IntentModel {
  version: number;
  trainedAt: string;
  labels: AssistantIntent[];
  docs: Record<string, number>;
  counts: Record<string, Record<string, number>>;
  totals: Record<string, number>;
  vocab: string[];
  examples: number;
  metrics?: { accuracy: number; tested: number };
}

export function trainIntentModel(examples: TrainingExample[], trainedAt = new Date().toISOString(), version = 1): IntentModel {
  const docs: Record<string, number> = {}; const counts: Record<string, Record<string, number>> = {}; const totals: Record<string, number> = {};
  const vocab = new Set<string>();
  for (const l of ASSISTANT_INTENTS) { docs[l] = 0; counts[l] = {}; totals[l] = 0; }
  for (const ex of examples) {
    const w = ex.weight ?? 1;
    docs[ex.intent] = (docs[ex.intent] ?? 0) + w;
    for (const f of features(ex.text)) {
      counts[ex.intent]![f] = (counts[ex.intent]![f] ?? 0) + w;
      totals[ex.intent] = (totals[ex.intent] ?? 0) + w;
      vocab.add(f);
    }
  }
  return { version, trainedAt, labels: ASSISTANT_INTENTS, docs, counts, totals, vocab: [...vocab].sort(), examples: examples.length };
}

export function classifyIntent(model: IntentModel, text: string): { intent: AssistantIntent; confidence: number; scores: Record<string, number> } {
  const f = features(text);
  const V = model.vocab.length + 1;
  const logs: Record<string, number> = {};
  for (const l of model.labels) {
    // Uniform priors: how often a kind of message appears in the training data must not decide a short message (a
    // bare "hi" would otherwise lean towards the largest class).
    let lp = -Math.log(model.labels.length);
    const tot = model.totals[l] ?? 0;
    for (const x of f) lp += Math.log(((model.counts[l]?.[x] ?? 0) + 1) / (tot + V));
    logs[l] = lp;
  }
  const max = Math.max(...Object.values(logs));
  const exp = Object.fromEntries(Object.entries(logs).map(([k, v]) => [k, Math.exp(v - max)]));
  const sum = Object.values(exp).reduce((a, b) => a + b, 0);
  const scores = Object.fromEntries(Object.entries(exp).map(([k, v]) => [k, v / sum]));
  const intent = (Object.entries(scores).sort((a, b) => b[1] - a[1])[0]![0]) as AssistantIntent;
  return { intent, confidence: scores[intent]!, scores };
}

export function evaluateIntentModel(model: IntentModel, tests: TrainingExample[]): { accuracy: number; tested: number } {
  if (!tests.length) return { accuracy: 1, tested: 0 };
  const ok = tests.filter((t) => classifyIntent(model, t.text).intent === t.intent).length;
  return { accuracy: ok / tests.length, tested: tests.length };
}

// ---------------------------------------------------------------- learned phrases for the brief

export type BriefField = 'storeys' | 'bedrooms' | 'bathrooms' | 'ensuite' | 'kitchen' | 'study' | 'guestWc' | 'store' | 'parking' | 'style' | 'roof' | 'roofFinish' | 'roofColour' | 'roofPitch' | 'bq';
export interface LexiconEntry { term: string; field: BriefField; value: string | number | boolean; support: number; sessions: number; precision: number }

/** A phrase is trusted only when enough different people confirmed it, and it nearly always meant the same thing. */
export const LEXICON_RULES = { minSessions: 3, minPrecision: 0.75, maxEntries: 500 };

export function applyLexicon(text: string, lexicon: LexiconEntry[]): Partial<DesignBrief> {
  const f = new Set(features(text));
  const out: Record<string, unknown> = {};
  // Most specific (pairs) and best-supported first.
  for (const e of [...lexicon].sort((a, b) => Number(b.term.includes('_')) - Number(a.term.includes('_')) || b.sessions - a.sessions)) {
    if (f.has(e.term) && out[e.field] === undefined) out[e.field] = e.value;
  }
  return out as Partial<DesignBrief>;
}

/**
 * Builds the phrase list from correction signals: the words someone typed, and the brief values they then set by
 * hand. A phrase is linked to a value when it co-occurs across enough distinct sessions with high precision.
 */
export function learnLexicon(signals: { text: string; session: string; changes: Partial<Record<BriefField, unknown>> }[], rules = LEXICON_RULES): LexiconEntry[] {
  const pair = new Map<string, { field: BriefField; value: unknown; sessions: Set<string>; support: number }>();
  const termSessions = new Map<string, Set<string>>();
  for (const s of signals) {
    const terms = new Set(features(s.text).filter((t) => t !== '<num>' && !t.includes('<num>')));
    for (const t of terms) { const set = termSessions.get(t) ?? new Set(); set.add(s.session); termSessions.set(t, set); }
    for (const [field, value] of Object.entries(s.changes)) {
      if (value === undefined || value === null) continue;
      for (const t of terms) {
        const k = `${t}\u0000${field}\u0000${JSON.stringify(value)}`;
        const p = pair.get(k) ?? { field: field as BriefField, value, sessions: new Set<string>(), support: 0 };
        p.sessions.add(s.session); p.support++;
        pair.set(k, p);
      }
    }
  }
  const out: LexiconEntry[] = [];
  for (const [k, p] of pair) {
    const term = k.split('\u0000')[0]!;
    const seen = termSessions.get(term)?.size ?? 0;
    const precision = seen ? p.sessions.size / seen : 0;
    if (p.sessions.size >= rules.minSessions && precision >= rules.minPrecision) {
      out.push({ term, field: p.field, value: p.value as LexiconEntry['value'], support: p.support, sessions: p.sessions.size, precision: Math.round(precision * 100) / 100 });
    }
  }
  // One meaning per term and field: keep the best supported.
  const best = new Map<string, LexiconEntry>();
  for (const e of out) {
    const k = `${e.term}:${e.field}`;
    const cur = best.get(k);
    if (!cur || e.sessions > cur.sessions || (e.sessions === cur.sessions && e.precision > cur.precision)) best.set(k, e);
  }
  return [...best.values()].sort((a, b) => b.sessions - a.sessions).slice(0, rules.maxEntries);
}

// ---------------------------------------------------------------- knowledge search (BM25)

export interface KnowledgeDoc { id: string; question: string; answer: string; tags: string[]; source: 'seed' | 'staff' | 'platform' }

export interface KnowledgeIndex { docs: KnowledgeDoc[]; tf: Map<string, number>[]; len: number[]; df: Map<string, number>; avg: number }

function docTerms(d: KnowledgeDoc): string[] {
  // The question and tags count double: they say what the answer is about.
  const q = words(`${d.question} ${d.tags.join(' ')}`).filter((w) => !STOP.has(w));
  return [...q, ...q, ...words(d.answer).filter((w) => !STOP.has(w))];
}

export function indexKnowledge(docs: KnowledgeDoc[]): KnowledgeIndex {
  const tf = docs.map((d) => { const m = new Map<string, number>(); for (const t of docTerms(d)) m.set(t, (m.get(t) ?? 0) + 1); return m; });
  const len = tf.map((m) => [...m.values()].reduce((a, b) => a + b, 0));
  const df = new Map<string, number>();
  for (const m of tf) for (const t of m.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  return { docs, tf, len, df, avg: len.reduce((a, b) => a + b, 0) / Math.max(1, len.length) };
}

export function searchKnowledge(ix: KnowledgeIndex, query: string, limit = 3): { doc: KnowledgeDoc; score: number }[] {
  const q = [...new Set(words(query).filter((w) => !STOP.has(w) && w !== '<num>'))];
  const qs = new Set(specific(q));
  const N = ix.docs.length; const k1 = 1.4; const b = 0.75;
  const scored = ix.docs.map((doc, i) => {
    let score = 0;
    for (const t of q) {
      const f = ix.tf[i]!.get(t); if (!f) continue;
      const n = ix.df.get(t) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * ix.len[i]!) / ix.avg)));
    }
    return { doc, score };
  });
  // An answer must be about the question: it covers at least half of the question's specific words, and at least
  // one of them appears in its own question or tags (one shared word such as "site" is not enough).
  const topical = (d: KnowledgeDoc) => {
    if (!qs.size) return false;
    const head = new Set(specific(words(`${d.question} ${d.tags.join(' ')}`)));
    const all = new Set([...head, ...words(d.answer)]);
    const covered = [...qs].filter((w) => all.has(w)).length;
    return [...qs].some((w) => head.has(w)) && covered / qs.size >= 0.5;
  };
  return scored.filter((x) => x.score > 0 && topical(x.doc)).sort((a, b) => b.score - a.score).slice(0, limit);
}

// ---------------------------------------------------------------- the assistant

export interface Brain {
  model: IntentModel;
  lexicon: LexiconEntry[];
  index: KnowledgeIndex;
  /** Words seen in the building domain (training examples, knowledge, listing titles): the scope guard. */
  domain: Set<string>;
  /** Expert search (expert.ts), when loaded: likeliest answers first, with how sure it is. `answerAt` is the bar. */
  expert?: { find: (text: string, limit?: number) => { doc: KnowledgeDoc; prob: number; sure: number }[]; answerAt: number; /** Working methods for a task: how an expert goes about it, step by step. */ methods?: (text: string, limit?: number) => { title: string; text: string; prob: number }[] };
}

/** The knowledge that answers a question, or nothing when no answer is likely enough. */
export function answerFor(brain: Brain, text: string): KnowledgeDoc | null {
  const hit = searchKnowledge(brain.index, text, 1)[0];
  if (brain.expert) {
    // Live prices and answers staff wrote came after the search was trained: when the words match one, it wins.
    if (hit && hit.doc.source !== 'seed' && hit.score >= MIN_ANSWER_SCORE) return hit.doc;
    const best = brain.expert.find(text, 1)[0];
    return best && best.sure >= brain.expert.answerAt ? best.doc : null;
  }
  return hit && hit.score >= MIN_ANSWER_SCORE ? hit.doc : null;
}

export interface AssistantState { plot: Plot | null; brief: Partial<DesignBrief> }
export interface AssistantReply {
  intent: AssistantIntent;
  confidence: number;
  plot: Plot | null;
  brief: Partial<DesignBrief>;
  reply: string;
  knowledgeId: string | null;
  /** A question the assistant could not answer: logged so staff can add an answer. */
  unanswered: boolean;
  /** Who it is for, how it should feel and what matters most, read apart from the brief (see preferences.ts). */
  preferences: PreferenceReading;
  /** A change that shrinks the plot, budget or house while protecting something, when the message is one. */
  revision: BriefRevision | null;
  /** Which BuildWise tool the message needs. */
  route: Route;
}

const IN_DOMAIN: AssistantIntent[] = ['build_home', 'shopping', 'other_project', 'question'];

/** Specific words: not stop words, not generic, not numbers. */
const specific = (ws: string[]) => ws.filter((w) => !STOP.has(w) && !GENERIC.has(w) && w !== '<num>');

export function buildBrain(model: IntentModel, lexicon: LexiconEntry[], knowledge: KnowledgeDoc[], extraDomainWords: string[] = []): Brain {
  const domain = new Set<string>();
  // Words the model has mostly seen in building messages, not in off-topic ones.
  for (const v of model.vocab) {
    if (v.includes('_') || GENERIC.has(v) || v === '<num>') continue;
    const inside = IN_DOMAIN.reduce((sum, l) => sum + (model.counts[l]?.[v] ?? 0), 0);
    const outside = model.counts.out_of_scope?.[v] ?? 0;
    if (inside > outside) domain.add(v);
  }
  for (const d of knowledge) for (const w of specific(words(`${d.question} ${d.tags.join(' ')}`))) domain.add(w);
  for (const w of specific(extraDomainWords.flatMap((x) => words(x)))) domain.add(w);
  return { model, lexicon, index: indexKnowledge(knowledge), domain };
}

const QUESTION_START = /^(how|what|whats|why|when|where|which|who|can|could|should|is|are|do|does|will|would|explain|tell me)\b/;
/** A short message that is only a greeting (including Nigerian English and Pidgin ones such as "how far"). */
const GREETING = /^(hi|hello|hey|hiya|yo|howdy|greetings|good (?:morning|afternoon|evening|day)|morning|evening|how far|how you dey|how are you(?: doing)?)\b[\s\w!.,?]{0,20}$/;
const MIN_ANSWER_SCORE = 2.2;
/** An answer this share of the way to the bar is offered as the closest thing known. */
const NEAR = 0.4;
/** Work to be done, not a problem to understand: the marketplace is the answer. */
const JOB = /^(?:please |abeg )?(?:i (?:need|want|wan)(?: to)? |help me )?(?:build|renovate|repair|fix|paint|repaint|install|construct|drill|dig|erect|remodel|replace)\b/;

function describe(b: Partial<DesignBrief>): string {
  const bits: string[] = [];
  const home = !b.type || isHouse(b.type);
  if (b.type && !home) bits.push(BUILDING_TYPES[b.type]?.label.toLowerCase() ?? b.type);
  if (b.storeys && !home) bits.push(`${b.storeys} storey${b.storeys > 1 ? 's' : ''}`);
  if (b.bedrooms && home) bits.push(`${b.bedrooms}-bedroom`);
  if (b.storeys && home) bits.push(b.storeys === 1 ? 'bungalow' : b.storeys === 2 ? 'two-storey' : `${b.storeys}-storey`);
  if (b.kitchen === 'open') bits.push('open-plan kitchen');
  const extra = askedRooms({ study: !!b.study, store: false, features: b.features ?? [], counts: b.counts ?? {} }); for (const k of new Set(extra.map((x) => x.key))) { const n = extra.filter((x) => x.key === k).length; bits.push(`${n > 1 ? n : 'a'} ${HOME_ROOMS[k].name.toLowerCase()}${n > 1 ? (k === 'study' ? '' : 's') : ''}`.replace(/(\d) study$/, '$1 studies')); }
  if (b.parking) bits.push(`${b.parking} parking space${b.parking > 1 ? 's' : ''}`);
  if (b.roof) bits.push(`${ROOF_OPTIONS[b.roof]?.label.toLowerCase() ?? b.roof} roof`);
  if (b.roofFinish) bits.push(ROOF_FINISHES[b.roofFinish]?.label.toLowerCase() ?? b.roofFinish);
  if (b.style) bits.push(`${b.style} style`);
  return bits.join(', ');
}

export function respond(brain: Brain, text: string, state: AssistantState): AssistantReply {
  const clean = text.trim().slice(0, 2000);
  const rules = readBriefText(clean);
  const learned = applyLexicon(clean, brain.lexicon);
  const preferences = readPreferences(clean);
  // A taste is drawn in one of the engine's styles: the look only, never the size.
  const brief = { ...learned, ...rules.brief, ...(preferences.taste ? { style: TASTES[preferences.taste].style } : {}) } as Partial<DesignBrief>;
  const plot = rules.plot ?? parsePlotSize(clean);
  const cls = classifyIntent(brain.model, clean);
  const lower = clean.toLowerCase();
  const content = specific(words(clean));
  const inDomain = content.filter((w) => brain.domain.has(w)).length;
  const looksLikeQuestion = clean.endsWith('?') || QUESTION_START.test(lower);
  const hasBrief = Object.keys(brief).length > 0 || !!plot;
  // Who it is for, what matters and an unknown plot are part of a brief when the message is about a building.
  const aboutBuilding = /\b(home|house|bungalow|duplex|flats?|apartments?|building|plot|land|build|design|mansion|villa|residence|property)\b/.test(lower);
  const hasChoices = !!preferences.purpose || preferences.priorities.length > 0 || preferences.plotUnknown || preferences.chooseForMe;
  const revision = looksLikeQuestion ? null : readRevision(clean);

  let intent: AssistantIntent = cls.intent;
  let confidence = cls.confidence;
  // A bare greeting is small talk even when it starts like a question ("how far", "how are you").
  if (!hasBrief && words(clean).length <= 5 && GREETING.test(lower)) { intent = 'greeting'; confidence = Math.max(confidence, 0.9); }
  // Explicit evidence beats the classifier: a plot size or room counts mean a home brief, unless it is a question.
  // A building type BuildWise designs (a shop, a school, a hotel) counts as that evidence even when the classifier
  // leans towards other projects.
  if (hasBrief && !looksLikeQuestion && intent !== 'shopping' && (intent !== 'other_project' || !!brief.type)) { intent = 'build_home'; confidence = Math.max(confidence, 0.9); }
  // Small talk is short: a long message the classifier calls a greeting or thanks is its next best reading instead.
  if ((intent === 'greeting' || intent === 'thanks') && words(clean).length > 6 && !GREETING.test(lower)) {
    intent = (Object.entries(cls.scores).filter(([k]) => k !== 'greeting' && k !== 'thanks').sort((p, q) => q[1] - p[1])[0]![0]) as AssistantIntent;
  }
  // A home described by its feel ("a striking house with clean lines") is a home brief, not another kind of project.
  const aboutHome = /\b(home|house|mansion|villa|bungalow|duplex|residence)\b/.test(lower);
  if (!!preferences.taste && aboutHome && !looksLikeQuestion && (intent === 'other_project' || intent === 'out_of_scope' || intent === 'question')) { intent = 'build_home'; confidence = Math.max(confidence, 0.85); }
  if (hasChoices && aboutBuilding && !looksLikeQuestion && intent !== 'shopping') { intent = 'build_home'; confidence = Math.max(confidence, 0.85); }
  // Shrinking the plot, the budget or the house is a change to the build, whatever the classifier leans towards.
  if (revision && intent !== 'shopping') { intent = 'build_home'; confidence = Math.max(confidence, 0.85); }
  if (looksLikeQuestion && !hasBrief && intent === 'build_home' && inDomain > 0) intent = 'question';
  // A question with no word about buying, selling, hiring or finding someone is a question, not shopping.
  if (intent === 'shopping' && looksLikeQuestion && !/\b(buy|sells?|sellers?|price[sd]?|order|hire|rent|find|get|suppl\w+|need|where|who|cheap\w*|market)\b/.test(lower)) intent = 'question';
  // Small talk is short: a longer message that asks something is a question (or out of scope), never a greeting.
  if ((intent === 'greeting' || intent === 'thanks') && looksLikeQuestion && words(clean).length > 5 && !GREETING.test(lower)) intent = inDomain > 0 ? 'question' : 'out_of_scope';
  // The scope guard: not a single building word (generic words do not count) and not small talk.
  if (inDomain === 0 && !hasBrief && !revision && !(hasChoices && aboutBuilding) && !['greeting', 'thanks'].includes(intent)) intent = content.length || looksLikeQuestion ? 'out_of_scope' : intent;
  if (intent === 'out_of_scope' && inDomain > 0 && looksLikeQuestion) intent = 'question';
  // The expert search knows its subject better than the message-type model: a question it can answer, or a described
  // problem ("the bottom of my wall is always wet"), is a question, unless the person is shopping or briefing a building.
  const expert = brain.expert && !revision ? brain.expert.find(clean, 1)[0] ?? null : null;
  if (expert && expert.sure >= brain.expert!.answerAt && !['greeting', 'thanks'].includes(intent)
    && !(intent === 'shopping' && /\b(buy|buying|sells?|sellers?|price[sd]?|order|hire|rent|find|get|suppl\w+|need|where|who|cheap\w*|market)\b/.test(lower))
    && (looksLikeQuestion || intent !== 'build_home') && !(plot && intent === 'build_home')) intent = 'question';

  const base = { intent, confidence: Math.round(confidence * 1000) / 1000, plot: intent === 'build_home' ? plot : null, brief: intent === 'build_home' ? normaliseKnown(brief) : {}, knowledgeId: null as string | null, unanswered: false, preferences, revision, route: routeFor(clean, intent, revision) };
  const nowPlot = base.plot ?? state.plot;
  const nowBeds = (base.brief.bedrooms ?? state.brief.bedrooms) as number | undefined;
  const nowType = (base.brief.type ?? state.brief.type) as DesignBrief['type'] | undefined;

  switch (intent) {
    case 'greeting':
      return { ...base, reply: 'Hello! Tell me what you want to build and how big your land is (a home, flats, shops, an office, a hotel, a school and more), or ask me anything about building materials and costs.' };
    case 'thanks':
      return { ...base, reply: 'You are welcome. Anything else about your build?' };
    case 'out_of_scope':
      return { ...base, reply: 'I can only help with building: your land, designs, materials, quantities and prices. What would you like to build?' };
    case 'other_project':
      // A problem or a job BuildWise does not design: what is known about it, then who can do it.
      if (expert && expert.sure >= brain.expert!.answerAt * NEAR && !JOB.test(lower)) return { ...base, knowledgeId: expert.doc.id, reply: `${expert.sure >= brain.expert!.answerAt ? '' : 'The closest thing I know: '}${expert.doc.answer} The marketplace lists tradespeople near you for the work.` };
      return { ...base, reply: 'I design new buildings: homes, flats, shops, offices, hotels, schools, clinics, halls and more. For repairs, renovations, fences, boreholes and finishing work, the marketplace lists materials, tradespeople and professionals near you.' };
    case 'shopping': {
      const hit = searchKnowledge(brain.index, clean, 1)[0];
      const price = hit && hit.score >= MIN_ANSWER_SCORE && hit.doc.source === 'platform' ? ` ${hit.doc.answer}` : '';
      return { ...base, knowledgeId: price ? hit!.doc.id : null, reply: `Taking you to the marketplace, where you can compare prices from sellers near you.${price}` };
    }
    case 'question': {
      const doc = answerFor(brain, clean);
      if (doc) {
        // A long question often has two parts: the next answer is given too when it is nearly as likely.
        const second = brain.expert && words(clean).length >= 12 ? brain.expert.find(clean, 2)[1] : undefined;
        const also = second && expert && expert.doc.id === doc.id && second.prob >= expert.prob * 0.5 && second.prob >= 0.08 ? `\n\nAlso: ${second.doc.answer}` : '';
        return { ...base, knowledgeId: doc.id, reply: `${doc.answer}${also}` };
      }
      // Not sure enough to call it the answer, close enough to help: said as such, and still noted for the team.
      if (expert && expert.sure >= brain.expert!.answerAt * NEAR) return { ...base, knowledgeId: expert.doc.id, unanswered: true, reply: `The closest thing I know: ${expert.doc.answer}` };
      return { ...base, unanswered: true, reply: 'I do not know that one yet. I have noted your question so our team can add an answer. Meanwhile, I can design your home and count the materials.' };
    }
    case 'build_home':
    default: {
      const understood = describe(base.brief);
      const start = understood ? `Got it: ${understood}. ` : '';
      if (!nowPlot) return { ...base, reply: `${start}How big is your land? For example "50 by 100 ft" or "15 x 30 m".` };
      if (!nowBeds && (!nowType || isHouse(nowType))) return { ...base, reply: `${start}How many bedrooms would you like?` };
      return { ...base, reply: `${start}Adjust anything below, then pick a design.` };
    }
  }
}

function normaliseKnown(b: Partial<DesignBrief>): Partial<DesignBrief> {
  const n = normaliseBrief(b);
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(b) as (keyof DesignBrief)[]) if (b[k] !== undefined && b[k] !== null) out[k] = n[k];
  return out as Partial<DesignBrief>;
}

/** Removes phone numbers, emails and long digit runs before a message is stored for learning. */
export function redact(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/\+?\d[\d\s-]{8,}\d/g, '[number]')
    .slice(0, 1000);
}
