/**
 * Learning from what people choose in the options gallery. A remix is made of parts (its arrangement, kitchen, bedrooms
 * and upper floor), so what is learned is how much each part was chosen against how often it would have been chosen
 * blind. A card near the front is chosen more only because it is near the front, so that is measured from the same
 * choices and taken out. Every person counts once, whatever they tried, and a part leans only after enough of them.
 * The result nudges which recipes lead; it never decides whether a house passes.
 */
import { r2 } from './num';
import { recipeFromKey } from './patterns';

/** `shown` in the order it was on the page: recipe keys (`mix.…`), or `engine` for the engine's own houses. */
export interface GalleryChoice { session: string; chosen: string; shown: string[]; taste: string | null }
/** How much each part leans (`a:court`, `k:wing`, `b:gallery`, `u:terrace`): log of chosen against expected, 0 is neutral. */
export type Leaning = Partial<Record<string, number>>;
/** Per taste, and over everyone (`any`). */
export type LearnedLeanings = Record<string, Leaning>;

/** `people`: how many must have seen a part before it leans. `smooth`: choices' worth of doubt. `cap`: the most a part may lean. */
const LEARN = { people: 12, smooth: 4, cap: 0.5, min: 0.6, max: 1.7 };

export const ENGINE_CHOICE = 'engine';
export const choiceKey = (key: string | null) => (key && recipeFromKey(key) ? key : ENGINE_CHOICE);

function partsOf(key: string): string[] {
  const r = recipeFromKey(key);
  return r ? [`a:${r.arrangement}`, `k:${r.kitchen}`, `b:${r.bedrooms}`, `u:${r.upper}`] : key === ENGINE_CHOICE ? ['a:engine'] : [];
}

export function learnLeanings(all: GalleryChoice[]): LearnedLeanings {
  const rows = all.filter((c) => c.shown.length > 1 && c.shown.includes(c.chosen) && c.shown.every((k) => partsOf(k).length));
  const turns = new Map<string, number>(); for (const c of rows) turns.set(c.session, (turns.get(c.session) ?? 0) + 1);
  const voice = (c: GalleryChoice) => 1 / turns.get(c.session)!;
  // How much more each place on the page is chosen than its share.
  const place: { got: number; due: number }[] = [];
  for (const c of rows) {
    const same = c.shown.filter((k) => k === c.chosen).length;
    c.shown.forEach((k, i) => { const p = (place[i] ??= { got: 0, due: 0 }); p.due += voice(c) / c.shown.length; if (k === c.chosen) p.got += voice(c) / same; });
  }
  const pull = place.map((p) => (p.got + LEARN.smooth) / (p.due + LEARN.smooth));
  const out: LearnedLeanings = {};
  const learn = (group: string, cs: GalleryChoice[]) => {
    const tally = new Map<string, { got: number; due: number; people: Set<string> }>();
    for (const c of cs) {
      const due = new Map<string, number>(); let total = 0;
      c.shown.forEach((k, i) => { total += pull[i]!; for (const f of partsOf(k)) due.set(f, (due.get(f) ?? 0) + pull[i]!); });
      const picked = new Set(partsOf(c.chosen));
      for (const [f, d] of due) {
        if (d >= total - 1e-9) continue; // on every card: choosing one says nothing about it
        const t = tally.get(f) ?? { got: 0, due: 0, people: new Set<string>() }; tally.set(f, t);
        t.due += (d / total) * voice(c); if (picked.has(f)) t.got += voice(c); t.people.add(c.session);
      }
    }
    const lean: Leaning = {};
    for (const [f, t] of tally) if (t.people.size >= LEARN.people) { const v = r2(Math.max(-LEARN.cap, Math.min(LEARN.cap, Math.log((t.got + LEARN.smooth) / (t.due + LEARN.smooth))))); if (v) lean[f] = v; }
    if (Object.keys(lean).length) out[group] = lean;
  };
  learn('any', rows);
  for (const taste of new Set(rows.map((c) => c.taste))) if (taste) learn(taste, rows.filter((c) => c.taste === taste));
  return out;
}

/** What applies to this person: their taste's leanings over everyone's. */
export const leaningFor = (l: LearnedLeanings | null | undefined, taste: string | null | undefined): Leaning => ({ ...l?.any, ...(taste ? l?.[taste] : {}) });

/** How much a recipe's weight is multiplied by: 1 when nothing has been learned about its parts. */
export function leanWeight(key: string, lean: Leaning = {}): number {
  return Math.max(LEARN.min, Math.min(LEARN.max, Math.exp(partsOf(key).reduce((s, f) => s + (lean[f] ?? 0), 0))));
}
