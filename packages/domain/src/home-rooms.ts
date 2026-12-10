/**
 * The extra rooms a person can ask for in a home, and how many: `study`, `store` and `features` on the brief say whether
 * one is wanted, `counts` how many when more than one. Some may stand in a garden building when the house is full.
 */
import type { FeatureKey } from './building';
import type { DesignBrief, RoomKind } from './design';

export type HomeRoomKey = 'study' | 'meeting' | 'studio' | 'library' | 'workshop' | 'family-lounge' | 'visitors-lounge' | 'playroom' | 'gaming' | 'cinema' | 'gym' | 'prayer' | 'store' | 'pantry' | 'laundry';
export type HomeRoomGroup = 'work' | 'family' | 'service';

export interface HomeRoom {
  label: string; blurb: string; group: HomeRoomGroup; max: number;
  kind: RoomKind; name: string;
  targetM2?: number; minM2?: number; minDimM?: number;
  /** May stand in a garden building; the lower, the sooner. */
  garden?: number;
}

const room = (label: string, blurb: string, group: HomeRoomGroup, max: number, kind: RoomKind, name: string, more?: Partial<HomeRoom>): HomeRoom =>
  ({ label, blurb, group, max, kind, name, ...more });
export const HOME_ROOMS: Record<HomeRoomKey, HomeRoom> = {
  study: room('Study or home office', 'A quiet desk of your own. Ask for one each if two people work from home.', 'work', 4, 'study', 'Study', { garden: 8 }),
  meeting: room('Client meeting room', 'Near the front door, so visitors do not walk through the house.', 'work', 1, 'meeting', 'Meeting room', { targetM2: 12, minM2: 10, minDimM: 3, garden: 6 }),
  studio: room('Content or podcast studio', 'A quiet room for filming, recording and calls.', 'work', 2, 'study', 'Studio', { targetM2: 12, minM2: 9, minDimM: 2.7, garden: 3 }),
  library: room('Home library', 'Books, reading and quiet work.', 'work', 1, 'study', 'Library', { targetM2: 12, minM2: 9, minDimM: 2.7, garden: 7 }),
  workshop: room('Workshop or craft room', 'Sewing, making, repairs or a small business.', 'work', 2, 'study', 'Workshop', { targetM2: 13, minM2: 10, minDimM: 2.7, garden: 1 }),
  'family-lounge': room('Family lounge', 'A second, private sitting room.', 'family', 2, 'lounge', 'Family lounge'),
  'visitors-lounge': room("Visitors' lounge", 'An ante room by the entrance for guests you do not bring into the living room.', 'family', 1, 'lounge', "Visitors' lounge"),
  playroom: room("Children's playroom", 'Space to play and do homework.', 'family', 1, 'lounge', 'Playroom'),
  gaming: room('Gaming room', 'Games, consoles and a big screen.', 'family', 1, 'gaming', 'Gaming room', { garden: 5 }),
  cinema: room('Home cinema', 'A dark room for films.', 'family', 1, 'cinema', 'Home cinema', { garden: 4 }),
  gym: room('Gym', 'A room for exercise equipment.', 'family', 1, 'gym', 'Gym', { garden: 2 }),
  prayer: room('Prayer room', 'A quiet room for prayer.', 'family', 1, 'prayer', 'Prayer room', { garden: 9 }),
  store: room('Store room', 'General storage.', 'service', 3, 'store', 'Store'),
  pantry: room('Pantry', 'Food storage by the kitchen.', 'service', 1, 'store', 'Pantry'),
  laundry: room('Laundry', 'Washing machine, dryer and ironing.', 'service', 1, 'laundry', 'Laundry'),
};
export const HOME_ROOM_KEYS = Object.keys(HOME_ROOMS) as HomeRoomKey[];
export const HOME_ROOM_GROUPS: Record<HomeRoomGroup, string> = { work: 'Work from home', family: 'Family and leisure', service: 'Service' };
export type RoomCounts = Partial<Record<HomeRoomKey, number>>;

type Asked = Pick<DesignBrief, 'study' | 'store' | 'features'> & { counts?: RoomCounts };
const wants = (b: Asked, k: HomeRoomKey) => (k === 'study' || k === 'store' ? b[k] : b.features.includes(k));
export const roomCount = (b: Asked, k: HomeRoomKey): number => (wants(b, k) ? Math.max(1, Math.min(HOME_ROOMS[k].max, Math.round(b.counts?.[k] ?? 1))) : 0);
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
/** Every extra room asked for, named as on the plan ("Study", "Study 2"). */
export const askedRooms = (b: Asked): { key: HomeRoomKey; n: number; name: string }[] =>
  HOME_ROOM_KEYS.flatMap((key) => Array.from({ length: roomCount(b, key) }, (_, i) => ({ key, n: i, name: i ? `${HOME_ROOMS[key].name} ${i + 1}` : HOME_ROOMS[key].name })));
const last = (x: { key: HomeRoomKey; n: number }) => (x.key === 'study' && x.n === 0 ? 1 : 0);
/** The asked rooms that may stand in the garden, those that mind it least first (the first study last of all). */
export const gardenRooms = (b: Asked): ReturnType<typeof askedRooms> => gardenOf(askedRooms(b));
/** `gardenRooms` from a list `askedRooms` already gave. */
export const gardenOf = (asked: ReturnType<typeof askedRooms>): ReturnType<typeof askedRooms> =>
  asked.filter((x) => HOME_ROOMS[x.key].garden).sort((p, q) => last(p) - last(q) || HOME_ROOMS[p.key].garden! - HOME_ROOMS[q.key].garden! || q.n - p.n);
/** How many rooms to try moving out: few steps, so a full house is found quickly. */
export const outdoorSteps = (b: Asked): number[] => { const n = gardenRooms(b).length; return [1, 2, 3, 5, 8, 12].filter((k) => k < n).concat(n ? [n] : []); };
