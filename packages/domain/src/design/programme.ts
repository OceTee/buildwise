/** The room programme: what a brief asks for, floor by floor and band by band, before anything is laid out. */

import { isHouse, needsLift, needsTwoStairs, type BuildingType, type FeatureKey } from '../building';
import { flatFrontM } from '../flats';
import { HOME_ROOMS, askedRooms, gardenRooms, roomCount, type HomeRoomKey } from '../home-rooms';
import { CELLS, INSTITUTIONAL } from '../institutional';
import { round } from '../num';
import { normaliseBrief, typeOf } from './brief';
import { DEFAULT_DESIGN_CONFIG, type DesignBrief, type DesignConfig, type RoomKind, type RuledKind } from './types';

export interface Item {
  kind: RoomKind; name: string; target: number; min: number; minDim: number; fixedW?: number; withEnsuite?: boolean;
  /** Stays at the end of its band (an entrance hall or kitchen that must meet the neighbouring wing). */
  pinEnd?: boolean;
  /** A guest WC: in a deep band it keeps its window on the outside wall and is reached through a short lobby. */
  lobby?: boolean;
  /** A bedroom whose ensuite stands by the hall beside its doorway, so the room is short along the hall. */
  inboard?: boolean;
}

export function item(cfg: DesignConfig, kind: RuledKind, name: string): Item {
  const r = cfg.rooms[kind];
  return { kind, name, target: r.targetM2, min: r.minM2, minDim: r.minDimM };
}

/** The room programme per storey and band (front = public side facing the street, rear = private side). */
export function programme(cfg: DesignConfig, b: DesignBrief): { front: Item[]; rear: Item[] }[] {
  const living = b.kitchen === 'open'
    ? [{ ...item(cfg, 'living-kitchen', 'Living, dining and kitchen'), target: cfg.rooms['living-kitchen'].targetM2 + b.bedrooms * 2 }]
    : [{ ...item(cfg, 'living', 'Living room'), target: cfg.rooms.living.targetM2 + b.bedrooms * 1.5 }, item(cfg, 'dining', 'Dining'), item(cfg, 'kitchen', 'Kitchen')];
  const master: Item = { ...item(cfg, 'master', 'Master bedroom'), withEnsuite: b.ensuite, ...(b.ensuite ? { target: cfg.rooms.master.targetM2 + cfg.rooms.ensuite.targetM2 } : {}) };
  const bedrooms = Array.from({ length: b.bedrooms - 1 }, (_, i): Item => ({ ...item(cfg, 'bedroom', `Bedroom ${i + 2}`), ...(b.allEnsuite ? { withEnsuite: true, target: cfg.rooms.bedroom.targetM2 + cfg.rooms.ensuite.targetM2 } : {}) }));
  const baths = Array.from({ length: b.bathrooms }, (_, i) => ({ ...item(cfg, 'bathroom', b.bathrooms > 1 ? `Bathroom ${i + 1}` : 'Bathroom'), lobby: true }));
  // The extra rooms asked for, less those standing in a garden building.
  const outside = new Set(gardenRooms(b).slice(0, b.garden ?? 0).map((x) => x.name));
  const asked = (...keys: HomeRoomKey[]): Item[] => askedRooms(b).filter((x) => keys.includes(x.key) && !outside.has(x.name)).sort((p, q) => keys.indexOf(p.key) - keys.indexOf(q.key) || p.n - q.n).map((x) => homeItem(cfg, x.key, x.name));
  const wc = b.guestWc ? [{ ...item(cfg, 'wc', 'Guest WC'), lobby: true }] : [];
  const stair = (): Item => ({ kind: 'stair', name: 'Stair', target: cfg.stair.foldedM * cfg.stair.minRunM, min: 0, minDim: cfg.stair.foldedM, fixedW: cfg.stair.foldedM });
  const lift = needsLift(b.type, b.storeys, b.features) ? [liftItem()] : [];

  if (b.storeys === 1) {
    // Interleave bathrooms between bedrooms so each is close to the rooms it serves.
    const rear: Item[] = [master];
    const rest = [...bedrooms];
    const bathQ = [...baths];
    while (rest.length || bathQ.length) {
      if (rest.length) rear.push(rest.shift()!);
      if (bathQ.length) rear.push(bathQ.shift()!);
    }
    rear.push(...asked('study', 'store', 'studio', 'library', 'workshop', 'gym', 'prayer'));
    // The guest WC goes by the entrance, never beside the kitchen or dining room: at the street end of the living
    // band for a separate kitchen; with an open-plan kitchen, at the start of the hallway, away from the cooking.
    if (b.kitchen === 'open') rear.unshift(...wc);
    // The kitchen goes on the corner so it has a side wall for its door and window; the guest WC sits by the entrance.
    // Extra rooms for the family sit with the living rooms; the laundry beside the kitchen.
    const social = asked('visitors-lounge', 'meeting', 'family-lounge', 'playroom', 'gaming', 'cinema');
    return [{ front: [...(b.kitchen === 'open' ? [] : wc), living[0]!, ...social, ...living.slice(1), ...asked('pantry', 'laundry')], rear }];
  }
  // Two storeys: living spaces, a guest room when there are four or more bedrooms, and the guest WC downstairs;
  // the master and the other bedrooms upstairs. The stair sits at the same position on both floors.
  // A third floor is for the family: lounge, games, gym and cinema.
  const third = b.storeys >= 3;
  const downBeds = b.bedrooms >= 4 ? [bedrooms.shift()!] : [];
  const downBaths = downBeds.length && baths.length > 1 ? [baths.shift()!] : [];
  // The first study, the meeting room and the workshop are downstairs; further studies and the library are upstairs, where it is quiet.
  const studies = asked('study'); const extras = [...studies.slice(0, 1), ...asked('store', 'meeting', 'visitors-lounge')];
  const groundExtras = [...asked('laundry', 'pantry', 'prayer', 'workshop'), ...(third ? [] : asked('gym', 'cinema'))];
  const ground = b.kitchen === 'open'
    ? { front: [living[0]!], rear: [stair(), ...lift, ...wc, ...downBeds, ...downBaths, ...extras, ...groundExtras] }
    : { front: [...wc, living[0]!, ...living.slice(1)], rear: [stair(), ...lift, ...downBeds, ...downBaths, ...extras, ...groundExtras] };
  const upFront = bedrooms.splice(0, Math.ceil(bedrooms.length / 2));
  // Three storeys: the master suite goes up to the top floor with the family rooms (a floor of its own, quiet and
  // with the view), so the first floor holds the other bedrooms and neither floor is left half empty.
  // ...unless the top floor is already full of family rooms (a gym, a cinema, games): then the master stays below.
  const masterTop = third && asked('gym', 'cinema', 'gaming', 'playroom').length <= 1;
  const upRear: Item[] = [stair(), ...lift, ...bedrooms, ...baths, ...studies.slice(1), ...asked('library', 'studio'), ...(masterTop ? [] : [master])]; // master on the far corner: two outside walls
  const upSocial = third ? [] : asked('family-lounge', 'playroom', 'gaming');
  const upper = { front: upFront.length || upSocial.length ? [...upFront, ...upSocial] : [item(cfg, 'lounge', 'Upstairs lounge')], rear: upRear };
  if (ground.rear.length === 1 + lift.length) ground.rear.push(item(cfg, 'store', 'Store'));
  if (!third) return [ground, upper];
  const top = {
    front: [...(roomCount(b, 'family-lounge') ? asked('family-lounge') : [item(cfg, 'lounge', 'Family lounge')]), ...asked('playroom', 'gaming')],
    rear: [stair(), ...lift, ...asked('gym', 'cinema'), item(cfg, 'wc', 'Toilet'), ...(masterTop ? [master] : [item(cfg, 'store', 'Store')])],
  };
  return [ground, upper, top];
}

/** An extra room as the engine plans it. */
export function homeItem(cfg: DesignConfig, key: HomeRoomKey, name: string): Item {
  const h = HOME_ROOMS[key]; const it = item(cfg, h.kind as RuledKind, name);
  return { ...it, target: h.targetM2 ?? it.target, min: h.minM2 ?? it.min, minDim: h.minDimM ?? it.minDim };
}

export function liftItem(): Item { return { kind: 'lift', name: 'Lift', target: 2.4 * 2.4, min: 0, minDim: 2.4, fixedW: 2.4 }; }

/** What a layout needs besides the rooms: the corridor's width and names, and what fills spare length in a band. */
interface Programme {
  floors: { front: Item[]; rear: Item[] }[];
  corridorM: number;
  corridorNames: [string, string];
  filler: Filler;
  noCorridor?: boolean;
  /** What the lounge that breaks a long corridor or row is called. */
  pause?: string;
}
export interface Filler { big: { kind: RuledKind; name: string } | null; small: { kind: RuledKind; name: string } | null }
export const HOME_FILLER: Filler = { big: { kind: 'lounge', name: 'Family lounge' }, small: { kind: 'store', name: 'Linen store' } };

const FILLERS: Partial<Record<BuildingType, Filler>> = {
  terrace: { big: null, small: null },
  apartments: { big: { kind: 'lounge', name: "Residents' lounge" }, small: { kind: 'store', name: 'Store' } },
  shops: { big: { kind: 'shop', name: 'Kiosk' }, small: { kind: 'store', name: 'Store' } },
  office: { big: { kind: 'meeting', name: 'Breakout space' }, small: { kind: 'store', name: 'Store' } },
  'mixed-use': { big: { kind: 'office', name: 'Management office' }, small: { kind: 'store', name: 'Store' } },
  warehouse: { big: { kind: 'office', name: 'Office' }, small: { kind: 'store', name: 'Store' } },
  hotel: { big: { kind: 'lounge', name: 'Guest lounge' }, small: { kind: 'store', name: 'Linen store' } },
  'event-hall': { big: { kind: 'office', name: 'Bridal room' }, small: { kind: 'store', name: 'Store' } },
  school: { big: { kind: 'office', name: 'Resource room' }, small: { kind: 'store', name: 'Store' } },
  clinic: { big: { kind: 'lobby', name: 'Waiting area' }, small: { kind: 'store', name: 'Store' } },
  worship: { big: { kind: 'office', name: 'Meeting room' }, small: { kind: 'store', name: 'Store' } },
};

const PAUSE: Partial<Record<BuildingType, string>> = { apartments: 'Sitting corner', office: 'Breakout lounge', 'mixed-use': 'Sitting corner', hotel: 'Lounge', school: 'Learning commons', clinic: 'Waiting lounge', worship: 'Fellowship lounge', 'event-hall': 'Foyer lounge', shops: 'Seating court', warehouse: 'Break room' };

/** Floor-area of a flat or home with this many bedrooms, m² (a [proposed] concept allowance). */
export const flatAreaM2 = (beds: number) => 28 + 22 * beds;

/** The programme for any building type: houses room by room, everything else from its type. */
export function programmeFor(cfg: DesignConfig, b: DesignBrief): Programme {
  const info = typeOf(b);
  if (isHouse(b.type)) return { floors: programme(cfg, b), corridorM: cfg.corridorM, corridorNames: ['Hallway', 'Landing'], filler: HOME_FILLER };
  const S = b.storeys; const n = b.units;
  const has = (f: FeatureKey) => b.features.includes(f);
  const it = (kind: RuledKind, name: string, target?: number): Item => ({ ...item(cfg, kind, name), ...(target ? { target: Math.max(target, cfg.rooms[kind].minM2) } : {}) });
  const stairW = b.type === 'terrace' ? 1.0 : cfg.stair.foldedM + 0.1;
  const stair = (name = 'Stair'): Item => ({ kind: 'stair', name, target: stairW * cfg.stair.minRunM, min: 0, minDim: stairW, fixedW: stairW });
  const lift = needsLift(b.type, S, b.features);
  const two = needsTwoStairs(b.type, S);
  const toilets = (pair: boolean): Item[] => (pair ? [it('toilets', 'Toilets (men)'), it('toilets', 'Toilets (women)')] : [it('toilets', 'Toilets')]);
  const halves = <T,>(xs: T[]): [T[], T[]] => { const k = Math.ceil(xs.length / 2); return [xs.slice(0, k), xs.slice(k)]; };
  const tag = (s: number) => (s === 0 ? 'G' : String(s));
  const letter = (i: number) => String.fromCharCode(65 + i);
  /** The core starts the rear band on every floor (aligned), an escape stair ends it in tall buildings. */
  const floor = (front: Item[], rear: Item[]) => ({
    front,
    rear: [...(S > 1 ? [stair(), ...(lift ? [liftItem()] : [])] : []), ...rear, ...(S > 1 && two ? [stair('Escape stair')] : [])],
  });
  const floors: { front: Item[]; rear: Item[] }[] = [];
  const flats = (s: number, count: number) => Array.from({ length: count }, (_, i) => ({ ...it('flat', `Flat ${tag(s)}${letter(i)} (${b.bedrooms}-bed)`, Math.max(flatAreaM2(b.bedrooms), flatFrontM(b) * 8)), minDim: flatFrontM(b) }));
  const suites = (s: number, count: number) => Array.from({ length: count }, (_, i) => it('open-office', `Office suite ${tag(s)}${i + 1}`, 90));
  const shops = (s: number, count: number) => Array.from({ length: count }, (_, i) => it('shop', `Shop ${tag(s)}${i + 1}`, 20));
  const topGym = (s: number, name: string) => (has('gym') && s === S - 1 ? [it('gym', name, 36)] : []);

  switch (b.type) {
    case 'terrace': {
      // Pairs of houses share a party wall; each house has its own stair, so stairs come in pairs between pairs.
      const w = round(Math.min(7.5, Math.max(5.4, 4.2 + b.bedrooms * 0.75)), 2);
      const house = (i: number, s: number): Item => {
        const name = s === 0 ? `House ${i + 1}: living and kitchen` : S === 2 ? `House ${i + 1}: ${b.bedrooms} bedrooms` : s === 1 ? `House ${i + 1}: bedrooms` : `House ${i + 1}: bedroom and family room`;
        const kind: RuledKind = s === 0 ? 'living-kitchen' : 'bedroom';
        return { ...item(cfg, kind, name), fixedW: w, target: w * 8 };
      };
      for (let s = 0; s < S; s++) {
        const row: Item[] = [];
        for (let i = 0; i < n; i += 2) {
          row.push(stair(`House ${i + 1} stair`), house(i, s));
          if (i + 1 < n) row.push(house(i + 1, s), stair(`House ${i + 2} stair`));
        }
        floors.push({ front: [], rear: row });
      }
      break;
    }
    case 'apartments':
      for (let s = 0; s < S; s++) {
        const [f, r] = halves(flats(s, n));
        floors.push(s === 0
          ? floor([it('lobby', 'Entrance lobby', 16), ...f], [...r, ...(has('laundry') ? [it('laundry', 'Shared laundry', 12)] : []), ...(has('gym') ? [it('gym', "Residents' gym", 30)] : [])])
          : floor(f, r));
      }
      break;
    case 'shops':
      for (let s = 0; s < S; s++) {
        const [f, r] = halves(shops(s, n));
        floors.push(floor(f, [...toilets(n > 6), ...(s === 0 ? [it('store', 'Store', 6)] : []), ...r]));
      }
      break;
    case 'office':
      for (let s = 0; s < S; s++) {
        if (s === 0) {
          const [f, r] = halves(suites(s, S === 1 ? n : Math.max(0, n - 1)));
          floors.push(floor([it('lobby', 'Reception', 30), ...(has('conference') ? [it('meeting', 'Conference room', 40)] : []), ...f],
            [...(has('canteen') ? [it('restaurant', 'Canteen', 40), it('meeting', 'Meeting room', 16)] : []), ...toilets(true), ...r]));
        } else {
          const [f, r] = halves(suites(s, n));
          floors.push(floor([...f, ...topGym(s, 'Staff gym')], [...toilets(true), it('meeting', 'Meeting room', 16), ...r]));
        }
      }
      break;
    case 'mixed-use': {
      const offices = has('upper-offices');
      for (let s = 0; s < S; s++) {
        if (s === 0) {
          const [f, r] = halves(shops(s, n));
          floors.push(floor([it('lobby', 'Entrance lobby', 12), ...f], [...toilets(false), ...r]));
        } else {
          const units = offices ? suites(s, Math.max(1, Math.round(n / 3))) : flats(s, Math.max(2, Math.round(n / 2)));
          const [f, r] = halves(units);
          floors.push(floor([...f, ...topGym(s, 'Gym')], [...(offices ? toilets(false) : []), ...r]));
        }
      }
      break;
    }
    case 'warehouse': {
      const area = n / S;
      floors.push(floor(
        [it('office', 'Office and reception', 24), ...toilets(false), ...(has('canteen') ? [it('restaurant', 'Canteen', 30)] : []), it('plant', 'Plant room', 8), it('loading', 'Loading bay', 40)],
        [it('warehouse', 'Warehouse floor', area)],
      ));
      if (S > 1) floors.push(floor([it('office', 'Offices', 40), ...toilets(false)], [it('warehouse', 'Upper storage floor', area)]));
      break;
    }
    case 'hotel':
      for (let s = 0; s < S; s++) {
        const rooms = Array.from({ length: s === 0 ? Math.floor(n / 2) : n }, (_, i) => it('guest-room', `Room ${s}${String(i + 1).padStart(2, '0')}`, 24));
        const [f, r] = halves(rooms);
        if (s === 0) {
          floors.push(floor(
            [it('lobby', 'Lobby and reception', Math.max(20, n * 3)), ...(has('restaurant') ? [it('restaurant', 'Restaurant', Math.max(40, n * 4))] : []), ...(has('conference') ? [it('meeting', 'Conference hall', 80)] : []), ...f],
            [...(has('restaurant') ? [it('kitchen', 'Hotel kitchen', 30)] : []), it('laundry', 'Laundry', 12), it('office', "Manager's office", 12), ...toilets(true), ...r],
          ));
        } else floors.push(floor([...f, ...topGym(s, 'Fitness room')], [it('store', 'Linen store', 4), ...r]));
      }
      break;
    case 'event-hall':
      floors.push(floor(
        [it('lobby', 'Entrance hall', Math.max(30, n * 0.12)), ...toilets(true), it('office', 'Green room', 16), it('store', 'Chair store', Math.max(12, n * 0.04))],
        [it('stage', 'Stage', Math.max(30, n * 0.08)), it('hall', 'Main hall', n), it('kitchen', 'Catering kitchen', Math.max(20, n * 0.06))],
      ));
      if (S > 1) floors.push(floor([it('meeting', 'VIP lounge', 40), it('office', 'Office', 12), ...toilets(false)], [it('hall', 'Banquet hall', n * 0.5)]));
      break;
    case 'school':
      for (let s = 0; s < S; s++) {
        const [f, r] = halves(Array.from({ length: n }, (_, i) => it('classroom', `Classroom ${tag(s)}${i + 1}`, 56)));
        const lab = has('lab') && s === Math.min(1, S - 1) ? [it('lab', 'Science laboratory', 56)] : [];
        floors.push(s === 0
          ? floor([it('lobby', 'Reception', 16), it('office', 'Head teacher', 14), it('office', 'Staff room', 30), ...f],
            [...(has('canteen') ? [it('restaurant', 'Canteen', 60)] : []), ...(has('library') ? [it('library', 'Library', 60)] : []), ...lab, ...toilets(true), ...r])
          : floor(f, [...toilets(true), ...lab, ...r]));
      }
      break;
    case 'clinic':
      for (let s = 0; s < S; s++) {
        if (s === 0) {
          const [f, r] = halves(Array.from({ length: n }, (_, i) => it('consult', `Consulting room ${i + 1}`, 14)));
          floors.push(floor([it('lobby', 'Reception and waiting', 40), ...(has('pharmacy') ? [it('office', 'Pharmacy', 16)] : []), ...f],
            [...toilets(true), ...(has('lab') ? [it('lab', 'Laboratory', 24)] : []), it('office', 'Records', 10), ...r]));
        } else {
          const [f, r] = halves(Array.from({ length: n }, (_, i) => it('ward', `Ward ${s}${letter(i)}`, 30)));
          floors.push(floor(f, [it('office', "Nurses' station", 12), ...toilets(true), it('store', 'Linen store', 4), ...r]));
        }
      }
      break;
    case 'worship':
      floors.push(floor(
        [it('lobby', 'Entrance hall', Math.max(30, n * 0.1)), ...toilets(true), it('office', 'Office', 12), it('office', 'Vestry', 12), it('store', 'Store', 8)],
        [it('stage', 'Altar and pulpit', Math.max(25, n * 0.06)), it('hall', 'Main auditorium', n * 0.8)],
      ));
      if (S > 1) floors.push(floor([it('meeting', "Children's hall", Math.max(40, n * 0.15)), it('office', 'Counselling room', 12), ...toilets(false)], [it('meeting', 'Fellowship hall', Math.max(60, n * 0.3))]));
      break;
    default:
      break;
  }
  return {
    floors, corridorM: info.corridorM, corridorNames: info.corridorNames,
    filler: FILLERS[b.type] ?? HOME_FILLER, noCorridor: info.noCorridor, pause: PAUSE[b.type],
  };
}

/** Hallway plans: one rectangle, rooms in bands either side of a hallway (or one band beside it). */
/** A lounge that breaks a corridor (it reaches from the outside wall across the corridor) or a row of equal rooms. */
export const pauseItem = (cfg: DesignConfig, name: string, across: boolean): Item => ({ ...item(cfg, 'lounge', across ? name : `${name} corner`), fixedW: 3.2, minDim: 3 });

/** No more than a few equal rooms in a row: a lounge after every few (`across`: it opens the corridor too). */
export const breakRow = (cfg: DesignConfig, xs: Item[], pause: string, across = false): Item[] => {
  const out: Item[] = []; let same = 0; let kind = '';
  for (const x of xs) { same = x.kind === kind ? same + 1 : 1; kind = x.kind; if (same > INSTITUTIONAL.row && CELLS.has(x.kind)) { out.push(pauseItem(cfg, pause, across)); same = 1; } out.push(x); }
  return out;
};

/** The rooms the brief asks for, floor by floor (what the engine would lay out), for an AI architect to work from. */
export function requiredRooms(brief: Partial<DesignBrief>, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG) {
  const b = normaliseBrief(brief);
  const P = programmeFor(cfg, b);
  return {
    corridorM: P.noCorridor ? 0 : P.corridorM,
    floors: P.floors.map((f, storey) => ({ storey, rooms: [...f.front, ...f.rear].map((i) => ({ kind: i.kind, name: i.name, areaM2: round(i.fixedW ? i.fixedW * cfg.stair.minRunM : i.target, 1) })) })),
  };
}
