/**
 * How long a flat's outside wall must be: the rooms along it and the least width each needs. Shared by the flat
 * planner (flats.ts) and the building programme, kept apart from the planner so the programme does not load it.
 */
import type { DesignBrief, RoomKind } from './design/types';
import { roomCount } from './home-rooms';
import { r2 } from './num';

export type FlatBrief = Pick<DesignBrief, 'bedrooms' | 'study' | 'store' | 'features' | 'guestWc' | 'ensuite' | 'allEnsuite' | 'kitchen' | 'counts'>;
export interface Piece { kind: RoomKind; name: string; w: number }

export const HALL = 1.2, ENTRY = 1.4, PAST = 1.35;
/** A bedroom with its own bathroom keeps the outside wall; its ensuite (so deep) and a recess with its door (so wide) stand behind it, by the hall (m). */
export const SUITE = { depth: 1.9, recess: 1.2, bed: 3.2, master: 3.9, study: 2.4 };

/** The rooms of a flat with the least width each needs along the wall. */
export function piecesOf(b: FlatBrief) {
  const open = b.kitchen === 'open', own = !!b.allEnsuite; const beds = Math.max(1, b.bedrooms);
  const living: Piece = open ? { kind: 'living-kitchen', name: 'Living, dining and kitchen', w: 4.2 } : { kind: 'living', name: 'Living and dining', w: beds > 2 ? 4.3 : 3.9 };
  const lit: Piece[] = [
    ...Array.from({ length: roomCount(b, 'study') }, (_, i): Piece => ({ kind: 'study', name: i ? `Study ${i + 1}` : 'Study', w: own ? SUITE.study : 2.15 })),
    ...Array.from({ length: beds - 1 }, (_, i): Piece => ({ kind: 'bedroom', name: `Bedroom ${i + 2}`, w: own ? SUITE.bed : 2.75 })),
  ];
  const master: Piece = { kind: 'master', name: 'Master bedroom', w: own ? SUITE.master : 3.2 };
  // Three rooms or more besides the master: the living room stands in the middle with a short hall each side, not one long hall of doors.
  const left = lit.length >= 3 ? lit.splice(0, Math.ceil(lit.length / 2)) : [];
  const sharing = own ? 0 : beds - (b.ensuite ? 1 : 0); const baths = sharing > 0 ? Math.max(left.length ? 2 : 1, Math.ceil(sharing / 3)) : 0;
  const wet: Piece[] = [
    ...(b.guestWc || !baths ? [{ kind: 'wc' as const, name: 'Guest WC', w: 1.1 }] : []),
    ...Array.from({ length: baths - (left.length && baths ? 1 : 0) }, (_, i): Piece => ({ kind: 'bathroom', name: baths > 1 ? `Bathroom ${i + 1}` : 'Bathroom', w: 1.7 })),
    // Beside a separate kitchen the store is its pantry, behind the living room.
    ...(b.store && open ? [{ kind: 'store' as const, name: 'Store', w: 1.2 }] : []),
  ];
  return { living, left, lit, master, wet, open, baths, own, past: b.ensuite && !own ? PAST : 0 };
}
export const widthOf = (xs: Piece[]) => xs.reduce((s, x) => s + x.w, 0);

/** The outside wall a flat like this needs (m). */
export function flatFrontM(b: FlatBrief): number {
  const p = piecesOf(b);
  return r2(widthOf(p.left) + Math.max(p.living.w + widthOf(p.lit) + p.master.w, p.living.w + ENTRY + widthOf(p.wet) + p.master.w - p.past));
}
