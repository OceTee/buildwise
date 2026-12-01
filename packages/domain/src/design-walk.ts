/**
 * The walk-through: before a house is shown, the engine goes through it as the family would. In at the front door, to
 * every room through its real doors; a guest looks for the toilet, someone sleeps, washes, dresses, cooks and eats in
 * each place. What it finds is a `stop` (nobody could live with it: the house is not offered) or a `note` (it works, and
 * could be better: it ranks lower). The checks in `checkDesign` read sizes and rules; this reads use.
 */
import { isHouse } from './building';
import { DEFAULT_DESIGN_CONFIG, ENGINE, WET, type Design, type Opening, type Room, type RoomKind } from './design';
import { furnishFloor, type FurnishingKind } from './furnishing';
import { doorBetween } from './links';

export interface WalkFinding { level: 'stop' | 'note'; room: string; text: string }
export interface WalkReport { ok: boolean; findings: WalkFinding[]; /** What was done in the house, in a few words, for showing. */ did: string[]; score: number }

const { shared, openLivingBoundary } = ENGINE;
const PRIVATE: ReadonlySet<RoomKind> = new Set(['bedroom', 'master', 'bathroom', 'ensuite', 'wc', 'store']);
const NEEDS: Partial<Record<RoomKind, { must: FurnishingKind[]; text: string }>> = {
  wc: { must: ['toilet', 'basin'], text: 'use the toilet and wash hands' }, bathroom: { must: ['toilet', 'basin', 'shower'], text: 'wash' }, ensuite: { must: ['toilet', 'basin', 'shower'], text: 'wash' },
  kitchen: { must: ['counter', 'fridge'], text: 'cook' }, 'living-kitchen': { must: ['sofa', 'counter', 'fridge', 'dining-table'], text: 'cook, eat and sit' }, dining: { must: ['dining-table'], text: 'eat' },
  living: { must: ['sofa'], text: 'sit together' }, bedroom: { must: ['bed'], text: 'sleep' }, master: { must: ['bed'], text: 'sleep' },
};
const SAY: Partial<Record<FurnishingKind, string>> = { toilet: 'a toilet', basin: 'a basin', shower: 'a shower', counter: 'a worktop', fridge: 'a fridge', 'dining-table': 'a table', sofa: 'a sofa', bed: 'a bed' };

/** The rooms each room opens to: through doors, open halls, stairs and open living boundaries. */
function linksOf(d: Design): Map<string, Set<string>> {
  const links = new Map<string, Set<string>>(d.rooms.map((r) => [r.id, new Set<string>()]));
  const join = (a: Room, b: Room) => { links.get(a.id)!.add(b.id); links.get(b.id)!.add(a.id); };
  const touching = (o: Opening) => d.rooms.filter((r) => {
    if (r.storey !== o.storey) return false;
    const mid = (o.from + o.to) / 2;
    return o.dir === 'h' ? (Math.abs(r.y - o.at) < 0.03 || Math.abs(r.y + r.d - o.at) < 0.03) && mid > r.x && mid < r.x + r.w
      : (Math.abs(r.x - o.at) < 0.03 || Math.abs(r.x + r.w - o.at) < 0.03) && mid > r.y && mid < r.y + r.d;
  });
  for (const o of d.openings) if (o.kind === 'door' && !o.external) { const t = touching(o); for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) join(t[i]!, t[j]!); }
  for (const a of d.rooms) for (const b of d.rooms) {
    if (a.id >= b.id) continue;
    if (a.kind === 'stair' && b.kind === 'stair' && a.storey !== b.storey && Math.abs(a.x - b.x) < 0.02 && Math.abs(a.y - b.y) < 0.02) join(a, b);
    else if (a.storey === b.storey && shared(a, b) && ((a.kind === 'corridor' || a.kind === 'stair') && (b.kind === 'corridor' || b.kind === 'stair') || openLivingBoundary(a, b, d.brief, DEFAULT_DESIGN_CONFIG))) join(a, b);
  }
  return links;
}

/** Rooms reachable from some rooms without passing through any room `blocked` (they can be reached, not crossed). */
function walk(from: string[], links: Map<string, Set<string>>, blocked: (id: string) => boolean): Set<string> {
  const seen = new Set(from); const queue = [...from];
  while (queue.length) {
    const id = queue.shift()!;
    if (blocked(id) && !from.includes(id)) continue;
    for (const n of links.get(id) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  }
  return seen;
}

const walked = new WeakMap<Design, WalkReport>();
/** Walks a design once; the report is kept with it. */
export function walkThrough(d: Design): WalkReport {
  let w = walked.get(d);
  if (!w) { w = walkHouse(d); walked.set(d, w); }
  return w;
}

function walkHouse(d: Design): WalkReport {
  const findings: WalkFinding[] = []; const did: string[] = [];
  const add = (level: WalkFinding['level'], room: string, text: string) => findings.push({ level, room, text });
  if (!isHouse(d.brief.type)) return { ok: true, findings, did, score: 100 };
  const out = new Set(d.blocks.filter((b) => b.kind === 'outbuilding').map((b) => b.id));
  const home = d.rooms.filter((r) => !out.has(r.block)); const byId = new Map(home.map((r) => [r.id, r]));
  const links = linksOf(d);
  const doors = d.openings.filter((o) => o.kind === 'door' && o.external && byId.has(o.roomId));

  // In at the front door.
  const rank = (o: Opening) => (/^front door$/i.test(o.label) ? 0 : byId.get(o.roomId)!.kind === 'corridor' ? 1 : PRIVATE.has(byId.get(o.roomId)!.kind) ? 3 : 2);
  const front = [...doors].sort((p, q) => rank(p) - rank(q) || p.at - q.at)[0];
  const hall = front ? byId.get(front.roomId) : undefined;
  if (!hall) add('stop', 'Front door', 'There is no way in.');
  else {
    if (PRIVATE.has(hall.kind)) add('stop', hall.name, 'The front door opens into a private room.');
    did.push(`came in through the ${hall.name.toLowerCase()}`);
    const all = walk([hall.id], links, () => false);
    for (const r of home) if (!all.has(r.id) && r.kind !== 'lift') {
      // A store, laundry, gym or study with its own outside door still works; a room of the home itself does not.
      const outside = doors.some((o) => o.roomId === r.id) && ['store', 'laundry', 'gym', 'study', 'prayer'].includes(r.kind);
      add(outside ? 'note' : 'stop', r.name, outside ? 'It can only be entered from outside.' : 'Nobody can get to it from the front door.');
    }
    // To every room without crossing someone's bedroom or a bathroom.
    const polite = walk([hall.id], links, (id) => { const k = byId.get(id)?.kind; return !!k && (k === 'bedroom' || k === 'master' || WET.has(k) || k === 'store'); });
    for (const r of home) if (all.has(r.id) && !polite.has(r.id) && !['ensuite', 'store', 'lift'].includes(r.kind)) {
      add(r.kind === 'bedroom' || r.kind === 'master' ? 'stop' : 'note', r.name, 'It can only be reached through a bedroom or a bathroom.');
    }
    const viaKitchen = walk([hall.id], links, (id) => { const k = byId.get(id)?.kind; return k === 'kitchen' || k === 'bedroom' || k === 'master'; });
    for (const r of home) if ((r.kind === 'bedroom' || r.kind === 'master') && polite.has(r.id) && !viaKitchen.has(r.id)) add('note', r.name, 'The way to it crosses the kitchen.');
    did.push(`reached all ${home.filter((r) => all.has(r.id) && !['corridor', 'stair'].includes(r.kind)).length} rooms`);
    // A guest looks for the toilet.
    const guest = home.filter((r) => r.storey === 0 && (r.kind === 'wc' || r.kind === 'bathroom') && polite.has(r.id));
    if (!guest.length) add('note', 'Guests', 'A visitor downstairs has no toilet without going through a bedroom.');
    else did.push('found the guest toilet');
  }

  // Someone lives in every room: the things it needs are there, with room to use them.
  for (let s = 0; s < d.storeys; s++) {
    const items = furnishFloor(d, s);
    for (const r of home.filter((x) => x.storey === s)) {
      const need = NEEDS[r.kind];
      if (!need) continue;
      const missing = need.must.filter((k) => !items.some((f) => f.kind === k && (f.roomId === r.id || (r.kind === 'kitchen' && k === 'fridge' && home.some((o) => o.id === f.roomId && o.kind === 'store' && shared(o, r))))));
      if (missing.length) add('stop', r.name, `Nobody could ${need.text} here: no room for ${missing.map((k) => SAY[k] ?? k).join(' and ')}.`);
      if ((r.kind === 'bedroom' || r.kind === 'master') && !items.some((f) => f.roomId === r.id && f.kind === 'wardrobe')
        && !home.some((o) => /wardrobe/i.test(o.name) && o.storey === s && doorBetween(d.openings, o, r))) add('stop', r.name, 'It has no wardrobe, and no wall free for one.');
    }
  }
  const count = (k: RoomKind) => home.filter((r) => r.kind === k).length;
  const toilets = count('wc') + count('bathroom') + count('ensuite'); const beds = count('bedroom') + count('master');
  did.push(`slept in ${beds} bedroom${beds === 1 ? '' : 's'}`, `counted ${toilets} toilet${toilets === 1 ? '' : 's'}`, 'cooked, ate and sat down');
  if (!count('bathroom') && !count('ensuite')) add('stop', 'Bathing', 'There is nowhere to bathe.');

  // Washing: from every bedroom to a bathroom on the same floor, not through another bedroom.
  for (const b of home.filter((r) => r.kind === 'bedroom' || r.kind === 'master')) {
    const near = walk([b.id], links, (id) => { const k = byId.get(id)?.kind; return k === 'bedroom' || k === 'master'; });
    const bath = home.filter((r) => (r.kind === 'bathroom' || r.kind === 'ensuite') && near.has(r.id) && (r.kind !== 'ensuite' || links.get(r.id)!.has(b.id)));
    if (!bath.length) add('stop', b.name, 'No bathroom can be reached from it without walking through another bedroom.');
    else if (!bath.some((r) => r.storey === b.storey)) add('stop', b.name, 'The only bathroom is on another floor.');
    if (bath.every((r) => r.kind === 'bathroom') && bath.length && b.kind === 'master' && d.brief.ensuite) add('note', b.name, 'The master bedroom has no bathroom of its own.');
  }
  // Dignity: a toilet does not open straight into where people eat or sit.
  for (const w of home.filter((r) => WET.has(r.kind) && r.kind !== 'ensuite')) {
    const onto = [...links.get(w.id)!].map((id) => byId.get(id)).filter((x): x is Room => !!x);
    const bad = onto.find((x) => ['dining', 'kitchen', 'living-kitchen'].includes(x.kind));
    if (bad) add('stop', w.name, `It opens straight into the ${bad.name.toLowerCase()}.`);
    else if (onto.some((x) => x.kind === 'living')) add('note', w.name, 'It opens straight off the living room.');
    if (!onto.length) add('stop', w.name, 'It has no door.');
  }
  // Air and light where they matter.
  for (const r of home) {
    const open = d.openings.some((o) => o.external && o.roomId === r.id);
    if (!open && WET.has(r.kind)) add('note', r.name, 'No window: it needs an extractor fan.');
    if (!open && r.kind === 'kitchen') add('stop', r.name, 'No window or outside door: cooking heat and smoke have no way out.');
  }
  // Carrying food: the kitchen is beside where people eat.
  const kitchen = home.find((r) => r.kind === 'kitchen'); const dining = home.find((r) => r.kind === 'dining');
  if (kitchen && dining && !links.get(kitchen.id)!.has(dining.id)) {
    const two = [...links.get(kitchen.id)!].some((id) => links.get(id)!.has(dining.id));
    if (!two) add('note', dining.name, 'Food has to be carried a long way from the kitchen.');
  }
  if (kitchen && !doors.some((o) => o.roomId === kitchen.id) && ![...links.get(kitchen.id)!].some((id) => doors.some((o) => o.roomId === id && byId.get(id)?.kind !== 'living'))) add('note', kitchen.name, 'No back door near the kitchen for shopping, rubbish and gas.');
  const stops = findings.filter((f) => f.level === 'stop').length;
  return { ok: stops === 0, findings, did, score: Math.max(0, 100 - stops * 40 - (findings.length - stops) * 4) };
}

/** Passes the walk-through: nothing in it would stop a family living there. */
export const livable = (d: Design): boolean => walkThrough(d).ok;
