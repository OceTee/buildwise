/**
 * Small changes in a person's own words: "I want bathroom 2 a bit bigger", "make the kitchen much wider", "the master is
 * too big", "bedroom 3 should be 14 square metres". Read by rules (no model needed), turned into wall moves, and tried on
 * the design until the nearest lawful size is found, taking space where it is missed least.
 */
import { applyEdits, type DesignEdit, type EditSide } from './design-edit';
import { DEFAULT_DESIGN_CONFIG, type Design, type DesignConfig, type Room, type RoomKind } from './design';
import { planningAnalysis } from './adjacency';
import { stretchAt, trueArea } from './shape';
import { areaOf, r2 } from './num';

export type Amount = 'a touch' | 'a little' | 'some' | 'much' | 'as large as it can be';
export interface RoomRequest {
  /** Rooms the words could mean; one when it is clear. */
  rooms: string[]; words: string;
  grow: 1 | -1; /** Change of area as a share (0.1 = a tenth), or an exact size. */
  share: number | null; toM2: number | null; byM2: number | null; byM: number | null;
  /** Which way: 'wide' is along the street, 'deep' into the plot. */
  along: 'wide' | 'deep' | null; amount: Amount;
}
/** The whole house larger or smaller: every room with it. */
export interface HouseRequest { grow: 1 | -1; share: number | null; toM2: number | null; byM2: number | null; words: string; amount: Amount }
export type RoomReading = { kind: 'none' } | { kind: 'house'; request: HouseRequest } | { kind: 'which'; request: RoomRequest; options: { id: string; name: string }[] } | { kind: 'change'; requests: RoomRequest[] };

const WORD_NUM: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', first: '1', second: '2', third: '3', fourth: '4', fifth: '5' };
const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\b(one|two|three|four|five|six|first|second|third|fourth|fifth)\b(?!\s*(?:metre|meter|m\b|square|sqm))/g, (w) => WORD_NUM[w]!).replace(/\b([1-6])(?:st|nd|rd|th)\b/g, '$1').replace(/\s+/g, ' ').trim();

const BIGGER = /\b(bigger|larger|roomier|wider|longer|deeper|more spac(?:e|ious)|spacious|increase|enlarge|expand|extend|grow|widen|lengthen|too (?:small|tiny|tight|cramped|narrow|short)|not (?:big|large|wide|long|spacious) enough|small pass|big(?:ger)? pass|more room)\b/;
const SMALLER = /\b(smaller|tinier|narrower|shorter|reduce|decrease|shrink|cut down|less (?:space|room)|too (?:big|large|wide|long|huge)|not (?:that|so) (?:big|large))\b/;
const DEGREE: [RegExp, number, Amount][] = [
  [/\b(tiny bit|touch|smidge|slightest|hair|very slightly|just a touch)\b/, 0.05, 'a touch'],
  [/\b(much much|way way|huge(?:ly)?|massive(?:ly)?|a whole lot)\b/, 0.6, 'much'],
  [/\b(much|a lot|lots|far|way|significantly|considerably|well well|very)\b(?=.*\b(?:bigger|larger|smaller|wider|longer|deeper|roomier|narrower|shorter|spac|big|small))/, 0.4, 'much'],
  [/\b(a (?:little )?bit|a little|little|slightly|small(?:ish)?|somewhat|bit|small small|marginally|kind of)\b(?!er)/, 0.1, 'a little'],
];
/** "14 square metres", "20%", "double", "as big as possible", "should be": shared by room and house requests. */
const AREA_WORDS = /(\d+(?:\.\d+)?)\s*(?:m2|m²|sqm|sq\.? ?m|square met(?:re|er)s?)/;
const PERCENT = /(\d+(?:\.\d+)?)\s*(?:%|per ?cent)/;
const DOUBLE = /\b(double|twice)\b/;
const AS_LARGE = /\b(as (?:big|large) as (?:possible|you can|it can)|biggest possible|maximum)\b/;
const SETS_SIZE = /\b(be|to|make|should|want)\b/;
const EVERY_ROOM = /\b(?:everything|every room|all (?:of )?(?:the |my |our )?rooms|each room)\b/;
/** A question about size is a question, not a request. */
const isQuestion = (t: string) => /^(?:why|how (?:big|large|much|wide)|is|are|what|which|does|do|when)\b/.test(t) && !/\b(can|could|make|want|please)\b/.test(t);
/** How much, from words like "a little" or "much" ("too small" says which way, not how much). */
const degreeOf = (t: string) => DEGREE.find(([re]) => re.test(t.replace(/too (?:small|big|large|tiny)/g, '')));

/** Other names people use. */
const ALSO: [RegExp, RoomKind[]][] = [
  [/\b(master(?: bed ?room| bedroom| suite)?|main bedroom|our bedroom|my bedroom)\b/, ['master']], [/\b(sitting room|parlou?r|living(?: room)?|front room)\b/, ['living', 'living-kitchen']], [/\b(family room|lounge|upstairs sitting)\b/, ['lounge']], [/\b(dining(?: room| area)?|eating area)\b/, ['dining', 'living-kitchen']], [/\bkitchen\b/, ['kitchen', 'living-kitchen']],
  [/\b(guest (?:wc|toilet)|visitors?'?s? (?:toilet|wc)|cloakroom|wc|powder room)\b/, ['wc']], [/\b(ensuite|en-suite|en suite)\b/, ['ensuite']], [/\b(bath ?rooms?|baths?|toilets?|restrooms?)\b/, ['bathroom', 'ensuite', 'wc']], [/\b(bed ?rooms?|children'?s? rooms?|kids'? rooms?)\b/, ['bedroom', 'master']],
  [/\b(store(?: ?room)?|pantry|storage)\b/, ['store']], [/\b(wardrobe|walk-?in|closet)\b/, ['store']], [/\b(study|office|work ?room)\b/, ['study', 'office']], [/\b(laundry|utility)\b/, ['laundry']], [/\bgym\b/, ['gym']], [/\b(cinema|media room)\b/, ['cinema']], [/\b(games? room|gaming)\b/, ['gaming']], [/\bprayer(?: room)?\b/, ['prayer']], [/\b(hall(?:way)?|lobby|landing|passage|corridor|foyer)\b/, ['corridor']],
];

/** The rooms some words could mean. */
export function roomsMeant(text: string, d: Design): Room[] {
  const t = norm(text); const rooms = d.rooms.filter((r) => r.kind !== 'stair' && r.kind !== 'lift');
  // "Bedroom 2's bathroom", "the toilet in bedroom 3", "the master's bathroom".
  const of = /\b(?:bath ?room|bath|toilet|ensuite|en-?suite)\b.*\b(?:in|of|for|inside|to)\b (?:the )?(master|bed ?room ?\d)|(master|bed ?room ?\d)(?: bed ?room)?(?:'s| its)? (?:own )?(?:bath ?room|bath|toilet|ensuite|en-?suite)/.exec(t);
  if (of) { const who = (of[1] ?? of[2])!.replace(/bed ?room ?/, 'bedroom '); const bed = rooms.find((r) => (who === 'master' ? r.kind === 'master' : norm(r.name) === who)); if (bed) { const own = rooms.filter((r) => r.kind === 'ensuite' && r.storey === bed.storey && (r.name.startsWith(bed.name) || (bed.kind === 'master' && r.name === 'Ensuite') || touches(r, bed))); const named = own.filter((r) => r.name.startsWith(bed.name)); if (named.length) return named; if (own.length) return own.slice(0, 1); } }
  // Their exact names, longest first.
  const exact = rooms.filter((r) => new RegExp(`\\b${norm(r.name).replace(/[^a-z0-9 ]/g, '.')}\\b`).test(t.replace(/\bbed room\b/g, 'bedroom').replace(/\bbath room\b/g, 'bathroom'))).sort((a, b) => b.name.length - a.name.length);
  const full = exact.filter((r) => r.name.length === exact[0]!.name.length);
  for (const [re, kinds] of ALSO) {
    const m = re.exec(t); if (!m) continue;
    const num = /^\s*(?:number |no\.? ?)?(\d)\b/.exec(t.slice(m.index + m[0].length))?.[1] ?? /(\d)\s*$/.exec(t.slice(0, m.index))?.[1];
    let found = rooms.filter((r) => kinds.includes(r.kind));
    if (/wardrobe|walk/.test(m[0])) found = found.filter((r) => /wardrobe/i.test(r.name));
    else if (kinds[0] === 'store') found = found.filter((r) => !/wardrobe/i.test(r.name));
    if (kinds[0] === 'bathroom' && kinds.length === 3 && !/toilet|restroom/.test(m[0]) && found.some((r) => r.kind === 'bathroom')) found = found.filter((r) => r.kind !== 'wc');
    if (num) {
      const named = found.filter((r) => new RegExp(`\\b${num}\\b`).test(r.name) && r.kind === kinds[0]); if (named.length) return named.slice(0, 1);
      // "Bathroom 2" in a house whose bathrooms have no such number: the second in order, or the one belonging to bedroom 2.
      const own = found.filter((r) => r.kind === 'ensuite' && new RegExp(`\\b${num}\\b`).test(r.name)); if (own.length) return own;
      const order = found.filter((r) => r.kind === kinds[0] || (kinds[0] === 'bathroom' && r.kind === 'ensuite'));
      if (kinds[0] === 'bathroom' && order[Number(num) - 1]) return [order[Number(num) - 1]!];
      return found;
    }
    if (full.length && found.some((r) => full.includes(r))) return full;
    const same = found.filter((r) => r.kind === kinds[0]); if (kinds[0] === 'bedroom' || kinds[0] === 'bathroom') return kinds[0] === 'bedroom' ? same : found;
    return same.length ? same : found;
  }
  return full;
}
function touches(a: Room, b: Room) { return a.x < b.x + b.w + 0.02 && b.x < a.x + a.w + 0.02 && a.y < b.y + b.d + 0.02 && b.y < a.y + a.d + 0.02; }

const WHOLE = /\b(?:the |my |our |this )?(?:whole |entire )?(?:house|home|bungalow|duplex|building|place|plan|layout|design)\b|\b(?:everything|every room|all (?:of )?(?:the |my |our )?rooms|each room|whole thing)\b/;
/** "Make the house bigger", "all the rooms a little smaller", "the house should be 300 square metres". */
export function readHouseRequest(text: string): HouseRequest | null {
  const t = norm(text); if (!WHOLE.test(t)) return null;
  if (isQuestion(t)) return null;
  // Adding something, or changing the land, the roof or the budget, is not the size of the house.
  if (/\b(add|another|extra|plot|land|garden|compound|fence|roof|budget|cost|price|window|door)\b/.test(t)) return null;
  const size = AREA_WORDS.exec(t); const pct = PERCENT.exec(t);
  const up = BIGGER.test(t) || /\b(big|large|spacious)\b/.test(t) && /\b(make|want|more|should)\b/.test(t) && !/\btoo (?:big|large)/.test(t), down = SMALLER.test(t);
  const dbl = DOUBLE.test(t);
  const max = AS_LARGE.test(t);
  if (!up && !down && !dbl && !max && !(size && SETS_SIZE.test(t))) return null;
  const deg = degreeOf(t);
  const grow: 1 | -1 = dbl || max ? 1 : /too (?:small|tiny|tight|cramped)|not (?:big|large|spacious) enough/.test(t) ? 1 : down && !BIGGER.test(t) ? -1 : 1;
  const by = size && /\bby (?:about |another )?$/.test(t.slice(0, size.index).slice(-12));
  return { grow, share: max ? 1 : dbl ? 1 : pct ? Number(pct[1]) / 100 : size ? null : deg ? deg[1] : 0.2, toM2: size && !by ? Number(size[1]) : null, byM2: size && by ? Number(size[1]) : null, words: t, amount: max ? 'as large as it can be' : deg ? deg[2] : 'some' };
}

/** Reads a message for size changes: the whole house, or particular rooms. */
export function readRoomRequests(text: string, d: Design, lastRoom?: string): RoomReading {
  const t = norm(text); if (EVERY_ROOM.test(t)) { const whole = readHouseRequest(text); if (whole) return { kind: 'house', request: whole }; }
  const bits = t.split(/\s*(?:;|\.(?!\d)|, and |\band also\b|\band then\b|, (?=(?:make|and|the|i )))\s*/).filter((x) => x.length > 2);
  const all: RoomRequest[] = []; let last: Room[] = d.rooms.filter((r) => r.id === lastRoom);
  for (const bit of bits.flatMap((b) => (/\band\b/.test(b) && (b.match(new RegExp(`${BIGGER.source}|${SMALLER.source}`, 'g')) ?? []).length > 1 ? b.split(/\band\b/) : [b]))) {
    const sizeWords = AREA_WORDS.exec(bit);
    const pct = PERCENT.exec(bit);
    const metres = /(?:by|of)?\s*(\d+(?:\.\d+)?|half a?|a)\s*(?:m\b|met(?:re|er)s?)(?!\s*(?:2|²|sq))/.exec(bit);
    const ft = /(\d+(?:\.\d+)?)\s*(?:ft|feet|foot)\b/.exec(bit);
    const up = BIGGER.test(bit), down = SMALLER.test(bit);
    const dbl = DOUBLE.test(bit), half = /\bhalf (?:the |its |as |of )/.test(bit);
    const max = AS_LARGE.test(bit);
    if (!up && !down && !dbl && !half && !max && !(sizeWords && SETS_SIZE.test(bit))) continue;
    if (isQuestion(bit)) continue;
    let rooms = roomsMeant(bit, d); if (!rooms.length && /\b(it|that|this|same)\b/.test(bit)) rooms = last; if (!rooms.length) continue; last = rooms;
    // "Too small" wants bigger; "too big" wants smaller; "not big enough" wants bigger.
    const grow: 1 | -1 = dbl || max ? 1 : half ? -1 : /\bnot (?:big|large|wide|long|spacious) enough\b|too (?:small|tiny|tight|cramped|narrow|short)/.test(bit) ? 1 : down && !up ? -1 : down && up ? (bit.search(SMALLER) < bit.search(BIGGER) && !/more/.test(bit) ? -1 : 1) : 1;
    const deg = degreeOf(bit);
    const along = /\b(wider|narrower|widen|width|too narrow|too wide|wide)\b/.test(bit) ? 'wide' as const : /\b(longer|deeper|lengthen|depth|length|too short|too long)\b/.test(bit) ? 'deep' as const : null;
    const byM = metres && !sizeWords ? (metres[1]!.startsWith('half') ? 0.5 : metres[1] === 'a' ? 1 : Number(metres[1])) : ft ? Number(ft[1]) * 0.3048 : null;
    const toM2 = sizeWords && !/\bby\b/.test(bit.slice(0, sizeWords.index).slice(-6)) ? Number(sizeWords[1]) : null;
    const byM2 = sizeWords && toM2 === null ? Number(sizeWords[1]) : null;
    all.push({ rooms: rooms.map((r) => r.id), words: bit, grow: toM2 !== null && rooms[0] ? (toM2 >= rooms[0].w * rooms[0].d ? 1 : -1) : grow, share: max ? 0.8 : dbl ? 1 : half ? 0.5 : pct ? Number(pct[1]) / 100 : toM2 || byM2 || byM ? null : deg ? deg[1] : 0.2, toM2, byM2, byM, along, amount: max ? 'as large as it can be' : deg ? deg[2] : 'some' });
  }
  if (!all.length) { const whole = readHouseRequest(text); return whole ? { kind: 'house', request: whole } : { kind: 'none' }; }
  const unclear = all.find((r) => r.rooms.length > 1 && !/\b(all|both|every|each|the bedrooms|the bathrooms|bedrooms|bathrooms|rooms)\b/.test(r.words));
  if (unclear) return { kind: 'which', request: unclear, options: unclear.rooms.map((id) => ({ id, name: d.rooms.find((r) => r.id === id)!.name })) };
  return { kind: 'change', requests: all.flatMap((r) => r.rooms.map((id) => ({ ...r, rooms: [id] }))) };
}

/** The design with the edits so far. */
const editedDesign = (base: Design, edits: DesignEdit[], cfg: DesignConfig) => (edits.length ? applyEdits(base, edits, cfg).design : base);
/** The checks a design already fails (a change may not add to them). */
const failedCodes = (d: Design) => new Set(d.checks.filter((c) => c.status === 'fail').map((c) => c.code));

/** The whole house larger (or smaller): every room grows together and the plan stays the same. */
export function tryHouseRequest(base: Design, edits: DesignEdit[], q: HouseRequest, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): RoomChange {
  const now = editedDesign(base, edits, cfg); const A = now.metrics.grossFloorM2;
  const target = q.toM2 ?? (q.byM2 ? A + q.grow * q.byM2 : A * (q.grow === 1 ? 1 + (q.share ?? 0.2) : 1 - Math.min(0.45, q.share ?? 0.2)));
  const by = target / A - 1; const failed = failedCodes(now); const clashes = planningAnalysis(now.rooms).bad.length;
  let reason = ''; let got: { edits: DesignEdit[]; design: Design } | null = null;
  for (const f of [1, 0.9, 0.8, 0.65, 0.5, 0.35, 0.2, 0.1]) {
    const e: DesignEdit = { op: 'grow', by: Math.round(by * f * 1000) / 1000 };
    const out = applyEdits(base, [...edits, e], cfg); const refused = out.results[edits.length]; if (refused) { reason ||= refused; continue; }
    const worse = out.design.checks.filter((c) => c.status === 'fail' && !failed.has(c.code)); if (worse.length) { reason ||= worse[0]!.detail; continue; }
    if (planningAnalysis(out.design.rooms).bad.length > clashes) continue;
    got = { edits: [e], design: out.design }; break;
  }
  const m2 = (v: number) => `${v.toFixed(0)} m²`; const word = q.grow === 1 ? 'larger' : 'smaller';
  if (!got) return { ok: false, room: '', name: 'the house', before: A, after: A, target, edits: [], design: now, others: [], houseBefore: A, houseAfter: A, message: `The house (${m2(A)}) cannot be made ${word} here. ${reason || 'The land and the building rules leave no room for it.'}` };
  const changed = got.design.rooms.flatMap((o) => { const was = now.rooms.find((x) => x.id === o.id); return was && o.kind !== 'stair' && o.kind !== 'lift' && Math.abs(o.w * o.d - was.w * was.d) > 0.05 ? [{ name: o.name, storey: o.storey, kind: o.kind, before: r2(trueArea(now.shape, was)), after: r2(trueArea(got!.design.shape, o)) }] : []; });
  const after = got.design.metrics.grossFloorM2;
  const all = got.design.rooms.filter((r) => r.kind !== 'stair' && r.kind !== 'lift' && r.kind !== 'corridor').every((r) => changed.some((c) => c.name === r.name && c.storey === r.storey));
  const show = ['living', 'living-kitchen', 'kitchen', 'master', 'bedroom'].flatMap((k) => changed.filter((c) => c.kind === k).slice(0, 1)).slice(0, 4).map((c) => `${c.name} ${c.before.toFixed(1)} to ${c.after.toFixed(1)} m²`).join(', ');
  return { ok: true, room: '', name: 'the house', before: A, after, target: Math.round(target), edits: got.edits, design: got.design, others: changed, houseBefore: A, houseAfter: after,
    message: `${all ? `Every room is ${word}` : `The rooms are ${word}`}: the house is now ${m2(after)} (it was ${m2(A)}). ${show}${changed.length > 4 ? `, and ${changed.length - Math.min(4, show.split(', ').length)} more` : ''}.${Math.abs(after - target) > 0.25 * Math.abs(target - A) ? ` That is as near to ${m2(target)} as the land and the rules allow.` : ''}` };
}
export function nudgeHouse(q: HouseRequest, more: boolean): HouseRequest { return { ...q, grow: more ? q.grow : q.grow === 1 ? -1 : 1, share: 0.07, toM2: null, byM2: null, amount: 'a little' }; }

/** The same request again, a little further or a little back. */
export function nudge(q: RoomRequest, more: boolean): RoomRequest {
  return { ...q, grow: more ? q.grow : q.grow === 1 ? -1 : 1, share: 0.07, toM2: null, byM2: null, byM: null, amount: 'a little', words: more ? 'a little more' : 'a little less' };
}
/** A short answer to a change just made: "undo", "a bit more", "too much". */
export function readFollowUp(text: string): 'undo' | 'more' | 'less' | null {
  const t = norm(text).replace(/[.!?]+$/, '');
  if (/^(please )?(undo|put it back|take it back|revert|go back|change it back|no,? (?:put|change|take) it back)( (?:it|that|please|as it was|how it was))*$/.test(t)) return 'undo';
  if (/^(?:yes,? |ok,? |please )*(?:just )?(?:a )?(?:(?:little|bit|touch|tiny bit|little bit) )?more(?: please)?$/.test(t) || /^(?:still )?not enough$/.test(t)) return 'more';
  if (/^(?:ok,? |please )*(?:just )?(?:a )?(?:(?:little|bit|touch|tiny bit|little bit) )?less(?: please)?$/.test(t) || /^(?:that'?s |that is )?(?:a (?:bit|little) )?too much$/.test(t)) return 'less';
  return null;
}

export interface RoomChange {
  ok: boolean; room: string; name: string; before: number; after: number; target: number; edits: DesignEdit[]; design: Design;
  /** Rooms that changed with it (m² before and after), and the floor area of the whole house. */
  others: { name: string; storey: number; before: number; after: number }[]; houseBefore: number; houseAfter: number; message: string;
}
/** How much each kind of room is missed when it gives up space. */
const MISSED: Partial<Record<RoomKind, number>> = { corridor: 0.5, store: 0.7, study: 0.9, lounge: 0.8, living: 0.6, dining: 0.9, kitchen: 1.2, 'living-kitchen': 0.6, master: 0.8, bedroom: 1.1, bathroom: 1.6, ensuite: 1.5, wc: 2 };

/** Tries a request on the design: the wall moves that come nearest to it without breaking a rule. */
export function tryRoomRequest(base: Design, edits: DesignEdit[], q: RoomRequest, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): RoomChange {
  const now = editedDesign(base, edits, cfg); const r = now.rooms.find((x) => x.id === q.rooms[0])!; const A = r.w * r.d;
  const horizontal = q.along === 'wide', vertical = q.along === 'deep';
  const bent = stretchAt(now.shape, r.y + r.d / 2);
  const target = q.toM2 ? q.toM2 / bent : (q.byM2 ? A + (q.grow * q.byM2) / bent : q.byM ? A + q.grow * q.byM * (horizontal ? r.d : vertical ? r.w : Math.max(r.w, r.d)) : A * (q.grow === 1 ? 1 + (q.share ?? 0.2) : q.share === 0.5 && /half/.test(q.words) ? 0.5 : 1 - Math.min(0.5, q.share ?? 0.2)));
  const want = target - A; const sides: EditSide[] = horizontal ? ['left', 'right'] : vertical ? ['front', 'rear'] : ['left', 'right', 'front', 'rear'];
  const len = (s: EditSide) => (s === 'left' || s === 'right' ? r.d : r.w);
  const failed = failedCodes(now);
  const clashes = planningAnalysis(now.rooms).bad.length;
  type Try = { edits: DesignEdit[]; design: Design; score: number; after: number }; let best: Try | null = null; let reason = '';
  const attempt = (es: DesignEdit[]) => {
    const out = applyEdits(base, [...edits, ...es], cfg);
    const refused = out.results.slice(edits.length).find((x) => x !== null);
    if (refused) { reason ||= refused; return; }
    const d = out.design; const me = d.rooms.find((x) => x.id === r.id); if (!me) return; const after = me.w * me.d; if ((after - A) * q.grow < 0.04) return;
    const worse = d.checks.filter((c) => c.status === 'fail' && !failed.has(c.code));
    if (worse.length) { reason ||= worse[0]!.detail; return; } if (planningAnalysis(d.rooms).bad.length > clashes) return;
    let cost = 0;
    for (const o of d.rooms) { if (o.id === r.id) continue; const was = now.rooms.find((x) => x.id === o.id); if (!was) continue; const lost = (was.w * was.d - o.w * o.d) / (was.w * was.d); if (lost > 0) cost += (MISSED[o.kind] ?? 1) * lost * lost * 6 + (lost > 0.2 ? lost : 0); }
    // Change what was asked for and as little else as possible.
    const stir = d.rooms.reduce((s, o) => { const was = now.rooms.find((x) => x.id === o.id); return s + (was && o.id !== r.id ? Math.abs(o.w * o.d - was.w * was.d) : 0); }, 0) / Math.max(1, Math.abs(want));
    const grown = (d.metrics.grossFloorM2 - now.metrics.grossFloorM2) / now.metrics.grossFloorM2;
    const thin = Math.max(me.w, me.d) / Math.min(me.w, me.d);
    const was = Math.max(r.w, r.d) / Math.min(r.w, r.d);
    const score = (Math.abs(after - target) / Math.max(1, Math.abs(want))) * (q.toM2 || q.byM2 || q.byM ? 6 : 2.2) + cost + stir * 0.22 + Math.max(0, grown) * 14 + Math.max(0, thin - Math.max(2, was)) * 0.8;
    if (!best || score < best.score - 1e-9) best = { edits: es, design: d, score, after };
  };
  const step = (v: number) => Math.round(v * 100) / 100;
  for (const f of [1, 0.85, 0.7, 0.5, 0.35, 0.2]) {
    for (const s of sides) { const by = step((want * f) / len(s)); if (Math.abs(by) >= 0.03) attempt([{ op: 'move', room: r.id, side: s, by }]); }
    if (sides.length === 4 || f > 0.4) for (let i = 0; i < sides.length; i++) for (let j = i + 1; j < sides.length; j++) { const a = step((want * f * 0.5) / len(sides[i]!)), b = step((want * f * 0.5) / len(sides[j]!)); if (Math.abs(a) >= 0.03 && Math.abs(b) >= 0.03) attempt([{ op: 'move', room: r.id, side: sides[i]!, by: a }, { op: 'move', room: r.id, side: sides[j]!, by: b }]); }
    if (best && Math.abs((best as Try).after - target) / Math.max(1, Math.abs(want)) < 0.12) break;
  }
  const got = best as Try | null; const K = stretchAt(now.shape, r.y + r.d / 2); const m2 = (v: number) => `${(v * K).toFixed(1)} m²`;
  if (!got) return { ok: false, room: r.id, name: r.name, before: r2(areaOf(r)), after: r2(areaOf(r)), target, edits: [], design: now, others: [], houseBefore: now.metrics.grossFloorM2, houseAfter: now.metrics.grossFloorM2, message: `${r.name} (${m2(A)}) cannot be made ${q.grow === 1 ? 'larger' : 'smaller'} here on its own. ${reason || 'Every wall round it is held by the stair, another wing or the building line.'} You could choose another layout, or tell me what may give up space.` };
  const others = got.design.rooms.flatMap((o) => { const was = now.rooms.find((x) => x.id === o.id); return was && o.id !== r.id && Math.abs(was.w * was.d - o.w * o.d) > 0.05 ? [{ name: o.name, storey: o.storey, before: r2(areaOf(was)), after: r2(areaOf(o)) }] : []; });
  const short = Math.abs(got.after - target) > 0.25 * Math.abs(want);
  const lost = others.filter((o) => o.after < o.before), gained = others.filter((o) => o.after > o.before);
  const list = (xs: typeof others) => xs.slice(0, 3).map((o) => `${o.name}${xs.filter((x) => x.name === o.name).length > 1 || now.rooms.filter((x) => x.name === o.name).length > 1 ? ` (${o.storey === 0 ? 'ground floor' : o.storey === 1 && now.storeys === 2 ? 'upstairs' : `floor ${o.storey}`})` : ''} ${m2(o.before)} to ${m2(o.after)}`).join(', ') + (xs.length > 3 ? ` and ${xs.length - 3} more` : '');
  return { ok: true, room: r.id, name: r.name, before: r2(areaOf(r)), after: Math.round(got.after * 100) / 100, target: Math.round(target * 100) / 100, edits: got.edits, design: got.design, others, houseBefore: now.metrics.grossFloorM2, houseAfter: got.design.metrics.grossFloorM2,
    message: `${r.name} is now ${m2(got.after)} (it was ${m2(A)}).${lost.length ? ` Smaller: ${list(lost)}.` : ''}${gained.length ? ` Also larger: ${list(gained)}.` : ''}${Math.abs(got.design.metrics.grossFloorM2 - now.metrics.grossFloorM2) > 0.2 ? ` The house is ${m2(Math.abs(got.design.metrics.grossFloorM2 - now.metrics.grossFloorM2))} ${got.design.metrics.grossFloorM2 > now.metrics.grossFloorM2 ? 'larger' : 'smaller'} in all.` : ''}${got.design.metrics.grossFloorM2 - now.metrics.grossFloorM2 > Math.max(6, 2 * Math.abs(want)) ? ' The walls here line up across the house, so it grows with them; ask for a little less, or undo, to keep it smaller.' : ''}${short ? ` That is as near to ${m2(target)} as the plan allows.` : ''}` };
}
