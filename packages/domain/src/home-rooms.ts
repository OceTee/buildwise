/**
 * The rooms a person can ask for in a home besides the living rooms, kitchen, bedrooms and bathrooms, and how many of
 * each. `study`, `store` and `features` on the brief say whether a room is wanted at all; `counts` says how many when it
 * is more than one. Rooms that work as well across the garden can stand in a garden building when the house is full.
 */
import type { FeatureKey } from './building';
import type { DesignBrief, RoomKind } from './design';

export type HomeRoomKey = 'study' | 'meeting' | 'studio' | 'library' | 'workshop' | 'family-lounge' | 'visitors-lounge' | 'playroom' | 'gaming' | 'cinema' | 'gym' | 'prayer' | 'store' | 'pantry' | 'laundry';
export type HomeRoomGroup = 'work' | 'family' | 'service';

export interface HomeRoom {
  label: string; blurb: string; group: HomeRoomGroup; max: number;
  /** How the engine plans it, and what it is called on the plan. */
  kind: RoomKind; name: string;
  /** Sizes where they differ from the kind's own (m², m). */
  targetM2?: number; minM2?: number; minDimM?: number;
  /** May stand in a garden building; the lower, the sooner. */
  garden?: number;
}

export const HOME_ROOMS: Record<HomeRoomKey, HomeRoom> = {
  study: { label: 'Study or home office', blurb: 'A quiet desk of your own. Ask for one each if two people work from home.', group: 'work', max: 4, kind: 'study', name: 'Study', garden: 8 },
  meeting: { label: 'Client meeting room', blurb: 'Near the front door, so visitors do not walk through the house.', group: 'work', max: 1, kind: 'meeting', name: 'Meeting room', targetM2: 12, minM2: 10, minDimM: 3, garden: 6 },
  studio: { label: 'Content or podcast studio', blurb: 'A quiet room for filming, recording and calls.', group: 'work', max: 2, kind: 'study', name: 'Studio', targetM2: 12, minM2: 9, minDimM: 2.7, garden: 3 },
  library: { label: 'Home library', blurb: 'Books, reading and quiet work.', group: 'work', max: 1, kind: 'study', name: 'Library', targetM2: 12, minM2: 9, minDimM: 2.7, garden: 7 },
  workshop: { label: 'Workshop or craft room', blurb: 'Sewing, making, repairs or a small business.', group: 'work', max: 2, kind: 'study', name: 'Workshop', targetM2: 13, minM2: 10, minDimM: 2.7, garden: 1 },
  'family-lounge': { label: 'Family lounge', blurb: 'A second, private sitting room.', group: 'family', max: 2, kind: 'lounge', name: 'Family lounge' },
  'visitors-lounge': { label: "Visitors' lounge", blurb: 'An ante room by the entrance for guests you do not bring into the living room.', group: 'family', max: 1, kind: 'lounge', name: "Visitors' lounge" },
  playroom: { label: "Children's playroom", blurb: 'Space to play and do homework.', group: 'family', max: 1, kind: 'lounge', name: 'Playroom' },
  gaming: { label: 'Gaming room', blurb: 'Games, consoles and a big screen.', group: 'family', max: 1, kind: 'gaming', name: 'Gaming room', garden: 5 },
  cinema: { label: 'Home cinema', blurb: 'A dark room for films.', group: 'family', max: 1, kind: 'cinema', name: 'Home cinema', garden: 4 },
  gym: { label: 'Gym', blurb: 'A room for exercise equipment.', group: 'family', max: 1, kind: 'gym', name: 'Gym', garden: 2 },
  prayer: { label: 'Prayer room', blurb: 'A quiet room for prayer.', group: 'family', max: 1, kind: 'prayer', name: 'Prayer room', garden: 9 },
  store: { label: 'Store room', blurb: 'General storage.', group: 'service', max: 3, kind: 'store', name: 'Store' },
  pantry: { label: 'Pantry', blurb: 'Food storage by the kitchen.', group: 'service', max: 1, kind: 'store', name: 'Pantry' },
  laundry: { label: 'Laundry', blurb: 'Washing machine, dryer and ironing.', group: 'service', max: 1, kind: 'laundry', name: 'Laundry' },
};
export const HOME_ROOM_KEYS = Object.keys(HOME_ROOMS) as HomeRoomKey[];
export const HOME_ROOM_GROUPS: Record<HomeRoomGroup, string> = { work: 'Work from home', family: 'Family and leisure', service: 'Service' };
export type RoomCounts = Partial<Record<HomeRoomKey, number>>;

type Asked = Pick<DesignBrief, 'study' | 'store' | 'features'> & { counts?: RoomCounts };
const wants = (b: Asked, k: HomeRoomKey) => (k === 'study' || k === 'store' ? b[k] : b.features.includes(k));
/** How many of a room the brief asks for. */
export const roomCount = (b: Asked, k: HomeRoomKey): number => (wants(b, k) ? Math.max(1, Math.min(HOME_ROOMS[k].max, Math.round(b.counts?.[k] ?? 1))) : 0);
/** The change to a brief that asks for `n` of a room. */
export function askFor(b: Asked, k: HomeRoomKey, n: number): Partial<DesignBrief> {
  const { [k]: _, ...rest } = b.counts ?? {}; const counts = n > 1 ? { ...rest, [k]: n } : rest;
  return { counts, ...(k === 'study' || k === 'store' ? { [k]: n > 0 } : { features: [...b.features.filter((f) => f !== k), ...(n > 0 ? [k as FeatureKey] : [])] }) };
}
/** Only real rooms, only more than one, never more than the room's limit. */
export function cleanCounts(raw: unknown): RoomCounts {
  const out: RoomCounts = {};
  if (raw && typeof raw === 'object') for (const k of HOME_ROOM_KEYS) { const n = Math.min(HOME_ROOMS[k].max, Math.round(Number((raw as RoomCounts)[k]))); if (n > 1) out[k] = n; }
  return out;
}
/** Every extra room asked for, one by one, named as on the plan ("Study", "Study 2"). */
export function askedRooms(b: Asked): { key: HomeRoomKey; n: number; name: string }[] {
  return HOME_ROOM_KEYS.flatMap((key) => Array.from({ length: roomCount(b, key) }, (_, i) => ({ key, n: i, name: i ? `${HOME_ROOMS[key].name} ${i + 1}` : HOME_ROOMS[key].name })));
}
/** The asked rooms that may stand in the garden, those that mind it least first (the first study last of all). */
/** Keeps the first study in the house longest. */
const last = (x: { key: HomeRoomKey; n: number }) => (x.key === 'study' && x.n === 0 ? 1 : 0);
export function gardenRooms(b: Asked): ReturnType<typeof askedRooms> {
  return askedRooms(b).filter((x) => HOME_ROOMS[x.key].garden).sort((p, q) => last(p) - last(q) || HOME_ROOMS[p.key].garden! - HOME_ROOMS[q.key].garden! || q.n - p.n);
}
/** How many rooms to try moving out, fewest first; few steps, so a full house is found quickly. */
export const outdoorSteps = (b: Asked): number[] => { const n = gardenRooms(b).length; return [1, 2, 3, 5, 8, 12].filter((k) => k < n).concat(n ? [n] : []); };
