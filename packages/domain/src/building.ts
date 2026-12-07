/** What can be built, by type: storeys, the number that sizes it, features, proportions. [proposed] concept-design defaults. */

export type BuildingFamily = 'home' | 'commercial' | 'hospitality' | 'institutional';

export type BuildingType =
  | 'bungalow' | 'duplex' | 'terrace' | 'apartments'
  | 'shops' | 'office' | 'mixed-use' | 'warehouse'
  | 'hotel' | 'event-hall'
  | 'school' | 'clinic' | 'worship';

export type FeatureKey =
  | 'gym' | 'gaming' | 'cinema' | 'family-lounge' | 'laundry' | 'prayer' | 'lift'
  | 'meeting' | 'studio' | 'workshop' | 'playroom' | 'visitors-lounge' | 'pantry'
  | 'conference' | 'restaurant' | 'canteen' | 'library' | 'lab' | 'pharmacy' | 'upper-offices';

const lb = (label: string, blurb: string) => ({ label, blurb });
const st = (min: number, max: number, def: number) => ({ min, max, default: def });
const beds = (label: string, min: number, max: number, def: number) => ({ label, ...st(min, max, def) });
const unit = (label: string, short: string, min: number, max: number, step: number, def: number, perFloor: boolean) => ({ label, short, min, max, step, default: def, perFloor });

export const FEATURES: Record<FeatureKey, { label: string; blurb: string }> = {
  gym: lb('Gym', 'A room for exercise equipment.'),
  gaming: lb('Gaming room', 'Games, consoles and a big screen.'),
  cinema: lb('Home cinema', 'A dark room for films.'),
  'family-lounge': lb('Family lounge', 'A second, private sitting room.'),
  laundry: lb('Laundry', 'Washing machine, dryer and ironing.'),
  prayer: lb('Prayer room', 'A quiet room for prayer.'),
  meeting: lb('Client meeting room', 'Near the front door, so visitors do not walk through the house.'),
  studio: lb('Content or podcast studio', 'A quiet room for filming, recording and calls.'),
  workshop: lb('Workshop or craft room', 'Sewing, making, repairs or a small business.'),
  playroom: lb("Children's playroom", 'Space to play and do homework.'),
  'visitors-lounge': lb("Visitors' lounge", 'An ante room by the entrance for guests.'),
  pantry: lb('Pantry', 'Food storage by the kitchen.'),
  lift: lb('Lift', 'A passenger lift (added automatically in tall buildings).'),
  conference: lb('Conference room', 'A large meeting room.'),
  restaurant: lb('Restaurant', 'Dining room with its own kitchen.'),
  canteen: lb('Canteen', 'Where staff or pupils eat.'),
  library: lb('Library', 'Books and quiet study.'),
  lab: lb('Laboratory', 'Science lab or medical lab.'),
  pharmacy: lb('Pharmacy', 'Dispensary by the entrance.'),
  'upper-offices': lb('Offices above (instead of flats)', 'Upper floors let as offices.'),
};

export interface BuildingTypeInfo {
  label: string;
  family: BuildingFamily;
  blurb: string;
  storeys: { min: number; max: number; default: number };
  /** The number that sizes the building; `perFloor` counts per typical floor. */
  units?: { label: string; short: string; min: number; max: number; step: number; default: number; perFloor: boolean };
  bedrooms?: { label: string; min: number; max: number; default: number };
  features: FeatureKey[];
  /** Features switched on when the type is first chosen. */
  defaultFeatures?: FeatureKey[];
  storeyHeightM: number;
  corridorM: number;
  corridorNames: [string, string];
  /** Depth pairs (front band, rear band) the generator tries (m); a front of 0 means one row of rooms. */
  bands: [number, number][];
  /** No shared corridor (each terrace house has its own front door). */
  noCorridor?: boolean;
  /** Building cost per m² relative to a standard home. */
  costFactor: number;
  /** Floor m² per person in the building at once (sizes water, power and toilets). */
  m2PerPerson: number;
}

export const BUILDING_FAMILIES: Record<BuildingFamily, { label: string; blurb: string }> = {
  home: lb('Homes', 'Bungalows, duplexes, terraces and blocks of flats.'),
  commercial: lb('Commercial', 'Shops and plazas, offices, mixed-use and warehouses.'),
  hospitality: lb('Hospitality', 'Hotels, guest houses and event centres.'),
  institutional: lb('Institutional', 'Schools, clinics and places of worship.'),
};

const HOME_FEATURES: FeatureKey[] = ['family-lounge', 'gym', 'gaming', 'cinema', 'laundry', 'prayer', 'meeting', 'studio', 'library', 'workshop', 'playroom', 'visitors-lounge', 'pantry'];

export const BUILDING_TYPES: Record<BuildingType, BuildingTypeInfo> = {
  bungalow: {
    label: 'Bungalow', family: 'home', blurb: 'A single-storey family home.',
    storeys: st(1, 1, 1), bedrooms: beds('Bedrooms', 1, 14, 3),
    features: HOME_FEATURES, storeyHeightM: 3, corridorM: 1.2, corridorNames: ['Hallway', 'Landing'], bands: [], costFactor: 1, m2PerPerson: 30,
  },
  duplex: {
    label: 'Duplex', family: 'home', blurb: 'A family home on two or three floors.',
    storeys: st(2, 3, 2), bedrooms: beds('Bedrooms', 2, 14, 4),
    features: [...HOME_FEATURES, 'lift'], storeyHeightM: 3, corridorM: 1.2, corridorNames: ['Hallway', 'Landing'], bands: [], costFactor: 1.05, m2PerPerson: 35,
  },
  terrace: {
    label: 'Terrace houses', family: 'home', blurb: 'A row of townhouses, each with its own front door.',
    storeys: st(2, 3, 2), bedrooms: beds('Bedrooms per house', 2, 5, 3),
    units: unit('Houses in the row', 'houses', 2, 8, 1, 4, false),
    features: [], storeyHeightM: 3, corridorM: 0, corridorNames: ['', ''], bands: [[0, 8], [0, 9.5], [0, 11]], noCorridor: true, costFactor: 1, m2PerPerson: 30,
  },
  apartments: {
    label: 'Block of flats', family: 'home', blurb: 'Apartments around a shared stair (and lift when tall).',
    storeys: st(2, 10, 4), bedrooms: beds('Bedrooms per flat', 1, 5, 2),
    units: unit('Flats per floor', 'flats per floor', 1, 8, 1, 4, true),
    features: ['gym', 'laundry', 'lift'], storeyHeightM: 3, corridorM: 1.5, corridorNames: ['Entrance corridor', 'Corridor'],
    bands: [[9, 9], [10.5, 10.5], [8, 8]], costFactor: 1.05, m2PerPerson: 30,
  },
  shops: {
    label: 'Shops and plaza', family: 'commercial', blurb: 'Lock-up shops facing the street, more off a gallery behind.',
    storeys: st(1, 4, 2),
    units: unit('Shops per floor', 'shops per floor', 2, 16, 1, 6, true),
    features: ['lift'], storeyHeightM: 3.6, corridorM: 2.4, corridorNames: ['Service corridor', 'Shopping gallery'],
    bands: [[5.4, 5.4], [6.6, 6.6], [4.5, 4.5]], costFactor: 0.95, m2PerPerson: 5,
  },
  office: {
    label: 'Office building', family: 'commercial', blurb: 'Lettable office suites around a stair and lift core.',
    storeys: st(1, 10, 4),
    units: unit('Office suites per floor', 'suites per floor', 1, 6, 1, 2, true),
    features: ['conference', 'canteen', 'gym', 'lift'], defaultFeatures: ['conference'], storeyHeightM: 3.5, corridorM: 1.8, corridorNames: ['Reception corridor', 'Corridor'],
    bands: [[9, 9], [7.5, 7.5], [12, 12]], costFactor: 1.15, m2PerPerson: 10,
  },
  'mixed-use': {
    label: 'Mixed-use', family: 'commercial', blurb: 'Shops on the ground floor, flats or offices above.',
    storeys: st(2, 10, 4), bedrooms: beds('Bedrooms per flat', 1, 5, 2),
    units: unit('Shops on the ground floor', 'shops', 2, 12, 1, 4, false),
    features: ['upper-offices', 'gym', 'lift'], storeyHeightM: 3.3, corridorM: 1.8, corridorNames: ['Service corridor', 'Corridor'],
    bands: [[9, 9], [7.5, 7.5], [10.5, 10.5]], costFactor: 1.1, m2PerPerson: 15,
  },
  warehouse: {
    label: 'Warehouse', family: 'commercial', blurb: 'A clear-span store with offices and a loading bay.',
    storeys: st(1, 2, 1),
    units: unit('Storage floor area (m²)', 'm² of storage', 200, 5000, 100, 600, false),
    features: ['canteen'], storeyHeightM: 6, corridorM: 1.5, corridorNames: ['Corridor', 'Corridor'],
    bands: [[6, 15], [6, 20], [6, 25], [5, 9]], costFactor: 0.6, m2PerPerson: 40,
  },
  hotel: {
    label: 'Hotel', family: 'hospitality', blurb: 'Guest rooms with their own bathrooms, a lobby and a restaurant.',
    storeys: st(2, 10, 4),
    units: unit('Guest rooms per floor', 'rooms per floor', 4, 24, 1, 10, true),
    features: ['restaurant', 'conference', 'gym', 'lift'], defaultFeatures: ['restaurant'], storeyHeightM: 3.2, corridorM: 1.6, corridorNames: ['Reception corridor', 'Corridor'],
    bands: [[6.6, 6.6], [7.2, 7.2], [6, 6]], costFactor: 1.3, m2PerPerson: 15,
  },
  'event-hall': {
    label: 'Event centre', family: 'hospitality', blurb: 'A hall for weddings and events, with a stage and catering kitchen.',
    storeys: st(1, 2, 1),
    units: unit('Seats', 'seats', 100, 1500, 50, 400, false),
    features: [], storeyHeightM: 5, corridorM: 2.4, corridorNames: ['Foyer', 'Gallery'],
    bands: [[6, 18], [6, 22], [7, 26], [5, 11]], costFactor: 0.9, m2PerPerson: 1,
  },
  school: {
    label: 'School', family: 'institutional', blurb: 'Classrooms off wide corridors, with offices and toilets.',
    storeys: st(1, 4, 2),
    units: unit('Classrooms per floor', 'classrooms per floor', 2, 12, 1, 6, true),
    features: ['library', 'lab', 'canteen'], storeyHeightM: 3.5, corridorM: 2.4, corridorNames: ['Corridor', 'Corridor'],
    bands: [[7.5, 7.5], [8, 8], [9, 9]], costFactor: 0.95, m2PerPerson: 2.5,
  },
  clinic: {
    label: 'Clinic or hospital', family: 'institutional', blurb: 'Consulting rooms on the ground floor, wards above.',
    storeys: st(1, 6, 2),
    units: unit('Consulting rooms or wards per floor', 'rooms per floor', 2, 12, 1, 4, true),
    features: ['pharmacy', 'lab', 'lift'], defaultFeatures: ['pharmacy', 'lab'], storeyHeightM: 3.6, corridorM: 2.4, corridorNames: ['Corridor', 'Ward corridor'],
    bands: [[6, 6], [7, 7], [8, 8]], costFactor: 1.25, m2PerPerson: 10,
  },
  worship: {
    label: 'Church or mosque', family: 'institutional', blurb: 'A main hall with a foyer, offices and toilets.',
    storeys: st(1, 2, 1),
    units: unit('Seats', 'seats', 100, 3000, 50, 500, false),
    features: [], storeyHeightM: 6, corridorM: 2.4, corridorNames: ['Foyer', 'Gallery'],
    bands: [[6, 18], [6, 22], [7, 26], [5, 11]], costFactor: 0.9, m2PerPerson: 1,
  },
};

export const BUILDING_TYPE_KEYS = Object.keys(BUILDING_TYPES) as BuildingType[];

export const isBuildingType = (t: unknown): t is BuildingType => typeof t === 'string' && Object.hasOwn(BUILDING_TYPES, t);

export const isHouse = (t: BuildingType) => t === 'bungalow' || t === 'duplex';

/** A lift from five storeys, sooner for hotels and clinics, or when asked for. */
export function needsLift(type: BuildingType, storeys: number, features: readonly FeatureKey[]): boolean {
  if (storeys < 2) return false;
  if (features.includes('lift')) return true;
  if (type === 'clinic') return storeys >= 2;
  if (type === 'hotel') return storeys >= 3;
  return storeys >= 5 && type !== 'duplex' && type !== 'terrace';
}

/** A second protected stair from five storeys, so there are two ways out of every floor. */
export const needsTwoStairs = (type: BuildingType, storeys: number) => storeys >= 5 && !isHouse(type) && type !== 'terrace';

/** Parking a typical planning office would ask for ([proposed] rule of thumb). */
export function suggestedParking(type: BuildingType, storeys: number, units: number): number {
  const s = Math.max(1, storeys); const seats = Math.ceil(units / 10);
  const n: Record<BuildingType, number> = {
    bungalow: 2, duplex: 2, terrace: units, apartments: units * s, shops: Math.ceil((units * s) / 2), office: units * s * 3,
    'mixed-use': units + Math.max(2, Math.round(units / 2)) * (s - 1), warehouse: 4, hotel: Math.ceil((units * Math.max(1, s - 1)) / 3),
    'event-hall': seats, school: units * s, clinic: units * s, worship: seats,
  };
  return Math.min(60, Math.max(0, n[type]));
}
