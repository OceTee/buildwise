/**
 * AI-first build flow: plot → brief → generated designs → 3D geometry → bill of materials.
 *
 * Everything here is pure and deterministic so it runs in the browser (live 3D as the user types) and on the
 * server (sourcing, saved projects) with identical results. Units are metres. Plan coordinates: x runs along the
 * plot frontage (left to right seen from the street), y runs from the front boundary (y = 0) to the rear.
 *
 * Generated designs are CONCEPT designs. They are checked against the planning and building rules an architect
 * checks first (setbacks, coverage, room sizes, light and ventilation, circulation, stairs), but they are not
 * stamped construction drawings; the user is always told so and offered an architect.
 *
 * All rule values live in DesignConfig, which belongs to the market pack. The defaults below are [Proposed]
 * placeholders until a market's code (for Nigeria, the National Building Code and state planning rules) is
 * confirmed by a registered architect.
 */

import {
  BUILDING_TYPES, FEATURES, isBuildingType, isHouse, needsLift, needsTwoStairs,
  type BuildingType, type BuildingTypeInfo, type FeatureKey,
} from './building';
import { cladAreas } from './finishes';
import { courtsOf, courtsOfDesign } from './courts';
import { bends, bentArea, blockArea, groundBox, groundRects, roomArea, shapeOf, stretchAt, trueArea, trueLength, truePerimeter, trueWidth, type Shape } from './shape';
import { flatFrontM } from './flats';
import { doorBetween, linkProblems } from './links';
import { buildabilityChecks } from './buildability-check';
import { bval } from './buildability';
import { PARKING_POSITIONS, layoutParking, parkingDepthFor, type ParkingLayout, type ParkingPosition } from './parking';
import { courtPlan } from './wings';
import { CELLS, INSTITUTIONAL, prisonHall, reliefFor } from './institutional';
import { edgeOnStrip, hallEdges, stairOpenings, stairRun } from './stairs';
import { affinity, planningAnalysis } from './adjacency';
import { HOME_ROOMS, askedRooms, cleanCounts, gardenRooms, outdoorSteps, roomCount, type HomeRoomKey, type RoomCounts } from './home-rooms';
import { plural, r1, round } from './num';

// ---------------------------------------------------------------- configuration

export type RoomKind =
  | 'living' | 'dining' | 'kitchen' | 'living-kitchen' | 'lounge'
  | 'master' | 'bedroom' | 'study'
  | 'bathroom' | 'ensuite' | 'wc' | 'store'
  | 'stair' | 'corridor'
  // home extras
  | 'gym' | 'gaming' | 'cinema' | 'laundry' | 'prayer'
  // shared by larger buildings
  | 'lobby' | 'lift' | 'toilets' | 'plant' | 'office' | 'open-office' | 'meeting'
  // commercial, hospitality and institutional
  | 'shop' | 'flat' | 'guest-room' | 'restaurant' | 'hall' | 'stage' | 'classroom' | 'library' | 'lab' | 'consult' | 'ward'
  | 'warehouse' | 'loading';

/** Rooms people spend time in: they need daylight and air (and take spare length when a band is laid out). */
export const HABITABLE: ReadonlySet<RoomKind> = new Set([
  'living', 'dining', 'kitchen', 'living-kitchen', 'lounge', 'master', 'bedroom', 'study', 'gym', 'gaming', 'prayer',
  'office', 'open-office', 'meeting', 'shop', 'flat', 'guest-room', 'restaurant', 'classroom', 'library', 'lab', 'consult', 'ward',
]);
export const WET: ReadonlySet<RoomKind> = new Set(['bathroom', 'ensuite', 'wc', 'toilets']);
/** Kinds without a size rule: circulation and the lift shaft. */
type Unruled = 'corridor' | 'stair' | 'lift';
export type RuledKind = Exclude<RoomKind, Unruled>;

export interface RoomRule { targetM2: number; minM2: number; minDimM: number }

export interface DesignConfig {
  /** The front door goes on the side wall of the entrance hall where it has one (a recipe knob, see patterns.ts). */
  entrySide?: boolean;
  setbacksM: { front: number; side: number; rear: number };
  maxCoveragePct: number;
  /** Longest hall or lobby (1.6 m wide or more) allowed in a home, m: houses are planned round halls, not corridors. */
  maxHouseHallM: number;
  /** Set while a design is sized to a chosen area: how much longer its rooms run than usual. */
  sizeScale?: number;
  /** How much longer a hall may be when a stair opens off it (the stair's foot or head takes part of it). */
  stairHallExtraM: number;
  /** Longest narrow passage (under 1.6 m wide) allowed in a home, m. */
  maxHousePassageM: number;
  /** Longest glazed gallery (a hall that is a wing of its own, with garden or a court along it). */
  maxGalleryM: number;
  storeyHeightM: number;
  minCeilingM: number;
  slabM: number;
  wallM: { external: number; internal: number };
  rooms: Record<RuledKind, RoomRule>;
  corridorM: number;
  minCorridorM: number;
  /** Minimum depth of a room band, so rooms are never strips. */
  minBandM: number;
  doorM: { entrance: number; internal: number; wet: number; external: number };
  minDoorM: number;
  doorHeightM: number;
  window: { heightM: number; sillM: number; wetWidthM: number; wetHeightM: number; wetSillM: number };
  minWindowPctOfFloor: number;
  /** `foldedM` is the width of a stair folded back on itself, for plans where the hall meets it at one end only. */
  stair: { widthM: number; minRunM: number; minWidthM: number; foldedM: number };
  parking: { widthM: number; depthM: number };
  roof: { pitchDeg: number; overhangM: number; parapetM: number; /** Parapet that hides a concealed pitched roof. */ hiddenParapetM: number };
  /** Boys' quarters: a detached room and shower at the back of the plot, kept clear of the house. */
  outbuilding: { gapM: number; roomW: number; roomD: number; showerW: number };
  /** The market's climate in a sentence, for the architect's review. */
  climate: string;
  materials: MaterialFactors;
}

export interface MaterialFactors {
  block: { faceLengthM: number; faceHeightM: number; wastePct: number; external: string; internal: string };
  mortarM3PerBlock: { external: number; internal: number };
  mortarMix: number;          // 1 : n cement : sand
  plasterMix: number;
  plasterM: number;
  concreteMix: [number, number, number];
  dryFactor: { concrete: number; mortar: number };
  cementKgPerM3: number;
  bagKg: number;
  sandTPerM3: number;
  graniteTPerM3: number;
  foundation: { widthM: number; depthM: number; excavationM: number; coursesBelowDpc: number };
  hardcoreM: number;
  rebarKgPerM3: { slab: number; stair: number };
  ringBeamM: number;
  columnSpacingM: number;
  bar: { lengthM: number; y12KgPerM: number; r8KgPerM: number; wastePct: number };
  timber: { pieceLengthM: number; rafterSpacingM: number; purlinSpacingM: number };
  tile: { wastePct: number; adhesiveM2PerBag: number; wetWallHeightM: number };
  paint: { m2PerLitre: { internal: number; external: number }; coats: number; bucketLitres: number };
}

/** [Proposed] defaults. Real values come from the market's building code, confirmed by a registered architect. */
export const DEFAULT_DESIGN_CONFIG: DesignConfig = {
  setbacksM: { front: 3, side: 1.5, rear: 1.5 },
  maxCoveragePct: 60,
  maxHouseHallM: 7,
  stairHallExtraM: 0.8,
  maxHousePassageM: 4.5,
  maxGalleryM: 14,
  storeyHeightM: 3.0,
  minCeilingM: 2.7,
  slabM: 0.15,
  wallM: { external: 0.225, internal: 0.15 },
  rooms: {
    living: { targetM2: 20, minM2: 13, minDimM: 3.0 },
    dining: { targetM2: 10, minM2: 7, minDimM: 2.4 },
    kitchen: { targetM2: 10, minM2: 6.5, minDimM: 2.1 },
    'living-kitchen': { targetM2: 32, minM2: 20, minDimM: 3.0 },
    lounge: { targetM2: 12, minM2: 7, minDimM: 2.4 },
    master: { targetM2: 15, minM2: 11, minDimM: 3.0 },
    bedroom: { targetM2: 11, minM2: 8, minDimM: 2.7 },
    study: { targetM2: 8, minM2: 6, minDimM: 2.1 },
    bathroom: { targetM2: 4.2, minM2: 3, minDimM: 1.5 },
    ensuite: { targetM2: 3.6, minM2: 2.8, minDimM: 1.5 },
    wc: { targetM2: 1.8, minM2: 1.2, minDimM: 1.0 },
    store: { targetM2: 2.5, minM2: 1.5, minDimM: 1.0 },
    gym: { targetM2: 14, minM2: 9, minDimM: 2.7 },
    gaming: { targetM2: 14, minM2: 9, minDimM: 2.7 },
    cinema: { targetM2: 18, minM2: 12, minDimM: 3.0 },
    laundry: { targetM2: 5, minM2: 3.5, minDimM: 1.8 },
    prayer: { targetM2: 8, minM2: 5, minDimM: 2.1 },
    lobby: { targetM2: 24, minM2: 4, minDimM: 1.8 },
    toilets: { targetM2: 12, minM2: 5, minDimM: 1.8 },
    plant: { targetM2: 8, minM2: 4, minDimM: 1.8 },
    office: { targetM2: 12, minM2: 7, minDimM: 2.4 },
    'open-office': { targetM2: 90, minM2: 25, minDimM: 4.0 },
    meeting: { targetM2: 18, minM2: 10, minDimM: 3.0 },
    shop: { targetM2: 20, minM2: 10, minDimM: 2.7 },
    flat: { targetM2: 70, minM2: 30, minDimM: 4.5 },
    'guest-room': { targetM2: 24, minM2: 16, minDimM: 3.2 },
    restaurant: { targetM2: 60, minM2: 25, minDimM: 4.0 },
    hall: { targetM2: 300, minM2: 60, minDimM: 8.0 },
    stage: { targetM2: 40, minM2: 15, minDimM: 3.0 },
    classroom: { targetM2: 56, minM2: 40, minDimM: 6.0 },
    library: { targetM2: 50, minM2: 25, minDimM: 4.0 },
    lab: { targetM2: 56, minM2: 30, minDimM: 5.0 },
    consult: { targetM2: 14, minM2: 9, minDimM: 3.0 },
    ward: { targetM2: 30, minM2: 16, minDimM: 3.6 },
    warehouse: { targetM2: 400, minM2: 60, minDimM: 8.0 },
    loading: { targetM2: 30, minM2: 15, minDimM: 4.0 },
  },
  corridorM: 1.2,
  minCorridorM: 1.0,
  minBandM: 3.6,
  doorM: { entrance: 1.2, internal: 0.9, wet: 0.8, external: 0.9 },
  minDoorM: 0.75,
  doorHeightM: 2.1,
  window: { heightM: 1.2, sillM: 0.9, wetWidthM: 0.6, wetHeightM: 0.6, wetSillM: 1.5 },
  minWindowPctOfFloor: 10,
  stair: { widthM: 1.2, minRunM: 4.2, minWidthM: 0.9, foldedM: 2.0 },
  parking: { widthM: 3.0, depthM: 5.5 },
  roof: { pitchDeg: 25, overhangM: 0.6, parapetM: 0.9, hiddenParapetM: 1.2 },
  outbuilding: { gapM: 3, roomW: 3.3, roomD: 3.6, showerW: 1.5 },
  climate: 'Hot and humid tropical (West Africa): strong sun, two rainy seasons with heavy storms, and still air indoors without cross-ventilation.',
  materials: {
    block: { faceLengthM: 0.45, faceHeightM: 0.225, wastePct: 5, external: '9 inch', internal: '6 inch' },
    mortarM3PerBlock: { external: 0.0022, internal: 0.0015 },
    mortarMix: 6,
    plasterMix: 4,
    plasterM: 0.015,
    concreteMix: [1, 2, 4],
    dryFactor: { concrete: 1.54, mortar: 1.33 },
    cementKgPerM3: 1440,
    bagKg: 50,
    sandTPerM3: 1.6,
    graniteTPerM3: 1.5,
    foundation: { widthM: 0.675, depthM: 0.225, excavationM: 0.9, coursesBelowDpc: 3 },
    hardcoreM: 0.3,
    rebarKgPerM3: { slab: 90, stair: 80 },
    ringBeamM: 0.225,
    columnSpacingM: 3.6,
    bar: { lengthM: 12, y12KgPerM: 0.888, r8KgPerM: 0.395, wastePct: 5 },
    timber: { pieceLengthM: 3.6, rafterSpacingM: 0.6, purlinSpacingM: 0.9 },
    tile: { wastePct: 10, adhesiveM2PerBag: 4, wetWallHeightM: 1.8 },
    paint: { m2PerLitre: { internal: 10, external: 8 }, coats: 2, bucketLitres: 20 },
  },
};

// ---------------------------------------------------------------- inputs

export interface Plot { widthM: number; depthM: number }

export interface DesignBrief {
  /** What is being built. Bungalows and duplexes are designed room by room; the rest from their own programme. */
  type: BuildingType;
  /** 1 for a bungalow, up to 10 for the tallest types (see BUILDING_TYPES). */
  storeys: number;
  /** The number that sizes non-house buildings: flats per floor, guest rooms per floor, seats… (0 for houses). */
  units: number;
  /** Optional rooms and services (gym, cinema, conference room, lift…), limited to what the type offers. */
  features: FeatureKey[];
  bedrooms: number;            // 1–6, including the master (per home or flat for terraces and flats)
  bathrooms: number;           // shared bathrooms, besides the master's ensuite
  ensuite: boolean;
  /** Every bedroom has its own bathroom (houses), not only the master. */
  allEnsuite: boolean;
  kitchen: 'open' | 'closed';
  /** They asked for a kitchen behind its own walls: otherwise it and its store open to the living space beside it. */
  kitchenWalls?: boolean;
  study: boolean;
  guestWc: boolean;
  store: boolean;
  /** Cars to park, from none upwards (a home 20 at most, other buildings 500): see `parking.ts`. */
  parking: number;
  /** Where the cars go (brief 5.9); omitted means Kọ́léNest decides. */
  parkingPosition?: ParkingPosition;
  style: 'modern' | 'classic' | 'tropical';
  roof: RoofKind;
  roofFinish: RoofFinish;
  /** 'auto' follows the style. */
  roofColour: RoofColour;
  /** Degrees, 10–45. Shed and butterfly roofs stay shallow; a concealed roof is kept below its parapet. */
  roofPitch: number;
  /** A detached boys' quarters (staff or guest room with its own shower) at the back of the plot. */
  bq: boolean;
  /** How many of a room when more than one is wanted (`home-rooms.ts`). */
  counts?: RoomCounts;
  /** How many of the extra rooms stand in a garden building: set by the designer when the house is full. */
  garden?: number;
  /** Where on the land the person put the building, and how big (plan metres; parking and garden take the rest). */
  site?: Rect;
  /**
   * How large the rooms are against their usual sizes (0.7–1.8): the same layout grown or shrunk (brief 5.8). Set by a
   * floor-area range, by "keep this layout, change the size", or by the fallback ladder (smaller rooms to fit).
   */
  roomScale?: number;
  /** The floor area the person wants, m², as a range (a single number is about ±10% of it). */
  areaM2?: [number, number];
  /**
   * The part of the land the building may stand on (brief 4.1): a polygon in plan metres, any shape. A boundary, never
   * the building's outline: the layout keeps its own footprint inside it. Omitted means the whole buildable area.
   */
  region?: [number, number][];
}

export const DEFAULT_BRIEF: DesignBrief = {
  type: 'bungalow', storeys: 1, units: 0, features: [], bedrooms: 3, bathrooms: 1, ensuite: true, allEnsuite: false, kitchen: 'closed', study: false, guestWc: true, store: true,
  parking: 1, style: 'modern', roof: 'hip', roofFinish: 'aluminium', roofColour: 'auto', roofPitch: 25, bq: false,
};

/** Where a person's brief starts: every bedroom has its own toilet unless they say otherwise (its wardrobe comes with the room). */
export const STARTING_BRIEF: Partial<DesignBrief> = { allEnsuite: true };

// ---------------------------------------------------------------- roof choices

export type RoofKind = 'gable' | 'hip' | 'flat' | 'shed' | 'butterfly' | 'dutch' | 'mansard' | 'hidden';
export type RoofFinish = 'aluminium' | 'stone-coated' | 'concrete-tile' | 'standing-seam';
export type RoofColour = 'auto' | 'charcoal' | 'brick-red' | 'terracotta' | 'forest-green' | 'ocean-blue' | 'coffee-brown' | 'silver';

export const ROOF_OPTIONS: Record<RoofKind, { label: string; blurb: string }> = {
  hip: { label: 'Hip', blurb: 'Slopes on all four sides. Strong in wind and the most common choice for bungalows.' },
  gable: { label: 'Gable', blurb: 'Two slopes with triangular end walls. Simple and economical to build.' },
  dutch: { label: 'Dutch gable', blurb: 'A hip roof with a small gable at the top of each end: more character and a vent for the roof space.' },
  mansard: { label: 'Mansard', blurb: 'Steep lower slopes and a gentle top: a classic, grand look with room in the roof.' },
  shed: { label: 'Shed (mono-pitch)', blurb: 'One shallow slope: modern and minimal, with tall windows on the high side.' },
  butterfly: { label: 'Butterfly', blurb: 'Two slopes falling to a central valley that collects rainwater. Striking and contemporary.' },
  hidden: { label: 'Concealed (parapet)', blurb: 'A low pitched roof hidden behind parapet walls: a clean, boxy modern facade without a flat roof slab.' },
  flat: { label: 'Flat with parapet', blurb: 'A concrete roof slab with parapets. Usable as a roof terrace, but needs good waterproofing.' },
};

export const ROOF_FINISHES: Record<RoofFinish, { label: string; name: string; unit: 'm²' | 'piece'; m2PerPiece?: number; battenM: number; shop: { category?: string; q: string } }> = {
  aluminium: { label: 'Long-span aluminium', name: 'Long-span aluminium roofing sheets (0.55 mm)', unit: 'm²', battenM: 0.9, shop: { category: 'roofing', q: 'long span aluminium' } },
  'stone-coated': { label: 'Stone-coated steel tiles', name: 'Stone-coated steel roof tiles', unit: 'piece', m2PerPiece: 0.46, battenM: 0.37, shop: { category: 'roofing', q: 'stone coated' } },
  'concrete-tile': { label: 'Concrete tiles', name: 'Concrete roof tiles', unit: 'piece', m2PerPiece: 0.095, battenM: 0.34, shop: { category: 'roofing', q: 'roof tiles' } },
  'standing-seam': { label: 'Standing-seam metal', name: 'Standing-seam metal roofing', unit: 'm²', battenM: 0.9, shop: { category: 'roofing', q: 'standing seam' } },
};

export const ROOF_COLOURS: Record<Exclude<RoofColour, 'auto'>, { label: string; hex: string }> = {
  charcoal: { label: 'Charcoal', hex: '#3f3f46' },
  'brick-red': { label: 'Brick red', hex: '#9a3b1f' },
  terracotta: { label: 'Terracotta', hex: '#c2622d' },
  'forest-green': { label: 'Forest green', hex: '#3f6b4f' },
  'ocean-blue': { label: 'Ocean blue', hex: '#2f5d8a' },
  'coffee-brown': { label: 'Coffee brown', hex: '#5b3a29' },
  silver: { label: 'Silver', hex: '#a8adb3' },
};
const STYLE_COLOUR: Record<DesignBrief['style'], Exclude<RoofColour, 'auto'>> = { modern: 'charcoal', classic: 'brick-red', tropical: 'forest-green' };

/** The roof colour to draw: the chosen one, or the style's. */
export function roofHex(b: Pick<DesignBrief, 'roofColour' | 'style'>): string {
  return ROOF_COLOURS[b.roofColour === 'auto' || !ROOF_COLOURS[b.roofColour as Exclude<RoofColour, 'auto'>] ? STYLE_COLOUR[b.style] : (b.roofColour as Exclude<RoofColour, 'auto'>)].hex;
}

export const FT = 0.3048;

/** Accepts sizes like "50x100 ft", "15 by 30 m", "60 × 120"; feet when stated, else metres unless the numbers only make sense as feet. */
export function parsePlotSize(text: string): Plot | null {
  const m = text.toLowerCase().match(/(\d+(?:\.\d+)?)\s*(ft|feet|foot|'|m|metres?|meters?)?\s*(?:x|×|by|\*)\s*(\d+(?:\.\d+)?)\s*(ft|feet|foot|'|m|metres?|meters?)?/);
  if (!m) return null;
  const a = Number(m[1]); const b = Number(m[3]);
  const unit = m[4] ?? m[2];
  const feet = unit ? /^(ft|feet|foot|')$/.test(unit) : Math.max(a, b) > 60; // a 50×100 plot is feet; 15×30 is metres
  const k = feet ? FT : 1;
  const plot = { widthM: round(Math.min(a, b) * k, 2), depthM: round(Math.max(a, b) * k, 2) };
  return validPlot(plot) ? plot : null;
}

export function validPlot(p: Plot): boolean {
  return Number.isFinite(p.widthM) && Number.isFinite(p.depthM) && p.widthM >= 6 && p.depthM >= 6 && p.widthM <= 500 && p.depthM <= 500;
}

/**
 * Shared bathrooms a home should have: one for every two or three bedrooms without their own, and in a storeyed home
 * with a bedroom downstairs (four bedrooms or more) one on each floor. None when every bedroom has its own.
 */
export function suggestedBathrooms(bedrooms: number, storeys: number, ensuite: boolean, allEnsuite = false): number {
  const own = allEnsuite ? bedrooms : ensuite ? 1 : 0;
  const sharing = Math.max(0, bedrooms - own);
  if (!sharing) return 0;
  return Math.min(4, Math.max(Math.ceil(sharing / 3), storeys > 1 && bedrooms >= 4 ? 2 : 1));
}
/** Never fewer than this: a bedroom without its own bathroom always has one to use. */
const leastBathrooms = (bedrooms: number, ensuite: boolean, allEnsuite: boolean) => (bedrooms - (allEnsuite ? bedrooms : ensuite ? 1 : 0) > 0 ? 1 : 0);

export function normaliseBrief(b: Partial<DesignBrief>): DesignBrief {
  const x = { ...DEFAULT_BRIEF, ...b };
  // Older briefs have no type: two storeys meant a duplex. A house asked for on another number of floors switches.
  let type: BuildingType = isBuildingType(x.type) ? x.type : Number(x.storeys) >= 2 ? 'duplex' : 'bungalow';
  if (type === 'bungalow' && Number(x.storeys) >= 2) type = 'duplex';
  if (type === 'duplex' && Number(x.storeys) === 1 && b.type !== 'duplex') type = 'bungalow';
  const info = BUILDING_TYPES[type];
  const units = info.units ? Math.round(clampInt(b.units ?? info.units.default, info.units.min, info.units.max) / info.units.step) * info.units.step : 0;
  const offered = new Set(info.features);
  const features = [...new Set(Array.isArray(x.features) ? x.features : [])].filter((f): f is FeatureKey => Object.hasOwn(FEATURES, f) && offered.has(f as FeatureKey));
  const house = isHouse(type);
  const storeys = clampInt(x.storeys, info.storeys.min, info.storeys.max);
  const bedrooms = info.bedrooms ? clampInt(x.bedrooms, info.bedrooms.min, info.bedrooms.max) : clampInt(x.bedrooms, 1, 6);
  // A flat may have several studies; its other rooms come with its size.
  const counts = house ? cleanCounts(x.counts) : info.bedrooms && Number(x.counts?.study) > 1 ? { study: Math.min(2, Math.round(Number(x.counts!.study))) } : {};
  const allEnsuite = !!x.allEnsuite;
  const ensuite = !!x.ensuite || allEnsuite;
  return {
    type,
    storeys,
    units,
    features,
    bedrooms,
    // Not chosen: as many as the bedrooms need. Chosen: never so few that a bedroom has none to use.
    bathrooms: house && b.bathrooms === undefined ? suggestedBathrooms(bedrooms, storeys, ensuite, allEnsuite)
      : Math.max(house ? leastBathrooms(bedrooms, ensuite, allEnsuite) : 0, clampInt(x.bathrooms ?? 1, 0, 4)),
    ensuite, allEnsuite,
    kitchen: x.kitchen === 'open' ? 'open' : 'closed',
    ...(x.kitchenWalls && x.kitchen !== 'open' ? { kitchenWalls: true } : {}),
    study: !!x.study, guestWc: !!x.guestWc, store: !!x.store,
    parking: clampInt(x.parking, 0, house ? 20 : 500),
    ...(x.parkingPosition && x.parkingPosition !== 'auto' && PARKING_POSITIONS.some((p) => p.key === x.parkingPosition) ? { parkingPosition: x.parkingPosition } : {}),
    style: (['modern', 'classic', 'tropical'] as const).includes(x.style) ? x.style : 'modern',
    roof: Object.hasOwn(ROOF_OPTIONS, x.roof) ? x.roof : 'hip',
    roofFinish: Object.hasOwn(ROOF_FINISHES, x.roofFinish) ? x.roofFinish : 'aluminium',
    roofColour: x.roofColour === 'auto' || Object.hasOwn(ROOF_COLOURS, x.roofColour) ? x.roofColour : 'auto',
    roofPitch: clampInt(x.roofPitch, 10, 45),
    ...(Number.isFinite(x.roomScale) && Math.abs(Number(x.roomScale) - 1) >= 0.02 ? { roomScale: Math.round(Math.min(1.8, Math.max(0.7, Number(x.roomScale))) * 100) / 100 } : {}),
    ...(Array.isArray(x.region) && x.region.length >= 3 && x.region.length <= 40 && x.region.every((p: unknown) => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(v)))
      ? { region: (x.region as [number, number][]).map(([px, py]) => [Math.round(px * 100) / 100, Math.round(py * 100) / 100] as [number, number]) } : {}),
    ...(Array.isArray(x.areaM2) && x.areaM2.length === 2 && x.areaM2.every((v: unknown) => Number.isFinite(v) && Number(v) > 0)
      ? { areaM2: [Math.round(Math.min(Number(x.areaM2[0]), Number(x.areaM2[1]))), Math.round(Math.max(Number(x.areaM2[0]), Number(x.areaM2[1])))] as [number, number] } : {}),
    bq: house && !!x.bq,
    ...(Object.keys(counts).length ? { counts } : {}),
    ...(house && Number(x.garden) >= 1 ? { garden: clampInt(x.garden, 1, 12) } : {}),
    ...(validSite(x.site) ? { site: { x: round(x.site.x, 2), y: round(x.site.y, 2), w: round(x.site.w, 2), d: round(x.site.d, 2) } } : {}),
  };
}

const validSite = (s: unknown): s is Rect => !!s && typeof s === 'object' && ['x', 'y', 'w', 'd'].every((k) => Number.isFinite((s as Record<string, number>)[k])) && (s as Rect).w >= 4 && (s as Rect).d >= 4 && (s as Rect).x >= 0 && (s as Rect).y >= 0 && (s as Rect).x + (s as Rect).w <= 200 && (s as Rect).y + (s as Rect).d <= 200;

/** The type's details, for a brief. */
export const typeOf = (b: Pick<DesignBrief, 'type'>): BuildingTypeInfo => BUILDING_TYPES[b.type] ?? BUILDING_TYPES.bungalow;

// ---------------------------------------------------------------- outputs

export interface Rect { x: number; y: number; w: number; d: number }
export interface Room extends Rect {
  id: string; kind: RoomKind; name: string; storey: number; /** The block (wing or outbuilding) it is in. */ block: string;
  /** How generously it is glazed: standard windows, large windows, or floor-to-ceiling glass to a garden or view. */
  glazing?: Glazing;
}
export type Glazing = 'standard' | 'large' | 'full-height';

// ---------------------------------------------------------------- architecture beyond the rooms

/**
 * What makes a building more than boxes: porches and verandas (roofed outdoor rooms on columns), balconies
 * (cantilevered slabs with a rail), canopies (thin projecting roofs over doors), pergolas (open timber or steel
 * frames), screens (louvre panels), feature walls (cladding on part of a facade) and planters. Each is a rectangle in
 * plan metres; `storey` is the floor it sits on (a balcony on storey 1 projects from the first floor).
 */
export type ElementKind = 'porch' | 'veranda' | 'balcony' | 'canopy' | 'pergola' | 'screen' | 'feature-wall' | 'planter';
export type MaterialKey =
  | 'render-white' | 'render-cream' | 'render-sand' | 'render-grey' | 'render-charcoal'
  | 'stone' | 'brick' | 'timber' | 'concrete' | 'metal-dark' | 'tile-terracotta';
export interface ArchElement {
  id: string; kind: ElementKind; storey: number; x: number; y: number; w: number; d: number;
  /** Height for screens, feature walls, pergolas and planters (m); porches and verandas take the storey height. */
  heightM?: number;
  material?: MaterialKey;
  label?: string;
}
/** The materials of a block's facades: main walls, the base (plinth), and an accent for details and features. */
export interface BlockFinish { block: string; walls: MaterialKey; base?: MaterialKey; accent?: MaterialKey }
export const MATERIALS: Record<MaterialKey, { label: string; hex: string }> = {
  'render-white': { label: 'White render', hex: '#f3f0e8' },
  'render-cream': { label: 'Cream render', hex: '#ece0c4' },
  'render-sand': { label: 'Sand render', hex: '#d8c7a6' },
  'render-grey': { label: 'Grey render', hex: '#b9b6b0' },
  'render-charcoal': { label: 'Charcoal render', hex: '#45444a' },
  stone: { label: 'Natural stone cladding', hex: '#a8977a' },
  brick: { label: 'Facing brick', hex: '#9a4f34' },
  timber: { label: 'Timber cladding', hex: '#8a5a37' },
  concrete: { label: 'Fair-faced concrete', hex: '#9c9b96' },
  'metal-dark': { label: 'Dark metal', hex: '#2f3033' },
  'tile-terracotta': { label: 'Terracotta tiles', hex: '#c2622d' },
};

/**
 * A rectangular mass of the building: the house is one or more wings (an L-plan is two), all with the house's
 * number of storeys; an outbuilding such as a boys' quarters is a separate single-storey block.
 */
export interface Block extends Rect { id: string; name: string; kind: 'house' | 'outbuilding'; storeys: number; ridge: 'x' | 'y' }

/** The architect's reading of a design: what works, what to watch, and a score used to rank the options. */
export interface ArchitectReview {
  score: number;
  highlights: string[];
  considerations: string[];
  /** Who wrote the notes: the built-in engine, or the AI architect when one is connected. */
  source: 'engine' | 'ai';
}

/** A wall run on a plan line: horizontal walls lie on y = at (from..to along x), vertical walls on x = at. */
export interface Wall { id: string; storey: number; dir: 'h' | 'v'; at: number; from: number; to: number; thickness: number; external: boolean }
export type PassageStyle = 'arch' | 'double' | 'open';
export interface Opening {
  id: string; storey: number; kind: 'door' | 'window'; dir: 'h' | 'v'; at: number; from: number; to: number;
  sillM: number; headM: number; external: boolean; roomId: string; label: string;
  /** Passage shape for a walkable opening. Omitted for a single door or window. */
  passage?: PassageStyle;
  archRiseM?: number;
}
export interface Roof { kind: RoofKind; pitchDeg: number; overhangM: number; parapetM: number; ridge: 'x' | 'y'; finish: RoofFinish; colour: string }

export type DesignCheckStatus = 'pass' | 'warn' | 'fail';
export interface DesignCheck { code: string; label: string; status: DesignCheckStatus; detail: string }

export interface DesignPlanning { zones: string; arrival: string; relationships: string[]; flow: string }

export interface Design {
  id: string;
  name: string;
  summary: string;
  plot: Plot;
  brief: DesignBrief;
  /** Layout family: rooms off a central hallway, an L-plan with a bedroom wing, and so on. */
  typology: 'l-plan' | 'hub' | 'core' | 'wings' | 'row' | 'ai';
  /** One sentence on the layout idea (the summary adds the numbers). */
  blurb: string;
  /** How many of the person's own edits are applied (0 for a generated design). */
  edits: number;
  /** The whole house was made larger by this factor (halls may be as much longer). */
  grown?: number;
  /** Not on right angles, or not on one level: how the plan lies on the ground (see `shape.ts`). */
  shape?: Shape;
  envelope: Rect;
  /** Bounding box of the house (not the outbuildings). For areas use `blocks` and `metrics`. */
  footprint: Rect;
  blocks: Block[];
  parking: Rect[];
  /** Aisles of a car park (more than a row of cars), and how many of the bays are accessible ones. */
  parkingAisles?: Rect[];
  parkingAccessible?: number;
  storeys: number;
  storeyHeightM: number;
  slabM: number;
  rooms: Room[];
  walls: Wall[];
  openings: Opening[];
  roof: Roof;
  metrics: { footprintM2: number; grossFloorM2: number; coveragePct: number; plotM2: number };
  checks: DesignCheck[];
  review: ArchitectReview;
  /** The AI architect's concept, when it reviewed this design (else use conceptFor). */
  concept?: DesignConcept;
  /** How the architect planned it before drawing (AI designs): zones, arrival, the key relationships, daily flow. */
  planning?: DesignPlanning;
  /** Porches, balconies, canopies, screens and the like (see ArchElement). */
  elements: ArchElement[];
  /** Facade materials per block. */
  finishes: BlockFinish[];
}

export interface DesignResult { designs: Design[]; notes: string[] }

// ---------------------------------------------------------------- generator

interface Item {
  kind: RoomKind; name: string; target: number; min: number; minDim: number; fixedW?: number; withEnsuite?: boolean;
  /** Stays at the end of its band (an entrance hall or kitchen that must meet the neighbouring wing). */
  pinEnd?: boolean;
  /** A guest WC: in a deep band it keeps its window on the outside wall and is reached through a short lobby. */
  lobby?: boolean;
  /** A bedroom whose ensuite stands by the hall beside its doorway, so the room is short along the hall. */
  inboard?: boolean;
}

function item(cfg: DesignConfig, kind: RuledKind, name: string): Item {
  const r = cfg.rooms[kind];
  return { kind, name, target: r.targetM2, min: r.minM2, minDim: r.minDimM };
}

/** The room programme per storey and band (front = public side facing the street, rear = private side). */
function programme(cfg: DesignConfig, b: DesignBrief): { front: Item[]; rear: Item[] }[] {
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
function homeItem(cfg: DesignConfig, key: HomeRoomKey, name: string): Item {
  const h = HOME_ROOMS[key]; const it = item(cfg, h.kind as RuledKind, name);
  return { ...it, target: h.targetM2 ?? it.target, min: h.minM2 ?? it.min, minDim: h.minDimM ?? it.minDim };
}

function liftItem(): Item { return { kind: 'lift', name: 'Lift', target: 2.4 * 2.4, min: 0, minDim: 2.4, fixedW: 2.4 }; }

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
interface Filler { big: { kind: RuledKind; name: string } | null; small: { kind: RuledKind; name: string } | null }
const HOME_FILLER: Filler = { big: { kind: 'lounge', name: 'Family lounge' }, small: { kind: 'store', name: 'Linen store' } };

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
function programmeFor(cfg: DesignConfig, b: DesignBrief): Programme {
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

/** Best orders already worked out by `arrange`, by start neighbour and the kinds at the start, in the middle and at the end. */
const ARRANGED = new Map<string, number[]>();

/**
 * Every order of the free rooms, tried in the same sequence as a plain recursive permutation: the score of each is the
 * affinity of every neighbouring pair (and of the room beyond the start), +1 for a kitchen on a corner, less 0.01 per
 * place a room moves from its planned position. Pair sums are carried along the prefix, adding the same terms in the
 * same order as scoring each order from scratch, so ties and floating point resolve exactly as before. Returns the
 * free rooms' indices in the best order (the first found among equals).
 */
function bestOrder(startKinds: RoomKind[], freeKinds: RoomKind[], endKinds: RoomKind[], startNeighbour: RoomKind | undefined, planned: number[]): number[] {
  const n = freeKinds.length;
  const all = [...startKinds, ...freeKinds, ...endKinds];
  const total = all.length;
  const aff = affinity;
  // Affinities between free rooms (by index), from the last start room to each free room, and from each to the first end room.
  const ff = freeKinds.map((a) => freeKinds.map((b) => aff(a, b)));
  const lastStart = startKinds.length ? startKinds[startKinds.length - 1]! : null;
  const fromStart = freeKinds.map((b) => (lastStart ? aff(lastStart, b) : 0));
  const toEnd = freeKinds.map((a) => (endKinds.length ? aff(a, endKinds[0]!) : 0));
  const firstNeighbour = (first: RoomKind) => (startNeighbour ? aff(startNeighbour, first) : 0);
  // The sum before any free room: the start neighbour against the first start room, then pairs within the start.
  let base = 0;
  if (startKinds.length) {
    base = firstNeighbour(startKinds[0]!);
    for (let i = 0; i + 1 < startKinds.length; i++) base += aff(startKinds[i]!, startKinds[i + 1]!);
  }
  const endPairs: number[] = [];
  for (let i = 0; i + 1 < endKinds.length; i++) endPairs.push(aff(endKinds[i]!, endKinds[i + 1]!));
  const kitchenAtStart = startKinds.indexOf('kitchen');
  const kitchenAtEnd = endKinds.indexOf('kitchen');
  const seq = new Array<number>(n);
  const used = new Array<boolean>(n).fill(false);
  const score = (pairs: number) => {
    let v = pairs;
    if (endKinds.length) v += toEnd[seq[n - 1]!]!;
    for (const p of endPairs) v += p;
    // The first kitchen in the whole band: a corner kitchen gets its own outside door.
    let k = kitchenAtStart;
    if (k < 0) { for (let i = 0; i < n; i++) if (freeKinds[seq[i]!] === 'kitchen') { k = startKinds.length + i; break; } }
    if (k < 0 && kitchenAtEnd >= 0) k = startKinds.length + n + kitchenAtEnd;
    if (k === 0 || k === total - 1) v += 1;
    for (let i = 0; i < n; i++) v -= 0.01 * Math.abs(i - planned[seq[i]!]!); // otherwise keep the planned order
    return v;
  };
  // The planned order is the first one tried, so it sets the bar exactly as scoring it up front would.
  let best: number[] = []; let bestV = -Infinity;
  const permute = (depth: number, v: number) => {
    if (depth === n) { const s = score(v); if (s > bestV + 1e-9) { best = seq.slice(); bestV = s; } return; }
    for (let i = 0; i < n; i++) {
      if (used[i]) continue;
      used[i] = true; seq[depth] = i;
      const next = depth === 0 ? (startKinds.length ? base + fromStart[i]! : firstNeighbour(freeKinds[i]!)) : v + ff[seq[depth - 1]!]![i]!;
      permute(depth + 1, next);
      used[i] = false;
    }
  };
  permute(0, 0);
  return best;
}

/**
 * Orders a band's rooms the way an architect plans them: each room beside the rooms it works with (kitchen, dining,
 * living in one line; a bathroom between bedrooms), never beside the rooms it fights (a toilet against the kitchen,
 * a cinema against a bedroom). The stair and lift keep their place at the start so they stack, an escape stair and
 * the master suite (its far corner, with two outside walls) keep the end; a kitchen likes a corner for its side door.
 */
function arrange(items: Item[], startNeighbour?: RoomKind): Item[] {
  const start: Item[] = []; const end: Item[] = []; const free: Item[] = [];
  items.forEach((it, i) => {
    if ((it.kind === 'stair' && it.name !== 'Escape stair' && i <= 1) || (it.kind === 'lift' && i <= 2)) start.push(it);
    else if ((it.kind === 'stair' && it.name === 'Escape stair') || it.withEnsuite || it.pinEnd) end.push(it);
    else free.push(it);
  });
  if (free.length < 2) return items;
  if (free.length <= 7) {
    // The best order depends only on the kinds of room and their planned positions, so it is worked out once per set.
    // A room's planned position is where it first appears (`indexOf`, as the score has always counted it).
    const planned = free.map((x) => free.indexOf(x));
    const key = `${startNeighbour ?? ''}|${start.map((x) => x.kind).join(',')}|${free.map((x) => x.kind).join(',')}|${end.map((x) => x.kind).join(',')}|${planned.join(',')}`;
    let order = ARRANGED.get(key);
    if (!order) {
      order = bestOrder(start.map((x) => x.kind), free.map((x) => x.kind), end.map((x) => x.kind), startNeighbour, planned);
      if (ARRANGED.size >= 4096) ARRANGED.clear();
      ARRANGED.set(key, order);
    }
    return [...start, ...order.map((i) => free[i]!), ...end];
  }
  const score = (seq: Item[]) => {
    const all = [...start, ...seq, ...end];
    // The room beyond the band's start (the living room an L-plan's bedroom wing opens off) counts as a neighbour.
    let v = startNeighbour && all[0] ? affinity(startNeighbour, all[0].kind) : 0;
    for (let i = 0; i + 1 < all.length; i++) v += affinity(all[i]!.kind, all[i + 1]!.kind);
    const k = all.findIndex((x) => x.kind === 'kitchen');
    if (k === 0 || k === all.length - 1) v += 1; // a corner kitchen gets its own outside door
    seq.forEach((x, i) => { v -= 0.01 * Math.abs(i - free.indexOf(x)); }); // otherwise keep the planned order
    return v;
  };
  let best = [...free]; let bestV = score(best);
  {
    // Many rooms (hotels, schools): improve by swapping pairs while it helps.
    for (let pass = 0, better = true; pass < 6 && better; pass++) {
      better = false;
      for (let i = 0; i < best.length; i++) for (let j = i + 1; j < best.length; j++) {
        if (best[i]!.kind === best[j]!.kind) continue;
        const t = [...best]; [t[i], t[j]] = [t[j]!, t[i]!];
        const v = score(t);
        if (v > bestV + 1e-9) { best = t; bestV = v; better = true; }
      }
    }
  }
  return [...start, ...best, ...end];
}

/** A rectangle in the layout's own frame: a runs along the bands, b across them (band, hallway, band). */
interface Local { a: number; b: number; la: number; lb: number }

/**
 * A home's guest WC or shared bathroom in a deep band: a compact room on the outside wall (its window) reached
 * through a short lobby off the hallway, instead of a narrow strip the full depth of the band.
 */
const WET_ROOM: Partial<Record<RoomKind, { w: number; d: number; lobby: string }>> = {
  wc: { w: 1.2, d: 1.8, lobby: 'WC lobby' },
  bathroom: { w: 1.6, d: 2.6, lobby: 'Bath lobby' },
};
const lobbied = (i: Item, D: number) => !!i.lobby && !!WET_ROOM[i.kind] && D - WET_ROOM[i.kind]!.d >= 1.2;
/** A store keeps this much depth by the hallway; the rest becomes a pantry or wardrobe for the room beside it. */
const STORE_DEPTH = 1.8;
const baseWidth = (i: Item, D: number) => i.fixedW ?? (lobbied(i, D) ? WET_ROOM[i.kind]!.w : Math.max(i.target / D, i.minDim, i.min / D));
/** A bedroom should be no more than 1.6 times as wide as it is long along its band: spare length goes there first. */
const BEDROOM_RATIO = 1.6;
const bandLength = (items: Item[], D: number) => items.reduce((s, i) => s + baseWidth(i, D), 0);

/** Lays one band out along a; spare length goes to habitable rooms (never to the stair). */
function layBand(itemsIn: Item[], band: Local, corridorSide: 'start' | 'end', cfg: DesignConfig, filler: Filler = HOME_FILLER): { item: Item; r: Local; ensuite?: Local }[] {
  const D = band.lb; const W = band.la;
  let items = itemsIn;
  const base = items.map((i) => baseWidth(i, D));
  let spare = Math.max(0, W - base.reduce((x, y) => x + y, 0));
  const widths = [...base];
  // A shallow bedroom across a deep band reads as a strip: it takes spare length first, up to a 1.6 : 1 proportion.
  items.forEach((i, k) => {
    if (spare <= 0.01 || i.fixedW || i.withEnsuite || (i.kind !== 'bedroom' && i.kind !== 'master')) return;
    const add = Math.min(spare, Math.max(0, D / BEDROOM_RATIO - widths[k]!));
    widths[k] = widths[k]! + add; spare -= add;
  });
  // Habitable rooms take the spare length, but never beyond twice their depth (no corridor-like rooms).
  for (let pass = 0; pass < 4 && spare > 0.01; pass++) {
    // A kitchen stays a working kitchen (about 1.4 times its target), not a hall-sized room.
    const cap = (i: Item) => (i.kind === 'living' || i.kind === 'living-kitchen' ? 2.4 * D
      : i.kind === 'kitchen' ? Math.max(i.minDim, (i.target * 1.4) / D)
        : 1.5 * (i.withEnsuite ? D - cfg.rooms.ensuite.minDimM : D));
    const open = items.map((i, k) => (!i.fixedW && HABITABLE.has(i.kind) && widths[k]! < cap(i) - 0.01 ? i.target : 0));
    const sum = open.reduce((x, y) => x + y, 0);
    if (!sum) break;
    let used = 0;
    widths.forEach((w, k) => { if (open[k]) { const add = Math.max(0, Math.min((open[k]! / sum) * spare, cap(items[k]!) - w)); widths[k] = w + add; used += add; } });
    spare -= used;
  }
  // Fillers never go after a stair at the end of a band, so the stair stays aligned between floors.
  const insertFiller = (it: Item, w: number) => {
    const last = items[items.length - 1];
    // ...nor after the master suite (it keeps its corner and outside walls) or a room pinned to the end.
    const at = last && (last.kind === 'stair' || last.pinEnd || last.withEnsuite) ? items.length - 1 : items.length;
    items = [...items.slice(0, at), it, ...items.slice(at)];
    widths.splice(at, 0, w);
  };
  // Leftover length becomes a useful room when it is big enough (a lounge in a home), else a store.
  const fits = (k: RuledKind) => spare >= Math.max(cfg.rooms[k].minDimM, cfg.rooms[k].minM2 / D);
  if (filler.big && fits(filler.big.kind)) {
    const r = cfg.rooms[filler.big.kind];
    insertFiller({ kind: filler.big.kind, name: filler.big.name, target: spare * D, min: r.minM2, minDim: r.minDimM }, spare);
    spare = 0;
  }
  if (filler.small && fits(filler.small.kind)) {
    const r = cfg.rooms[filler.small.kind];
    insertFiller({ kind: filler.small.kind, name: filler.small.name, target: spare * D, min: r.minM2, minDim: r.minDimM }, spare);
    spare = 0;
  }
  if (spare > 0.01) {
    // What is left goes to a living room or bedroom, not to a kitchen, store or toilet.
    const roomy = widths.findIndex((_, i) => !items[i]!.fixedW && HABITABLE.has(items[i]!.kind) && items[i]!.kind !== 'kitchen');
    const k = roomy >= 0 ? roomy : widths.findIndex((_, i) => !items[i]!.fixedW);
    if (k >= 0) widths[k] = widths[k]! + spare;
  }
  const out: { item: Item; r: Local; ensuite?: Local }[] = [];
  let a = band.a;
  items.forEach((it, k) => {
    const w = k === items.length - 1 && !it.fixedW ? round(band.a + W - a, 3) : round(widths[k]!, 3);
    // The room on each side of this slot, for annexes (a pantry off the kitchen, a wardrobe off a bedroom).
    const host = [items[k - 1], items[k + 1]].filter(Boolean).sort((p, q) => (q!.kind === 'kitchen' ? 1 : 0) - (p!.kind === 'kitchen' ? 1 : 0))
      .find((n) => n!.kind === 'kitchen' || n!.kind === 'bedroom' || n!.kind === 'master');
    if (lobbied(it, D)) {
      // Wet room on the outside wall (its window), lobby on the hallway side: two doors between it and the house.
      const wet = WET_ROOM[it.kind]!;
      const lobbyD = round(D - wet.d, 3);
      const near = corridorSide === 'start' ? band.b : round(band.b + wet.d, 3);
      const far = corridorSide === 'start' ? round(band.b + lobbyD, 3) : band.b;
      out.push({ item: { kind: 'corridor', name: wet.lobby, target: 0, min: 0, minDim: 1.2 }, r: { a, b: near, la: w, lb: lobbyD } });
      out.push({ item: it, r: { a, b: far, la: w, lb: wet.d } });
    } else if (it.kind === 'store' && !/pantry/i.test(it.name) && host && D - STORE_DEPTH >= 1.2 && w * (D - STORE_DEPTH) >= cfg.rooms.store.minM2) {
      // A short store off the hallway; behind it, on the outside wall, a pantry or wardrobe for the room next door.
      const annexD = round(D - STORE_DEPTH, 3);
      const near = corridorSide === 'start' ? band.b : round(band.b + annexD, 3);
      const far = corridorSide === 'start' ? round(band.b + STORE_DEPTH, 3) : band.b;
      out.push({ item: it, r: { a, b: near, la: w, lb: STORE_DEPTH } });
      out.push({ item: { kind: 'store', name: host.kind === 'kitchen' ? 'Pantry' : 'Wardrobe', target: 0, min: 0, minDim: 1 }, r: { a, b: far, la: w, lb: annexD } });
    } else if (it.withEnsuite) {
      // The ensuite sits behind the master, away from the hallway: entered from the bedroom, with an outside window.
      const ens = cfg.rooms.ensuite;
      const ensD = round(Math.max(ens.minDimM, Math.min(ens.targetM2 / w, D - it.minDim)), 3);
      const mD = round(D - ensD, 3);
      const nearB = corridorSide === 'start' ? band.b : band.b + ensD;
      const farB = corridorSide === 'start' ? band.b + mD : band.b;
      // A wide master gets a walk-in wardrobe beside the ensuite rather than a bathroom the whole width of the room.
      const ensW = round(Math.min(w, Math.max(ens.minDimM, ens.targetM2 / ensD, 2.2)), 3);
      if (w - ensW >= 1.2) {
        out.push({ item: it, r: { a, b: nearB, la: w, lb: mD }, ensuite: { a, b: farB, la: ensW, lb: ensD } });
        out.push({ item: { kind: 'store', name: 'Walk-in wardrobe', target: 0, min: 0, minDim: 1 }, r: { a: round(a + ensW, 3), b: farB, la: round(w - ensW, 3), lb: ensD } });
      } else {
        out.push({ item: it, r: { a, b: nearB, la: w, lb: mD }, ensuite: { a, b: farB, la: w, lb: ensD } });
      }
    } else {
      out.push({ item: it, r: { a, b: band.b, la: w, lb: D } });
    }
    a = round(a + w, 3);
  });
  return out;
}

/** The master's is simply the ensuite; any other says whose it is. */
export const ensuiteName = (i: { kind: RoomKind; name: string }) => (i.kind === 'master' ? 'Ensuite' : `${i.name} ensuite`);

interface Variant {
  key: string; name: string; orient: 'across' | 'along'; depth: number; single?: boolean; blurb: string;
  /** Depth of the rear band when it differs from the front (deep halls behind a shallow foyer band). */
  depthRear?: number;
}

/** Proportions tried for a non-house type: its band depths, facing the street and (first pair) running back. */
function typeVariants(type: BuildingType): Variant[] {
  const info = BUILDING_TYPES[type];
  const sizes = ['Classic', 'Generous', 'Compact', 'Slim'];
  const corridor = info.noCorridor ? '' : info.corridorNames[1].toLowerCase();
  const out: Variant[] = info.bands.map(([f, r], i) => ({
    key: `front-${i}`, name: `${sizes[i] ?? 'Alternative'} street front`, orient: 'across', depth: f || r, depthRear: r, single: f === 0,
    blurb: info.noCorridor
      ? 'The homes stand side by side along the street, each with its own front door, garden behind and stair.'
      : `A long front to the street, with rooms either side of a central ${corridor} and the stair core at one end.`,
  }));
  const [f, r] = info.bands[0] ?? [0, 8];
  // Rooms on one side of the corridor only: the narrowest building, for tight plots.
  if (!info.noCorridor && f === r) {
    out.push({
      key: 'narrow', name: 'Narrow plan', orient: 'along', depth: r, single: true,
      blurb: `One row of rooms along a side ${corridor}, running back from the street: fits narrow plots and gives every room cross-ventilation.`,
    });
  }
  out.push({
    key: 'deep', name: 'Deep plan', orient: 'along', depth: f || r, depthRear: r, single: f === 0,
    blurb: info.noCorridor
      ? 'The homes run back from the street side by side: suits deep plots.'
      : `Runs from the street to the back of the plot, rooms either side of the ${corridor}: suits narrow, deep plots.`,
  });
  return out;
}

/** How many options the generator offers, best first. */
export const MAX_DESIGNS = 4;

export function generateDesigns(plot: Plot, briefIn: Partial<DesignBrief>, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): DesignResult {
  const notes: string[] = [];
  if (!validPlot(plot)) return { designs: [], notes: ['Enter a plot between 6 m and 200 m on each side.'] };
  let brief = normaliseBrief(briefIn);
  let designs = tryAll(plot, brief, cfg);
  if (!designs.length && brief.type === 'bungalow') {
    const up = normaliseBrief({ ...brief, type: 'duplex', storeys: 2 });
    const two = tryAll(plot, up, cfg);
    if (two.length) {
      notes.push(`A ${brief.bedrooms}-bedroom bungalow does not fit this plot within the setbacks and coverage limit, so these designs are two storeys.`);
      brief = up; designs = two;
    }
  }
  // Larger buildings: when the programme is too big for the plot, offer the most that fits rather than nothing:
  // first without the optional extras, then with fewer units, and last without the parking row in front.
  const info = typeOf(brief);
  if (!designs.length && !isHouse(brief.type)) {
    const asked = brief;
    const unitSteps: number[] = [asked.units];
    if (info.units) {
      let u = asked.units;
      while (u > info.units.min) {
        u = Math.max(info.units.min, info.units.max <= 24 ? u - info.units.step : Math.min(u - info.units.step, Math.floor((u * 0.85) / info.units.step) * info.units.step));
        unitSteps.push(u);
      }
    }
    search: for (const parking of [...new Set([asked.parking, 0])]) {
      for (const features of asked.features.length ? [asked.features, []] : [asked.features]) {
        // Flats (apartments, or flats over shops) may also come smaller, fewer bedrooms each, once fewer units are not enough.
        const flatted = (asked.type === 'apartments' || (asked.type === 'mixed-use' && !asked.features.includes('upper-offices'))) && asked.bedrooms > 1;
        const bedSteps = flatted ? Array.from({ length: asked.bedrooms }, (_, i) => asked.bedrooms - i) : [asked.bedrooms];
        for (const bedrooms of bedSteps) for (const units of unitSteps) {
          if (units === asked.units && features === asked.features && parking === asked.parking && bedrooms === asked.bedrooms) continue;
          const tryBrief = normaliseBrief({ ...asked, units, features, parking, bedrooms });
          const found = tryAll(plot, tryBrief, cfg);
          if (!found.length) continue;
          if (features !== asked.features) notes.push(`To fit this plot, these designs leave out: ${asked.features.map((f) => FEATURES[f].label.toLowerCase()).join(', ')}.`);
          if (bedrooms !== asked.bedrooms) notes.push(`Flats of ${asked.bedrooms} bedrooms do not fit this plot within the setbacks and coverage limit, so these designs have ${bedrooms}-bedroom flats.`);
          if (units !== asked.units && info.units) notes.push(`${asked.units} ${info.units.short} do not fit this plot within the setbacks and coverage limit, so these designs have ${units}.`);
          if (parking !== asked.parking) notes.push('To fit this plot, there is no parking in front of the building; plan for parking nearby.');
          brief = tryBrief; designs = found;
          break search;
        }
      }
    }
  }
  if (!designs.length) {
    notes.push(isHouse(brief.type)
      ? 'This programme does not fit the plot within the setbacks and site coverage limit. Try fewer rooms, two storeys or a larger plot.'
      : `This ${info.label.toLowerCase()} does not fit the plot within the setbacks and site coverage limit. Try a larger plot or more storeys.`);
  }
  else if (brief.bq && !designs.some((d) => d.blocks.some((b) => b.kind === 'outbuilding'))) {
    notes.push(`The boys' quarters does not fit behind the house with ${cfg.outbuilding.gapM} m clear and the coverage limit kept; it is left out.`);
  }
  return { designs, notes };
}

/** Every design the engine can make for this brief and plot that passes its checks, best first (the gallery shows them all). */
export function candidateDesigns(plot: Plot, briefIn: Partial<DesignBrief>, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): Design[] {
  return validPlot(plot) ? tryAll(plot, normaliseBrief(briefIn), cfg, Infinity, true) : [];
}

/** True when the rooms at their very smallest already cover more of the land than may be covered: nothing need be tried. */
export function tooMuch(plot: Plot, brief: DesignBrief, cfg: DesignConfig): boolean {
  if (!isHouse(brief.type)) return false;
  const floor = Math.max(...programme(cfg, brief).map((f) => [...f.front, ...f.rear].reduce((s, i) => s + (i.fixedW ? 0 : i.min) + (i.withEnsuite ? cfg.rooms.ensuite.minM2 : 0), 0)));
  const garden = gardenRooms(brief).slice(0, brief.garden ?? 0).reduce((s, x) => s + homeItem(cfg, x.key, x.name).min, 0);
  return ((floor * 1.18 + garden) / (plot.widthM * plot.depthM)) * 100 > cfg.maxCoveragePct;
}

function tryAll(plot: Plot, brief: DesignBrief, base: DesignConfig, max = MAX_DESIGNS, includeComparisonVariants = false): Design[] {
  const at = (cfg: DesignConfig) => (isHouse(brief.type)
    ? [
      ...HUB_VARIANTS.map((v) => hubPlan(plot, brief, cfg, v)),
      ...(includeComparisonVariants ? [hubPlan(plot, brief, cfg, ENTRY_COURT_VARIANT)] : []),
      ...(includeComparisonVariants && brief.kitchen === 'closed' ? [hubPlan(plot, brief, cfg, HOSTING_VARIANT)] : []),
      narrowPlan(plot, brief, cfg, false), narrowPlan(plot, brief, cfg, true),
      lPlan(plot, brief, cfg),
    ]
    : [...typeVariants(brief.type).map((v) => layout(plot, brief, cfg, v)), ...(['l', 'u'] as const).flatMap((f) => [courtPlan(plot, brief, cfg, f)]), twinPlan(plot, brief, cfg, 'depth'), twinPlan(plot, brief, cfg, 'width')]);
  const full = tooMuch(plot, brief, base);
  // On chosen ground: rooms sized to fill it, then a little smaller while that does not fit.
  const candidates = full ? [] : brief.site && isHouse(brief.type) ? [1, 0.85, 0.72, 0.6].flatMap((f) => at(sizedConfig(plot, brief, base, f))) : at(sizedConfig(plot, brief, base));
  const out: Design[] = [];
  const seen = new Set<string>();
  for (const d of candidates) {
    if (!d || d.checks.some((c) => c.status === 'fail')) continue;
    const sig = `${d.typology}:${d.blocks.filter((b) => b.kind === 'house').map((b) => `${b.w.toFixed(1)}x${b.d.toFixed(1)}`).join('+')}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push(d);
  }
  // A full house: the rooms that mind it least move to a garden building, as few as it takes.
  if (!out.length && isHouse(brief.type) && !brief.garden && !brief.allEnsuite) for (const k of outdoorSteps(brief).filter((k, i, all) => i % 2 === 1 || k === all[all.length - 1])) {
    const found = tryAll(plot, { ...brief, garden: k }, base, max, includeComparisonVariants);
    if (found.length) return found;
  }
  // Best first, as an architect would rank them; ties go to the squarer (cheaper to build) house.
  const squareness = (d: Design) => Math.max(d.footprint.w, d.footprint.d) / Math.min(d.footprint.w, d.footprint.d);
  out.sort((p, q) => q.review.score - p.review.score || squareness(p) - squareness(q));
  // Show different ideas, not four versions of one box: the best of each form first, then the next best.
  const varied: Design[] = [];
  for (const d of out) if (!varied.some((x) => x.typology === d.typology)) varied.push(d);
  const chosen = new Set([...varied, ...out].slice(0, max));
  return out.filter((d) => chosen.has(d));
}

/** Moves movable rooms from the longer band to the shorter while that shortens the house. */
function balance(f: { front: Item[]; rear: Item[] }, Df: number, Dr: number) {
  const front = [...f.front]; const rear = [...f.rear];
  const movable = (i: Item) => !['stair', 'lift', 'master', 'living', 'living-kitchen', 'dining', 'kitchen', 'lobby', 'toilets'].includes(i.kind);
  for (let guard = 0; guard < 12; guard++) {
    const lf = bandLength(front, Df); const lr = bandLength(rear, Dr);
    const [from, to, dFrom, dTo] = lr > lf ? [rear, front, Dr, Df] as const : [front, rear, Df, Dr] as const;
    let k = -1;
    for (let i = from.length - 1; i >= 0; i--) if (movable(from[i]!)) { k = i; break; }
    if (k < 0) break;
    const it = from[k]!;
    const after = Math.max(bandLength(from, dFrom) - baseWidth(it, dFrom), bandLength(to, dTo) + baseWidth(it, dTo));
    if (after >= Math.max(lf, lr) - 1e-6) break;
    from.splice(k, 1); to.push(it);
  }
  return { front, rear };
}

/** The buildable area inside the setbacks, and where the house can start once the parking in front is kept clear. */
/** A rectangle shrunk to whole centimetres on every side, so plans drawn in it survive the Design Studio's 1 cm snap. */
function cmInside(r: Rect): Rect {
  const x = Math.ceil(r.x * 100 - 1e-6) / 100; const y = Math.ceil(r.y * 100 - 1e-6) / 100;
  return { x, y, w: round(Math.floor((r.x + r.w) * 100 + 1e-6) / 100 - x, 2), d: round(Math.floor((r.y + r.d) * 100 + 1e-6) / 100 - y, 2) };
}

/** Point in polygon (even-odd), plan metres. */
export function pointInPolygon(x: number, y: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** A rectangle wholly inside a polygon: its corners inside (with a little tolerance), and no polygon corner poking into it. */
export function rectInPolygon(r: Rect, poly: [number, number][]): boolean {
  const e = 0.03;
  const corners: [number, number][] = [[r.x + e, r.y + e], [r.x + r.w - e, r.y + e], [r.x + r.w - e, r.y + r.d - e], [r.x + e, r.y + r.d - e]];
  if (!corners.every(([x, y]) => pointInPolygon(x, y, poly))) return false;
  return !poly.some(([x, y]) => x > r.x + e && x < r.x + r.w - e && y > r.y + e && y < r.y + r.d - e);
}

/** The land that may be built on, inside the setbacks. */
export function buildingLines(plot: Plot, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): Rect {
  const sb = cfg.setbacksM; return { x: sb.side, y: sb.front, w: plot.widthM - 2 * sb.side, d: plot.depthM - sb.front - sb.rear };
}
/**
 * The rules with room sizes scaled to the ground the person chose: a larger area makes larger rooms (and halls in
 * proportion), a smaller one smaller rooms, never under the minimums. Without a chosen area nothing changes.
 */
export function sizedConfig(plot: Plot, brief: DesignBrief, cfg: DesignConfig, fill = 1): DesignConfig {
  if (cfg.sizeScale !== undefined || !isHouse(brief.type)) return cfg;
  // Without a chosen area, the rooms follow the brief's own room scale (a floor-area range, a resize, the ladder).
  if (!brief.site) return brief.roomScale ? scaleRooms(cfg, brief.roomScale) : cfg;
  const zone = siteFrame(plot, brief, cfg).envelope; if (zone.w < 4 || zone.d < 4) return cfg;
  // What the programme takes on its largest floor, with walls, halls and the stair.
  const natural = Math.max(...programme(cfg, brief).map((f) => [...f.front, ...f.rear].reduce((s, i) => s + (i.fixedW ? i.fixedW * cfg.stair.minRunM : i.target), 0))) * 1.24;
  const k = Math.min(2.6, Math.max(0.6, ((zone.w * zone.d * 0.8) / natural) * fill * (brief.roomScale ?? 1))); if (Math.abs(k - 1) < 0.04) return { ...cfg, sizeScale: 1 };
  return scaleRooms(cfg, k);
}

/** The rules with every room `k` times its usual size (never under its minimum); halls grow a little with them. */
export function scaleRooms(cfg: DesignConfig, k: number): DesignConfig {
  const s = k > 1 ? Math.sqrt(k) : 1;
  const rooms = Object.fromEntries(Object.entries(cfg.rooms).map(([kind, r]) => { const f = HABITABLE.has(kind as RoomKind) || kind === 'kitchen' ? k : Math.min(k, 1.25); return [kind, { ...r, targetM2: Math.max(r.minM2, round(r.targetM2 * f, 2)) }]; })) as DesignConfig['rooms'];
  return { ...cfg, rooms, sizeScale: round(s, 3), maxHouseHallM: round(cfg.maxHouseHallM * Math.min(s, 1.35), 2), maxHousePassageM: round(cfg.maxHousePassageM * Math.min(s, 1.25), 2) };
}

export function siteFrame(plot: Plot, brief: DesignBrief, cfg: DesignConfig) {
  const envelope = buildingLines(plot, cfg);
  // Room kept in front for the cars when they park there (or Kọ́léNest decides and a row by the gate holds them).
  const pos = brief.parkingPosition ?? 'auto';
  const front = pos === 'front' || pos === 'under' || (pos === 'auto' && brief.parking <= 4);
  const parkDepth = !brief.parking || !front ? 0 : brief.parking <= 2 ? cfg.parking.depthM + 0.5 : parkingDepthFor(brief.parking, envelope.w, cfg.parking);
  if (brief.region && !brief.site) {
    // The person marked a region: the building is placed within its bounds (and the building lines) and must stay inside
    // the region itself (the `region` check); cars park in front of it, or on what is left.
    const xs = brief.region.map((p) => p[0]), ys = brief.region.map((p) => p[1]);
    const x = round(Math.max(envelope.x, Math.min(...xs)), 2), y = round(Math.max(envelope.y, Math.min(...ys)), 2);
    const zone = { x, y, w: round(Math.min(envelope.x + envelope.w, Math.max(...xs)) - x, 2), d: round(Math.min(envelope.y + envelope.d, Math.max(...ys)) - y, 2) };
    return { envelope: zone, fy0: round(Math.max(zone.y, parkDepth), 2) };
  }
  if (brief.site) {
    // The person chose the ground: the building stays inside it (and the building lines); cars park on what is left.
    const z = brief.site; const x = round(Math.max(envelope.x, z.x), 2), y = round(Math.max(envelope.y, z.y), 2);
    const zone = { x, y, w: round(Math.min(envelope.x + envelope.w, z.x + z.w) - x, 2), d: round(Math.min(envelope.y + envelope.d, z.y + z.d) - y, 2) };
    return { envelope: zone, fy0: zone.y };
  }
  return { envelope, fy0: round(Math.max(envelope.y, parkDepth), 2) };
}

type Placed = Omit<Room, 'id'>;

/** Hallway plans: one rectangle, rooms in bands either side of a hallway (or one band beside it). */
/** A lounge that breaks a corridor (it reaches from the outside wall across the corridor) or a row of equal rooms. */
const pauseItem = (cfg: DesignConfig, name: string, across: boolean): Item => ({ ...item(cfg, 'lounge', across ? name : `${name} corner`), fixedW: 3.2, minDim: 3 });

/** No more than a few equal rooms in a row: a lounge after every few (`across`: it opens the corridor too). */
const breakRow = (cfg: DesignConfig, xs: Item[], pause: string, across = false): Item[] => {
  const out: Item[] = []; let same = 0; let kind = '';
  for (const x of xs) { same = x.kind === kind ? same + 1 : 1; kind = x.kind; if (same > INSTITUTIONAL.row && CELLS.has(x.kind)) { out.push(pauseItem(cfg, pause, across)); same = 1; } out.push(x); }
  return out;
};

/** Types that can be built as two blocks round a court: an estate's two blocks of flats, two rows of terraced houses
 * facing a shared court, a school's two classroom blocks, a clinic's outpatients and wards, two office or hotel wings. */
const TWIN_TYPES: ReadonlySet<BuildingType> = new Set(['terrace', 'apartments', 'office', 'hotel', 'school', 'clinic', 'shops', 'mixed-use']);

/**
 * Two blocks round a shared court (a plan of its own, not a variant): the units shared between two buildings, one
 * behind the other (`depth`) or side by side (`width`), each laid out by the engine on its part of the land with its
 * own entrance, stair and toilets, and the court between them at least 7 m wide.
 */
function twinPlan(plot: Plot, brief: DesignBrief, cfg: DesignConfig, axis: 'depth' | 'width'): Design | null {
  const info = BUILDING_TYPES[brief.type];
  if (!TWIN_TYPES.has(brief.type) || !info.units || brief.site || brief.region) return null;
  const u = info.units.perFloor ? Math.max(info.units.min, Math.ceil(brief.units / 2)) : Math.ceil(brief.units / 2);
  const u2 = info.units.perFloor ? u : brief.units - u;
  if (u < info.units.min || u2 < info.units.min) return null;
  const { envelope: env, fy0 } = siteFrame(plot, brief, cfg);
  const court = 8;
  const depth = env.y + env.d - fy0;
  const zones: Rect[] = axis === 'depth'
    ? [{ x: env.x, y: fy0, w: env.w, d: round((depth - court) / 2, 2) }, { x: env.x, y: round(fy0 + (depth + court) / 2, 2), w: env.w, d: round((depth - court) / 2, 2) }]
    : [{ x: env.x, y: fy0, w: round((env.w - court) / 2, 2), d: round(depth, 2) }, { x: round(env.x + (env.w + court) / 2, 2), y: fy0, w: round((env.w - court) / 2, 2), d: round(depth, 2) }];
  if (zones.some((z) => z.w < 8 || z.d < 8)) return null;
  const parts: Design[] = [];
  for (const [i, z] of zones.entries()) {
    const b = normaliseBrief({ ...brief, units: i ? u2 : u, site: z, parking: i ? 0 : brief.parking, features: i ? [] : brief.features });
    const tries = [...typeVariants(brief.type).map((v) => layout(plot, b, cfg, v))].filter((d): d is Design => !!d && d.checks.every((c) => c.status !== 'fail'));
    const best = tries.sort((p, q) => q.review.score - p.review.score)[0]; if (!best) return null;
    parts.push(best);
  }
  const blocks: Block[] = []; const rooms: Room[] = [];
  parts.forEach((d, i) => {
    const tag = i ? 'b' : 'a';
    for (const b of d.blocks.filter((x) => x.kind === 'house')) blocks.push({ ...b, id: `${tag}${b.id}`, name: `${i ? 'Back' : 'Front'} block` });
    for (const r of d.rooms) rooms.push({ ...r, id: `${tag}${r.id}`, block: `${tag}${r.block}` });
  });
  const name = axis === 'depth' ? 'Two blocks round a court' : 'Two blocks side by side';
  const blurb = axis === 'depth' ? 'Two buildings, one behind the other, round a shared court: each with its own entrance, stair and toilets.' : 'Two buildings side by side with a court between them, each with its own entrance, stair and toilets.';
  const d = assemble(plot, brief, cfg, env, blocks, rooms, { id: `${brief.type}-twin-${axis}-${brief.storeys}s-${brief.units}u`, name, blurb, typology: 'core', edits: 0 });
  return d.checks.some((c) => c.status === 'fail') ? null : d;
}

function layout(plot: Plot, brief: DesignBrief, cfg: DesignConfig, v: Variant): Design | null {
  const { envelope, fy0 } = siteFrame(plot, brief, cfg);
  if (envelope.w < 4 || envelope.d < 6) return null;
  const across = v.orient === 'across';
  // The layout frame: a along the bands, b across them.
  const A0 = across ? envelope.x : fy0;
  const AL = across ? envelope.w : envelope.y + envelope.d - fy0;
  const B0 = across ? fy0 : envelope.x;
  const BL = across ? envelope.y + envelope.d - fy0 : envelope.w;

  const P = programmeFor(cfg, brief);
  if (!P.floors.length) return null;
  const corr = P.noCorridor ? 0 : P.corridorM;
  const ens = cfg.rooms.ensuite.minDimM;
  const masterStack = Math.max(0, ...P.floors.flatMap((f) => [...f.front, ...f.rear]).filter((i) => i.withEnsuite).map((i) => i.minDim + ens));
  const stairRun = brief.storeys >= 2 ? cfg.stair.minRunM : 0;
  const Df = round(Math.max(cfg.minBandM, v.depth), 2);
  const Dr = round(Math.max(cfg.minBandM, v.depthRear ?? v.depth, stairRun, masterStack), 2);
  // A single row puts every room in one band beside the hallway (a terrace keeps its own order: no hallway at all).
  const fl = v.single
    ? P.floors.map((f) => {
      const all = [...f.front, ...f.rear];
      const core = (i: Item) => (i.kind === 'stair' && i.name !== 'Escape stair') || i.kind === 'lift';
      const escape = (i: Item) => i.kind === 'stair' && i.name === 'Escape stair';
      return { front: [] as Item[], rear: P.noCorridor ? all : [...all.filter(core), ...all.filter((i) => !core(i) && !escape(i)), ...all.filter(escape)] };
    })
    : P.floors.map((f) => balance(f, Df, Dr));
  // Plan each band so neighbours work together (not for a terrace, whose houses and stairs alternate on purpose).
  if (!P.noCorridor) fl.forEach((f) => { f.front = arrange(f.front); f.rear = arrange(f.rear); });
  // Never a prison: no more than a few equal rooms in a row, and a long corridor opens into a lounge lit from the front.
  const pause = P.pause;
  if (pause) fl.forEach((f) => {
    f.rear = breakRow(cfg, f.rear, pause, v.single);
    if (!v.single) f.front = breakRow(cfg, f.front, pause, true);
  });
  const length = () => round(Math.max(...fl.flatMap((f) => [bandLength(f.front, Df), bandLength(f.rear, Dr)])), 2);
  if (pause && corr) for (let guard = 0; guard < 4 * fl.length; guard++) {
    const L = length(); if (L <= INSTITUTIONAL.hallM) break;
    const cut = fl.some((f) => {
      // The lounge goes where the longest stretch of corridor, as laid out, is nearest its middle.
      const main = v.single || f.front.length < 2 ? f.rear : f.front;
      const laid = layBand(main, { a: 0, b: 0, la: L, lb: main === f.rear ? Dr : Df }, 'start', cfg, P.filler);
      const stops = laid.filter((x) => x.item.name === pause).map((x) => [x.r.a, x.r.a + x.r.la] as const);
      const runs = [0, ...stops.map((x) => x[1])].map((from, k) => [from, k < stops.length ? stops[k]![0] : L] as const).sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]));
      const [from, to] = runs[0]!; const other = main === f.rear ? f.front : f.rear;
      if (!prisonHall(to - from, [...laid.filter((x) => x.r.a >= from - 0.1 && x.r.a < to), ...(other.length ? layBand(other, { a: 0, b: 0, la: L, lb: other === f.rear ? Dr : Df }, 'start', cfg, P.filler) : []).filter((x) => x.r.a + x.r.la > from && x.r.a < to)].map((x) => x.item.kind))) return false;
      const at = laid.map((x) => ({ k: main.indexOf(x.item), off: Math.abs(x.r.a - (from + to) / 2) })).filter((x) => x.k > 0 && main[x.k]!.name !== pause && main[x.k - 1]!.name !== pause).sort((p, q) => p.off - q.off)[0];
      if (!at) return false;
      main.splice(at.k, 0, pauseItem(cfg, pause, true)); return true;
    });
    if (!cut) break;
  }
  // The building is as long as its longest band needs: sized to the programme, not stretched to the plot.
  const L = length();
  const Dt = round((v.single ? 0 : Df) + corr + Dr, 2);
  if (L > AL + 1e-6 || Dt > BL + 1e-6) return null;
  const a0 = round(A0, 2), b0 = round(B0, 2);
  const toPlan = (r: Local): Rect => (across ? { x: r.a, y: r.b, w: r.la, d: r.lb } : { x: r.b, y: r.a, w: r.lb, d: r.la });
  const block: Block = { id: 'b1', name: typeOf(brief).label, kind: 'house', storeys: fl.length, ...roundRect(toPlan({ a: a0, b: b0, la: L, lb: Dt })), ridge: 'x' };
  block.ridge = block.w >= block.d ? 'x' : 'y';

  const rooms: Placed[] = [];
  const place = (kind: RoomKind, name: string, storey: number, r: Local) => rooms.push({ kind, name, storey, block: block.id, ...roundRect(toPlan(r)) });
  fl.forEach((f, s) => {
    let b = b0; const open: [number, number][] = [];
    if (!v.single) {
      for (const x of layBand(f.front, { a: a0, b, la: L, lb: Df }, 'end', cfg, P.filler)) {
        if (corr && x.item.name === pause) { open.push([x.r.a, x.r.la]); place('lobby', x.item.name, s, { ...x.r, b: x.r.b, lb: round(Df + corr, 3) }); } else place(x.item.kind, x.item.name, s, x.r);
      }
      b = round(b + Df, 3);
    }
    const rear = layBand(f.rear, { a: a0, b: round(b + corr, 3), la: L, lb: Dr }, 'start', cfg, P.filler);
    if (corr) for (const x of rear) if (x.item.name === pause) open.push([x.r.a, x.r.la]);
    if (corr) {
      let at = a0; const hall = (to: number) => { if (to - at > 0.3) place('corridor', s === 0 ? P.corridorNames[0] : P.corridorNames[1], s, { a: at, b, la: round(to - at, 3), lb: corr }); };
      for (const [x, w] of open.sort((p, q) => p[0] - q[0])) { hall(x); at = round(x + w, 3); }
      hall(round(a0 + L, 3));
      b = round(b + corr, 3);
    }
    for (const x of rear) {
      if (corr && x.item.name === pause) { place('lobby', x.item.name, s, { ...x.r, b: round(x.r.b - corr, 3), lb: round(x.r.lb + corr, 3) }); continue; }
      place(x.item.kind, x.item.name, s, x.r);
      if (x.ensuite) place('ensuite', ensuiteName(x.item), s, x.ensuite);
    }
  });
  const typology: Design['typology'] = P.noCorridor ? 'row' : 'core';
  return finish(plot, brief, cfg, envelope, { key: v.key, name: v.name, blurb: v.blurb, typology }, [block], rooms);
}

/**
 * L-plan bungalows: a living wing across the front (living, dining, kitchen) and a bedroom wing running back
 * along one side, its hallway opening off the living room. Bedrooms stay away from guests and the street.
 */
function lPlan(plot: Plot, brief: DesignBrief, cfg: DesignConfig): Design | null {
  if (brief.storeys !== 1) return null;
  const { envelope, fy0 } = siteFrame(plot, brief, cfg);
  if (envelope.w < 9 || envelope.d < 10) return null;
  const c = cfg.corridorM;
  const masterStack = brief.ensuite ? cfg.rooms.master.minDimM + cfg.rooms.ensuite.minDimM : 0;
  const depth = 4.2;
  const Dp = round(Math.max(cfg.minBandM, depth), 2);
  const D = round(Math.max(cfg.minBandM, depth, masterStack), 2);
  const [prog] = programme(cfg, brief);
  const wc = prog!.front.filter((i) => i.kind === 'wc');
  // The living room must reach past the bedroom wing's hallway so the hallway opens off it.
  const reach = round(D + c + 0.3, 2);
  const pub = prog!.front.filter((i) => i.kind !== 'wc').map((i) => (i.kind === 'living' || i.kind === 'living-kitchen' ? { ...i, minDim: Math.max(i.minDim, reach) } : i));
  // The master goes to the far end of the bedroom wing: the quietest spot, with the wing's back wall for light.
  const priv = [...wc, ...prog!.rear.filter((i) => i.kind !== 'master'), ...prog!.rear.filter((i) => i.kind === 'master')];
  const bands0 = balance({ front: priv, rear: [] }, D, D);
  const atStart = pub[0]?.kind;
  // A WC that would have to sit against the living rooms (its band has nowhere else for it) moves to the other band.
  if (atStart && affinity(atStart, 'wc') < 0 && bands0.front.filter((i) => !i.withEnsuite).length < 2) {
    const wcs = bands0.front.filter((i) => i.kind === 'wc');
    bands0.front = bands0.front.filter((i) => i.kind !== 'wc'); bands0.rear = [...bands0.rear, ...wcs];
  }
  const bands = { front: arrange(bands0.front, atStart), rear: arrange(bands0.rear, atStart) };
  const Lb = round(Math.max(bandLength(bands.front, D), bandLength(bands.rear, D)), 2);
  const Wb = round(2 * D + c, 2);
  // The living wing runs at least a room's width past the bedroom wing, or it would just be a rectangle.
  const Lp = round(Math.max(bandLength(pub, Dp), Wb + cfg.rooms.bedroom.minDimM), 2);
  if (Lp > envelope.w + 1e-6 || Dp + Lb > envelope.y + envelope.d - fy0 + 1e-6) return null;

  const x0 = envelope.x;
  const pubBlock: Block = { id: 'b1', name: 'Living wing', kind: 'house', storeys: 1, ...roundRect({ x: x0, y: fy0, w: Lp, d: Dp }), ridge: 'x' };
  const bedBlock: Block = { id: 'b2', name: 'Bedroom wing', kind: 'house', storeys: 1, ...roundRect({ x: x0, y: fy0 + Dp, w: Wb, d: Lb }), ridge: 'y' };
  const rooms: Placed[] = [];
  for (const x of layBand(pub, { a: x0, b: fy0, la: Lp, lb: Dp }, 'end', cfg)) {
    rooms.push({ kind: x.item.kind, name: x.item.name, storey: 0, block: pubBlock.id, ...roundRect({ x: x.r.a, y: x.r.b, w: x.r.la, d: x.r.lb }) });
  }
  // Bedroom wing in its own frame: a runs back into the plot (y), b across it (x).
  const along = (r: Local): Rect => roundRect({ x: r.b, y: r.a, w: r.lb, d: r.la });
  const y1 = round(fy0 + Dp, 3);
  const putBand = (items: Item[], b: number, side: 'start' | 'end') => {
    for (const x of layBand(items, { a: y1, b, la: Lb, lb: D }, side, cfg)) {
      rooms.push({ kind: x.item.kind, name: x.item.name, storey: 0, block: bedBlock.id, ...along(x.r) });
      if (x.ensuite) rooms.push({ kind: 'ensuite', name: ensuiteName(x.item), storey: 0, block: bedBlock.id, ...along(x.ensuite) });
    }
  };
  putBand(bands.front, x0, 'end');
  rooms.push({ kind: 'corridor', name: 'Hallway', storey: 0, block: bedBlock.id, ...roundRect({ x: x0 + D, y: y1, w: c, d: Lb }) });
  putBand(bands.rear, round(x0 + D + c, 3), 'start');
  return finish(plot, brief, cfg, envelope, { key: 'l-plan', name: 'L-plan', typology: 'l-plan', blurb: 'Living rooms across the front and the bedrooms in their own wing behind, around a private garden.' }, [pubBlock, bedBlock], rooms);
}

interface HubVariant {
  key: string; name: string; livingW: number; mirror: boolean; blurb: string;
  /** How far the living-room wing projects in front of the entrance (m), and how far the back wing runs past the side. */
  project: number; wing: number;
  /** Storeyed houses: the living room is a single-storey pavilion stepping forward of the two-storey house. */
  pavilion?: boolean;
  /** The back wing runs past both sides (a T), breaking each long side wall, instead of one side (an L). */
  wingBoth?: boolean;
  /** Wider dining and more depth in the front rooms for entertaining. */
  diningW?: number;
  frontDepthM?: number;
  entryCourt?: boolean;
}
const HUB_VARIANTS: HubVariant[] = [
  { key: 'hub', name: 'Central hall', livingW: 4.8, mirror: false, project: 1.8, wing: 2.4, wingBoth: true, blurb: 'The living room steps forward as its own wing and the entrance sits in the recess beside it; inside, the hall opens to the living and dining rooms, and behind it a small lobby leads to the bedrooms and the master suite at the quiet back. No corridors.' },
  { key: 'hub-generous', name: 'Garden wing', livingW: 5.4, mirror: true, project: 1.2, wing: 3.0, blurb: 'A forward living-room wing and a recessed entrance at the front; across the back, a bedroom wing that runs out past the side of the house into the garden, making an L round a side terrace.' },
  { key: 'hub-pavilion', name: 'Living pavilion', livingW: 5.4, mirror: true, project: 2.4, wing: 2.4, wingBoth: true, pavilion: true, blurb: 'The living room is a single-storey pavilion stepping well forward of the two-storey house, under its own lower roof, with tall glass to the garden side; you arrive beside it into the hall, and every bedroom is upstairs in the main house.' },
  { key: 'hub-compact', name: 'Compact hall', livingW: 4.2, mirror: false, project: 0, wing: 0, blurb: 'The most economical form: one compact block, hall at the centre and rooms all round it in three rows, every bedroom a step from its lobby.' },
];
const HOSTING_VARIANT: HubVariant = {
  key: 'hub-hosting', name: 'Wide living and dining', livingW: 5.7, diningW: 3.75, frontDepthM: 5.4,
  mirror: false, project: 0, wing: 0,
  blurb: 'A broad front with room for a larger dining table and seating area, arranged around a central entrance.',
};
const ENTRY_COURT_VARIANT: HubVariant = {
  key: 'hub-entry-court', name: 'Entry Court House', livingW: 4.8, mirror: false, project: 2.1, wing: 0,
  entryCourt: true, blurb: 'The living and dining wings frame an open-air court, with the front door set between them at the back of the court.',
};

export const CONCEPT_FORMS = ['entry-court', 'garden-wing', 'pavilion', 'compact', 'side-garden'] as const;
export const CONCEPT_EMPHASES = ['garden', 'privacy', 'host'] as const;
export type ConceptDirection = { form: (typeof CONCEPT_FORMS)[number]; emphasis: (typeof CONCEPT_EMPHASES)[number] };

/** Explore alternatives within the requested planning strategy while retaining the original programme. */
export function directionalCandidates(plot: Plot, briefIn: Partial<DesignBrief>, direction: ConceptDirection, cfg: DesignConfig): Design[] {
  if (!validPlot(plot)) return [];
  const brief = normaliseBrief(briefIn);
  if (!isHouse(brief.type)) return [];
  if (direction.form === 'side-garden') {
    return [false, true].flatMap((mirror) => {
      const design = narrowPlan(plot, brief, cfg, mirror);
      return design ? [design] : [];
    });
  }
  const base = direction.form === 'entry-court' ? ENTRY_COURT_VARIANT
    : direction.form === 'garden-wing' ? HUB_VARIANTS[1]!
    : direction.form === 'pavilion' ? HUB_VARIANTS[2]!
    : HUB_VARIANTS[3]!;
  const widths = direction.emphasis === 'host' ? [5.7, 5.4, base.livingW] : [base.livingW, 4.5, 5.1];
  return [...new Set(widths)].flatMap((livingW, i) => {
    const design = hubPlan(plot, brief, cfg, { ...base, livingW, key: `${base.key}-guided-${i}`,
      ...(direction.emphasis === 'host' && brief.kitchen === 'closed' ? { diningW: 3.75, frontDepthM: 5.2 } : {}) });
    return design && design.checks.every((check) => check.status !== 'fail') ? [design] : [];
  });
}

/**
 * Hub plans (houses of one to three storeys) on a three-by-three grid, the way architects lay out a compact house.
 * Front row: living room, entrance hall (guest WC in its front corner, away from food), dining room, each lit from
 * the street. Middle row: bedrooms and bathroom on one side; in the middle a short square lobby (one storey) or the
 * stair with a small hall each side; kitchen and stores on the other side. Back row: two suites whose doors open
 * off the end of the lobby, so circulation stops there instead of running on. Upstairs the same grid: the family
 * lounge over the entrance hall, bedrooms all round, the master suite across the back. No corridors anywhere.
 */
function hubPlan(plot: Plot, brief: DesignBrief, cfg: DesignConfig, v: HubVariant): Design | null {
  if (!isHouse(brief.type)) return null;
  if (v.pavilion && brief.storeys < 2) return null;
  const { envelope: site, fy0 } = siteFrame(plot, brief, cfg);
  const envelope = cmInside(site);
  const floors = programme(cfg, brief);
  const S = floors.length;
  const stairW = cfg.stair.widthM; const run = cfg.stair.minRunM;
  const ens = cfg.rooms.ensuite;
  // Column widths: living side, the centre (lobby, or stair with a hall each side), the dining/kitchen side.
  const hasLift = floors.some((f) => [...f.front, ...f.rear].some((i) => i.kind === 'lift'));
  // The centre: a lobby (one storey), or the stair with a hall each side (and a lift beside it when asked for).
  const c = S === 1 ? 2.4 : round(stairW + 2 * 1.2 + (hasLift ? 2.4 - 1.2 : 0), 2);
  const R = v.diningW ?? 3.6;
  // Upstairs the living-room column holds bedrooms with an ensuite strip: a little wider in storeyed houses.
  const W = round(Math.min(envelope.w, v.livingW + (S > 1 && v.livingW < 5.4 ? 0.6 : 0) + c + R), 2);
  const L = round(W - c - R, 2);
  if (L < 4.2 - 1e-6) return null;
  const split = round(L + c / 2, 2); // the back row divides under the middle of the centre column

  // ---- the programme, floor by floor, into cells
  type Cells = { fl: Item[]; fr: Item[]; ml: Item[]; mr: Item[]; bl: Item[]; br: Item[]; hub: 'hall' | 'lounge' | 'none'; mlSuite?: boolean; /** The middle suite's room takes the outside wall (rooms stand in front of and behind it). */ mlOuter?: boolean };
  const isMaster = (i: Item) => !!i.withEnsuite || i.kind === 'master';
  const ground = [...floors[0]!.front, ...floors[0]!.rear].filter((i) => i.kind !== 'stair' && i.kind !== 'lift');
  const take = (xs: Item[], pred: (i: Item) => boolean, n = Infinity) => { const out: Item[] = []; for (const i of [...xs]) if (out.length < n && pred(i)) { out.push(i); xs.splice(xs.indexOf(i), 1); } return out; };
  const g = [...ground];
  const living = take(g, (i) => i.kind === 'living' || i.kind === 'living-kitchen');
  if (!living.length) return null;
  const wc = take(g, (i) => i.kind === 'wc', 1);
  const dining = take(g, (i) => i.kind === 'dining');
  const kitchen = take(g, (i) => i.kind === 'kitchen');
  const service = take(g, (i) => i.kind === 'store' || i.kind === 'laundry');
  const loud = take(g, (i) => i.kind === 'gaming' || i.kind === 'cinema' || i.kind === 'gym');
  const lounges = take(g, (i) => i.kind === 'lounge');
  const open = living[0]!.kind === 'living-kitchen';
  const cells: Cells[] = [];
  let twoRows = false;
  if (S === 1) {
    const master = take(g, isMaster, 1);
    const beds = take(g, (i) => i.kind === 'bedroom');
    const baths = take(g, (i) => i.kind === 'bathroom');
    // The master across the back; the next bedroom beside it (with an ensuite when there is a second bathroom).
    const br = beds.length ? [beds.shift()!] : [];
    const brEns = baths.length > 1 ? baths.pop()! : null;
    // With an open-plan kitchen there is no dining room for the front-right cell: a bedroom takes it (lit from the
    // street, off the entrance hall), the bathroom goes behind it and the stores behind the kitchen as its pantry.
    const frontBed = open && !dining.length && !lounges.length && beds.length ? [beds.shift()!] : [];
    cells.push({
      fl: living, fr: dining.length ? dining : lounges.length ? [lounges.shift()!] : frontBed.length ? frontBed : [item(cfg, 'study', 'Study')],
      ml: frontBed.length ? arrange([...service, ...beds, ...lounges, ...g, ...loud], living[0]!.kind) : arrange([...beds, ...baths, ...lounges, ...g], living[0]!.kind),
      mr: frontBed.length ? [...baths] : [...kitchen, ...loud, ...service],
      bl: master, br: brEns ? [{ ...br[0]!, withEnsuite: true }] : br, hub: 'hall',
    });
  } else {
    // The guest WC off the stair hall at the start of the middle-left stack (behind its own lobby, with a window).
    // The guest bedroom downstairs is an ensuite suite; a study and a family room when there is a back row.
    const guestBed = take(g, (i) => i.kind === 'bedroom', 1).map((i) => ({ ...i, name: 'Guest bedroom', withEnsuite: true }));
    take(g, (i) => i.kind === 'bathroom', 1); // its bathroom becomes the guest ensuite
    // Noisy rooms (cinema, gym, games) stay on the ground floor of a two-storey house, by the family room and away
    // from every bedroom; a third floor keeps its own.
    if (S === 2) for (const f of floors.slice(1)) for (const band of [f.front, f.rear]) for (let i = band.length - 1; i >= 0; i--) if (['cinema', 'gym', 'gaming'].includes(band[i]!.kind)) loud.push(...band.splice(i, 1));
    const social = [...lounges];
    const study = take(g, (i) => i.kind === 'study', 1);
    const upBeds = floors.slice(1).reduce((n, f) => Math.max(n, [...f.front, ...f.rear].filter((i) => i.kind === 'bedroom' || isMaster(i)).length), 0);
    // Over a living pavilion the upper floor loses its front corner, so it needs four bedrooms to fill the rest;
    // with fewer, the leftover cells (and the ground floor under them) would only hold filler rooms.
    if (v.pavilion && upBeds < 4) return null;
    twoRows = !v.pavilion && upBeds <= 3 && social.length + study.length + g.length + loud.length <= 1 && !loud.length;
    if (twoRows) {
      cells.push({
        fl: living, fr: dining.length ? dining : [social.length ? social.shift()! : item(cfg, 'lounge', 'Family lounge')],
        // Without a guest suite the middle-left cell holds a study (asked for or not) and the guest WC, not a big store.
        ml: guestBed.length ? guestBed : (() => { const first = [...study, ...social, ...g].slice(0, 1); return (first.length ? first : [item(cfg, 'study', 'Study')]).concat(wc.splice(0)); })(), mlSuite: guestBed.length > 0,
        mr: [...kitchen, ...service], bl: [], br: [], hub: 'hall',
      });
    } else if (loud.length) {
      // With noisy rooms: the guest suite in the middle row, the family room behind it, the noisy rooms behind the
      // kitchen, so no bedroom shares a wall with them.
      cells.push({
        fl: living, fr: dining.length ? dining : [social.length ? social.shift()! : item(cfg, 'lounge', 'Family lounge')],
        ml: guestBed.length ? guestBed : [...study], mlSuite: guestBed.length > 0, mlOuter: true,
        mr: [...kitchen, ...loud.slice(1), ...service],
        bl: social.length ? [social.shift()!] : [item(cfg, 'lounge', 'Family room')], br: loud.slice(0, 1), hub: 'hall',
      });
    } else {
      cells.push({
        fl: living, fr: dining.length ? dining : [social.length ? social.shift()! : item(cfg, 'lounge', 'Family lounge')],
        ml: [...wc.splice(0).map((w) => ({ ...w, lobby: true })), ...(study.length ? study : [item(cfg, 'study', 'Study')])], mr: [...kitchen, ...service],
        bl: social.length ? [social.shift()!] : [item(cfg, 'lounge', 'Family room')],
        // Never a bedroom the brief did not ask for (it would change the count): a guest lounge fills the cell.
        br: guestBed.length ? guestBed : social.length ? [social.shift()!] : [item(cfg, 'lounge', 'Guest lounge')],
        hub: 'hall',
      });
    }
    const unplacedStudy = guestBed.length && (twoRows || loud.length) ? study : [];
    const leftover = [...social, ...g, ...unplacedStudy];
    for (const f of floors.slice(1)) {
      const items = [...f.front, ...f.rear, ...(cells.length === 1 ? leftover : [])].filter((i) => i.kind !== 'stair' && i.kind !== 'lift');
      const lounge = take(items, (i) => i.kind === 'lounge', 1);
      const master = take(items, isMaster, 1);
      const beds = take(items, (i) => i.kind === 'bedroom');
      const baths = take(items, (i) => i.kind === 'bathroom' || i.kind === 'wc');
      const rest = items;
      // The master suite across the quiet back; bedrooms in the front corners (balconies to the street), then the back
      // right, then the middle. Every bedroom has its own ensuite in a strip along its outer wall.
      const ensuite = (xs: Item[]) => xs.map((i) => (i.kind === 'bedroom' ? { ...i, withEnsuite: true } : i));
      if (twoRows) {
        // Two rows: the master suite in the middle row beside the landing, bedrooms in the front corners.
        const fl2 = ensuite(beds.splice(0, 1)); const fr2 = ensuite(beds.splice(0, 1));
        const ms = master.length ? master : ensuite(beds.splice(0, 1));
        // The front-right bedroom is too narrow for an ensuite strip: its ensuite sits behind it, at the top of the
        // right-hand stack, with the shared bathroom after it.
        const frEns = fr2[0] && R - 1.8 < 3.0 ? [{ ...item(cfg, 'ensuite', `${fr2[0].name} ensuite`) }] : [];
        cells.push({ fl: fl2.length ? fl2 : rest.splice(0, 1), fr: fr2.length ? fr2 : rest.splice(0, 1), ml: ms, mlSuite: true, mr: [...frEns, ...baths.splice(0, 1), ...beds, ...baths, ...rest], bl: [], br: [], hub: 'lounge' });
        (cells[cells.length - 1] as Cells & { loungeItem?: Item }).loungeItem = lounge[0];
        continue;
      }
      const bl = master.length ? master : ensuite(beds.splice(0, 1));
      // Over a living pavilion there is only its roof.
      const fl = v.pavilion ? [] : ensuite(beds.splice(0, 1)); const fr = ensuite(beds.splice(0, 1));
      const br = ensuite(beds.splice(0, 1)); const ml = beds.splice(0, 1);
      // With every bedroom ensuite, one bathroom stays shared (for the family lounge and guests) in the middle row.
      const shared = baths.splice(0, 1);
      const extra = [...beds, ...rest];
      const frEns = fr[0] && fr[0].kind === 'bedroom' && R - 1.8 < 3.0 ? [item(cfg, 'ensuite', `${fr[0].name} ensuite`)] : [];
      // A middle cell left over in front of the master suite becomes its private sitting room (the ground floor
      // already has the study), rather than a second study.
      const mlRoom = ml.length ? [...ml, ...extra.splice(0, 1)] : extra.splice(0, 1);
      if (!mlRoom.length && master.length) mlRoom.push(item(cfg, 'lounge', "Master's lounge"));
      cells.push({
        fl: v.pavilion ? [] : fl.length ? fl : extra.splice(0, 1), fr: fr.length ? fr : extra.splice(0, 1),
        ml: mlRoom,
        mr: [...frEns, ...shared, ...extra.splice(0)],
        bl, br: br.length ? br : extra.splice(0, 1), hub: 'lounge',
      });
      (cells[cells.length - 1] as Cells & { loungeItem?: Item }).loungeItem = lounge[0];
    }
  }
  // Keep the middle row shallow: stores and the laundry move from the kitchen side to the other side while that helps.
  for (const k of cells) {
    if (k.mlSuite) continue;
    for (let guard = 0; guard < 4; guard++) {
      const i = k.mr.findIndex((x, n) => n > 0 && (x.kind === 'store' || x.kind === 'laundry'));
      // Only while it helps: the other side must still end up shallower than the kitchen side was.
      if (i < 0 || bandLength(k.mr, R) <= bandLength(k.ml, L) + 0.6 || bandLength(k.ml, L) + baseWidth(k.mr[i]!, L) >= bandLength(k.mr, R) - 1e-6) break;
      k.ml.push(...k.mr.splice(i, 1));
    }
  }
  // Beside a lift the hall only starts behind its shaft: upstairs the rooms that need the hall go to the back of that stack.
  if (hasLift) for (const k of cells.slice(1)) {
    const rank = (i: Item) => (i.kind === 'ensuite' ? 0 : i.kind === 'store' || i.kind === 'laundry' ? 2 : WET.has(i.kind) ? 3 : 1);
    k.mr = [...k.mr].sort((x, y) => rank(x) - rank(y) || y.target - x.target);
    const end = k.mr[k.mr.length - 1]; if (end && WET.has(end.kind) && end.kind !== 'ensuite') k.mr[k.mr.length - 1] = { ...end, pinEnd: true };
  }
  // A stack whose first room would fight the room in front of it (a bathroom behind an open kitchen) starts with a
  // store as a buffer, taken from the other side's stores when there are any.
  for (const k of cells) {
    if (k.mlSuite || !k.ml[0] || !k.fl[0] || affinity(k.fl[0].kind, k.ml[0].kind) > -2) continue;
    const i = k.mr.findIndex((x) => x.kind === 'store');
    k.ml.unshift(i >= 0 ? k.mr.splice(i, 1)[0]! : item(cfg, 'store', 'Store'));
  }
  // Empty cells get something useful (the block's floor is always filled).
  const fill = (xs: Item[], name: string, kind: RuledKind = 'study') => (xs.length ? xs : [item(cfg, kind, name)]);

  // ---- depths: the front row from its rooms, the middle row from its stacks (and the stair), the back from the suites
  const along = (xs: Item[], w: number) => bandLength(xs, w);
  const front = (xs: Item[], w: number) => Math.max(0, ...xs.map((i) => Math.max(i.minDim, i.target / w, i.min / w)));
  const f = round(Math.min(5.4, Math.max(v.frontDepthM ?? 3.6, ...cells.flatMap((k) => [front(k.fl, L), front(k.fr, R)]), wc.length ? 1.8 + 1.2 : 0)), 2);
  // A suite in the middle row: its room's target area across the column (less the ensuite strip), but never so deep that
  // the stair halls beside it would run past a passage's limit, as long as the room keeps its minimum area.
  const suiteLen = (xs: Item[], w: number) => Math.max(0, ...xs.map((i) => {
    const inner = Math.max(1, w - (w - 1.8 >= 3.6 ? 1.8 : ens.minDimM));
    const want = (isMaster(i) ? cfg.rooms.master.targetM2 : i.target) / inner;
    return Math.max(i.minDim, i.min / inner, Math.min(want, cfg.maxHousePassageM));
  }));
  const rowDepth = () => round(Math.max(S > 1 ? run : 2.4, ...cells.flatMap((k) => [k.mlSuite ? suiteLen(k.ml, L) : along(fill(k.ml, 'Study'), L), along(fill(k.mr, 'Store', 'store'), R)])), 2);
  let m = rowDepth();
  // A middle row past its limit (a bungalow's lobby running on, or beside the stair a landing needed behind it) first
  // lets its secondary rooms (stores, laundry, study, lounges, leisure) drop to their minimum size, and a bungalow then
  // every room in the side stacks; the band hands any spare length back when it is laid out.
  const limit = S > 1 ? cfg.maxHousePassageM : cfg.maxHouseHallM;
  const SECONDARY: ReadonlySet<RoomKind> = new Set(['store', 'laundry', 'study', 'lounge', 'gym', 'gaming', 'cinema']);
  const tighten = (ok: (i: Item) => boolean) => {
    const t = (xs: Item[]) => xs.map((i) => (!i.fixedW && ok(i) ? { ...i, target: i.min } : i));
    for (const k of cells) { if (!k.mlSuite) k.ml = t(k.ml); k.mr = t(k.mr); }
    m = rowDepth();
  };
  if (m > limit + 1e-6) tighten((i) => SECONDARY.has(i.kind));
  if (m > limit + 1e-6) tighten((i) => (S === 1 ? true : i.kind === 'kitchen'));
  // Beside the stair the halls stay short: a middle row deeper than a passage may run gets a proper landing behind.
  if (S > 1 && m > cfg.maxHousePassageM + 1e-6) m = round(Math.max(m, run + (hasLift ? Math.max(1.6, cfg.corridorM) : cfg.corridorM)), 2);
  if (S === 1 && m > cfg.maxHouseHallM + 1e-6) return null;
  // Back row: two suites, the left one from the house's side to the middle of the centre column, the right one on to
  // the other side, each wider by however far the wing runs past that side. A bedroom gives up a strip on its outer
  // side for the ensuite and wardrobe; other rooms take the whole width.
  const backIt = (k: Cells, s: number): [Item, Item] => [
    fill(k.bl, s === 0 && S > 1 ? 'Family room' : 'Study', s === 0 && S > 1 ? 'lounge' : 'study')[0]!,
    fill(k.br, 'Study')[0]!,
  ];
  const areaOf = (i: Item) => (i.kind === 'master' ? cfg.rooms.master.targetM2 : i.target);
  const strip = (i: Item, w: number) => (i.kind === 'master' || i.kind === 'bedroom' ? (w - 1.8 >= 3.6 ? Math.max(ens.minDimM, 1.8) : ens.minDimM) : 0);
  const depthFor = (eL: number, e: number) => round(Math.min(5.0, Math.max(3.6, ...cells.flatMap((k, s) => backIt(k, s).map((i, n) => {
    const w = n === 0 ? split + eL : W - split + e;
    return Math.max(i.minDim, areaOf(i) / Math.max(1, w - strip(i, w)));
  })))), 2);
  // The back wing runs past the side walls (both sides for a T, one for an L), but only as far as its rooms can use
  // (a room up to 1.6 times its target area), and at least 1.2 m so the form still reads.
  const spare = Math.max(0, envelope.w - W);
  const maxL = twoRows || !v.wingBoth ? 0 : round(Math.min(v.wing / 2, spare / 2), 2);
  const maxR = twoRows ? 0 : v.wingBoth ? maxL : round(Math.min(v.wing, spare), 2);
  let b = twoRows ? 0 : depthFor(maxL, maxR);
  let eL = maxL; let e = maxR;
  if (b > 0 && maxR > 0) {
    const need = (w0: number, n: 0 | 1) => Math.max(0, ...cells.map((k, s) => {
      const i = backIt(k, s)[n];
      const want = Math.max(i.minDim, (1.6 * areaOf(i)) / b);
      return want + strip(i, want + 1.8) - w0;
    }));
    const ext = (x: number, max: number) => round(Math.min(max, Math.max(Math.min(1.2, max), x)), 2);
    if (v.wingBoth) eL = e = ext(Math.max(need(split, 0), need(W - split, 1)), maxL);
    else e = ext(need(W - split, 1), maxR);
    b = depthFor(eL, e);
  }
  // Form: the living-room column projects in front of the rest (the entrance sits in the recess beside it).
  const p = round(v.project, 2);
  if (fy0 + p + f + m + b > envelope.y + envelope.d + 1e-6) return null;
  // A bedroom in a side stack is as deep as the column is wide allows, at most 1.6 : 1 (a 5.4 m column with a 2.7 m
  // bedroom reads as a strip). Where the plot's depth, the hall limit and the coverage limit all allow, the middle row
  // deepens to give it that; the band hands the extra to the bedroom first.
  const proportioned = (xs: Item[], w: number) => xs.map((i) => (!i.fixedW && !i.withEnsuite && (i.kind === 'bedroom' || i.kind === 'master')
    ? { ...i, target: Math.max(i.target, (w * w) / BEDROOM_RATIO) } : i));
  const mPref = round(Math.max(m, ...cells.flatMap((k) => [k.mlSuite ? 0 : along(proportioned(fill(k.ml, 'Study'), L), L), along(proportioned(fill(k.mr, 'Store', 'store'), R), R)])), 2);
  const coverUpper = (W + eL + e) * (p + f + mPref + b) + (brief.bq ? cfg.outbuilding.roomD * (cfg.outbuilding.roomW + cfg.outbuilding.showerW) : 0);
  if (mPref > m + 1e-6 && mPref <= (S > 1 ? cfg.maxHousePassageM : cfg.maxHouseHallM) && m <= (S > 1 ? cfg.maxHousePassageM : cfg.maxHouseHallM)
    && fy0 + p + f + mPref + b <= envelope.y + envelope.d + 1e-6
    && coverUpper <= (cfg.maxCoveragePct / 100) * plot.widthM * plot.depthM) m = mPref;

  const x0 = round(envelope.x + eL, 3); const yF = fy0; const yFC = round(fy0 + p, 3); const yM = round(yFC + f, 3); const yB = round(yM + m, 3);
  const bk = (id: string, name: string, r: Rect): Block => ({ id, name, kind: 'house', storeys: S, ...roundRect(r), ridge: r.w >= r.d ? 'x' : 'y' });
  const xC0 = round(x0 + L, 3);
  let houseBlocks: Block[] = p > 0
    ? [bk('b1', 'Living wing', { x: x0, y: yF, w: L, d: p + f + m }), bk('b2', 'House', { x: xC0, y: yFC, w: W - L, d: f + m })]
    : [bk('b1', 'House', { x: x0, y: yF, w: W, d: f + m })];
  if (v.entryCourt) {
    const right = round(xC0 + c, 3);
    houseBlocks = [
      bk('b1', 'Living wing', { x: x0, y: yF, w: L, d: p + f + m }),
      bk('b2', 'Entrance and hall', { x: xC0, y: yFC, w: c, d: f + m }),
      bk('b3', 'Dining wing', { x: right, y: yF, w: R, d: p + f + m }),
    ];
  }
  const wingBlock = () => bk('b4', 'Bedroom wing', { x: x0 - eL, y: yB, w: W + eL + e, d: b });
  if (v.pavilion) {
    // A single-storey living pavilion in front; the two-storey house is the hall-and-dining block and the rows behind.
    houseBlocks = [
      { ...bk('b1', 'Living pavilion', { x: x0, y: yF, w: L, d: p + f }), storeys: 1 },
      bk('b2', 'House', { x: xC0, y: yFC, w: W - L, d: f }),
      ...(eL + e > 0 && b > 0 ? [bk('b3', 'Main house', { x: x0, y: yM, w: W, d: m }), wingBlock()] : [bk('b3', 'Main house', { x: x0, y: yM, w: W, d: m + b })]),
    ];
  } else if (b > 0) {
    if (p === 0 && e === 0) houseBlocks = [bk('b1', 'House', { x: x0, y: yF, w: W, d: f + m + b })];
    else houseBlocks.push(wingBlock());
  }
  const rooms: Placed[] = [];
  const put = (kind: RoomKind, name: string, s: number, r: Rect) => { if (r.w > 0.05 && r.d > 0.05) rooms.push({ kind, name, storey: s, block: 'b1', ...roundRect(r) }); };
  const xL = x0; const xC = round(x0 + L, 3); const xR = round(xC + c, 3); const xS = round(x0 + split, 3);
  // A stack of rooms front to back in a column (the centre is on `side`).
  const stack = (items: Item[], x: number, w: number, s: number, side: 'start' | 'end') => {
    for (const p of layBand(items, { a: yM, b: x, la: m, lb: w }, side, cfg, { big: null, small: { kind: 'store', name: 'Store' } })) {
      put(p.item.kind, p.item.name, s, { x: p.r.b, y: p.r.a, w: p.r.lb, d: p.r.la });
      if (p.ensuite) put('ensuite', ensuiteName(p.item), s, { x: p.ensuite.b, y: p.ensuite.a, w: p.ensuite.lb, d: p.ensuite.la });
    }
  };
  // A suite: the room on the inner side (towards the centre), its ensuite and wardrobe in a strip on the outer side.
  const suite = (it: Item | undefined, x: number, w: number, y: number, d: number, s: number, innerRight: boolean) => {
    if (!it) return;
    const wantsEns = !!it.withEnsuite || it.kind === 'master';
    // A 1.8 m strip, or the 1.5 m minimum when the room would otherwise be narrower than 3.6 m.
    const strip = round(w - 1.8 >= 3.6 ? Math.max(ens.minDimM, 1.8) : ens.minDimM, 2);
    const bedroomish = it.kind === 'master' || it.kind === 'bedroom';
    if (!bedroomish || w - strip < Math.max(it.minDim, 3.0)) { put(it.kind, it.name, s, { x, y, w, d }); return; }
    const sx = innerRight ? x : x + w - strip; const rx = innerRight ? x + strip : x;
    put(it.kind, it.name, s, { x: rx, y, w: w - strip, d });
    if (wantsEns) {
      const ed = round(Math.min(d - 1.2, Math.max(ens.minDimM, ens.targetM2 / strip)), 2);
      put('ensuite', it.kind === 'master' ? 'Ensuite' : `${it.name} ensuite`, s, { x: sx, y: innerRight ? y + d - ed : y, w: strip, d: ed });
      put('store', it.kind === 'master' ? 'Walk-in wardrobe' : 'Wardrobe', s, { x: sx, y: innerRight ? y : y + ed, w: strip, d: d - ed });
    } else {
      put('store', 'Wardrobe', s, { x: sx, y, w: strip, d });
    }
  };
  // One room filling a front-row cell (a bedroom upstairs may take an ensuite along its outer side).
  const cell = (xs: Item[], x: number, w: number, y: number, d: number, s: number, outerLeft: boolean, fallback: string) => {
    const it = xs[0] ?? item(cfg, 'study', fallback);
    if (it.withEnsuite) { suite(it, x, w, y, d, s, outerLeft); return; }
    put(it.kind, it.name, s, { x, y, w, d });
  };
  cells.forEach((k, s) => {
    // Front row: the living-room column runs forward by the projection; the hall and the right column start behind it.
    // Upstairs the living wing's projection is a loggia (a covered terrace under the wing's roof): the room behind it
    // starts on the house's front line, so it is no deeper than the rooms beside it.
    if (!(v.pavilion && s > 0)) cell(k.fl, xL, L, s > 0 ? yFC : yF, s > 0 ? f : p + f, s, true, 'Study');
    const courtSide = v.entryCourt && s === 0;
    cell(k.fr, xR, R, courtSide ? yF : yFC, courtSide ? f + p : f, s, false, 'Study');
    if (s === 0) {
      // The entrance hall; the guest WC in its front corner on the side away from food.
      const foodLeft = open; const foodRight = k.fr[0]?.kind === 'dining' || k.fr[0]?.kind === 'kitchen';
      if (wc.length) {
        // A bungalow's guest WC: the hall's front corner (a window to the street), on the side away from food.
        const wcX = foodLeft && !foodRight ? xR - 1.2 : xC;
        put('wc', wc[0]!.name, 0, { x: wcX, y: yFC, w: 1.2, d: 1.8 });
        put('corridor', 'Entrance hall', 0, { x: wcX === xC ? xC + 1.2 : xC, y: yFC, w: c - 1.2, d: 1.8 });
        put('corridor', 'Hall', 0, { x: xC, y: yFC + 1.8, w: c, d: f - 1.8 });
      } else {
        put('corridor', 'Entrance hall', 0, { x: xC, y: yFC, w: c, d: f });
      }
    } else {
      const li = (k as Cells & { loungeItem?: Item }).loungeItem;
      put('lounge', li && li.name !== 'Upstairs lounge' ? li.name : 'Family lounge', s, { x: xC, y: yFC, w: c, d: f });
    }
    // Middle row: the side stacks, and the lobby or the stair with a hall each side.
    if (k.mlSuite) suite(k.ml[0], xL, L, yM, m, s, !k.mlOuter);
    else stack(fill(k.ml, 'Study'), xL, L, s, 'end');
    stack(fill(k.mr, 'Store', 'store'), xR, R, s, 'start');
    if (S === 1) {
      put('corridor', 'Bedroom lobby', 0, { x: xC, y: yM, w: c, d: m });
    } else {
      // The stair with a short hall each side; behind them (when the row is deeper than the stair) a cross landing that
      // reaches the back row, or in a two-row house a store. The halls never run on past the stair.
      const sx = round(xC + 1.2, 3);
      const deep = m - run >= Math.min(1.0, cfg.corridorM) - 1e-6 && m > cfg.maxHousePassageM;
      const hallD = deep ? run : m;
      put('corridor', s === 0 ? 'Stair hall' : 'Landing', s, { x: xC, y: yM, w: 1.2, d: hallD });
      put('stair', 'Stair', s, { x: sx, y: yM, w: stairW, d: deep ? run : m });
      if (hasLift) {
        // The lift at the front of the right-hand side, opening onto the hall; a short hall behind it.
        put('lift', 'Lift', s, { x: sx + stairW, y: yM, w: 2.4, d: 2.4 });
        put('corridor', s === 0 ? 'Stair hall' : 'Landing', s, { x: sx + stairW, y: yM + 2.4, w: 2.4, d: hallD - 2.4 });
      } else {
        put('corridor', s === 0 ? 'Stair hall' : 'Landing', s, { x: sx + stairW, y: yM, w: 1.2, d: hallD });
      }
      const closet = twoRows && !hasLift;
      if (deep) put(closet ? 'store' : 'corridor', closet ? (s === 0 ? 'Store' : 'Linen cupboard') : s === 0 ? 'Back hall' : 'Back landing', s, { x: xC, y: yM + run, w: c, d: m - run });
    }
    // Back row: two suites opening off the end of the lobby.
    if (twoRows) return;
    const blIt = fill(k.bl, s === 0 && S > 1 ? 'Family room' : 'Study', s === 0 && S > 1 ? 'lounge' : 'study')[0];
    const brIt = fill(k.br, 'Study')[0];
    suite(blIt, xL - eL, xS - xL + eL, yB, b, s, true);
    suite(brIt, xS, x0 + W + e - xS, yB, b, s, false);
  });
  // Each room belongs to the volume that contains it.
  const inside = (r: Rect, k: Rect) => r.x >= k.x - 1e-3 && r.y >= k.y - 1e-3 && r.x + r.w <= k.x + k.w + 1e-3 && r.y + r.d <= k.y + k.d + 1e-3;
  for (const r of rooms) { const k = houseBlocks.find((x) => inside(r, x)); if (!k) return null; r.block = k.id; }
  let placed = rooms;
  let blocks = houseBlocks;
  if (v.mirror) {
    const flip = flipIn(envelope); blocks = blocks.map(flip); placed = placed.map(flip);
  }
  return finish(plot, brief, cfg, site, { key: v.key, name: v.name, blurb: v.blurb, typology: 'hub' }, blocks, placed);
}

/** Turned round across the ground it may stand on. */
const flipIn = (e: Rect) => <T extends Rect>(r: T): T => ({ ...r, x: round(e.x + e.w - (r.x - e.x) - r.w, 3) });

/**
 * Narrow houses (two or three storeys on plots too narrow for a hub plan): the house is planned front to back in three
 * zones across its width, with the circulation down one side, the classic narrow-plot plan. Ground: living room
 * beside the entrance hall (guest WC at its back corner); dining room beside the stair; kitchen and stores across the
 * back. Upstairs: the master suite at the front, the family lounge beside the stair, bedrooms across the back. Rooms
 * open off the hall, the lounge or the landing; no passage is longer than the stair.
 */
function narrowPlan(plot: Plot, brief: DesignBrief, cfg: DesignConfig, mirror: boolean): Design | null {
  // As narrow as the rooms allow: 9.6 m first, then wider where a bigger brief needs it and the plot has the width.
  // On a wide plot this is the side-garden house: one deep block along one boundary, the rest of the width left open.
  // A half plot (about 6 m between the side setbacks) gets a townhouse as wide as the land allows, 6 m at the least.
  const env = siteFrame(plot, brief, cfg).envelope;
  const widths = env.w < 9.6 && env.w >= 6 ? [Math.floor(env.w * 10) / 10] : [9.6, 10.8, 12];
  // Where the rooms at their usual sizes come out a little too narrow (four ensuite bedrooms upstairs), the same plan
  // with rooms 5 or 10% larger is tried before giving up: the bands deepen and the rooms clear their minimum widths.
  for (const k of cfg.sizeScale === undefined ? [1, 1.05, 1.1] : [1]) for (const width of widths) {
    const d = narrowPlanAt(plot, brief, k === 1 ? cfg : scaleRooms(cfg, k), mirror, width);
    if (d && !d.checks.some((c) => c.status === 'fail')) return d;
  }
  return null;
}
/**
 * The end of a narrow house's back row lies behind the stair, so a bathroom there opens only off the room beside it.
 * Downstairs, where there is a guest WC for everyone else, it becomes that guest room's ensuite; upstairs a wide room
 * takes the corner and the bathroom moves in front of the lounge or landing.
 */
function clearOfStair(items: Item[], ground: boolean): Item[] {
  const last = items[items.length - 1];
  if (!last || (last.kind !== 'bathroom' && last.kind !== 'wc')) return items;
  const bed = ground && last.kind === 'bathroom' ? items.find((i) => i.kind === 'bedroom') : undefined;
  if (bed) return [...items.filter((i) => i !== bed && i !== last), bed, { ...last, kind: 'ensuite', name: ensuiteName(bed) }];
  const wide = items.map((i) => i.kind).findLastIndex((k) => k === 'bedroom' || k === 'master' || k === 'study' || k === 'lounge');
  return wide < 0 ? items : [...items.slice(0, wide), ...items.slice(wide + 1), items[wide]!];
}
function narrowPlanAt(plot: Plot, brief: DesignBrief, cfg: DesignConfig, mirror: boolean, width: number, runM = cfg.stair.minRunM): Design | null {
  if (!isHouse(brief.type) || brief.storeys < 2) return null;
  const { envelope: site, fy0 } = siteFrame(plot, brief, cfg);
  const envelope = cmInside(site);
  const floors = programme(cfg, brief);
  const S = floors.length;
  const stairW = cfg.stair.widthM; const run = runM;
  const side = 2.4; // the circulation column: hall, then stair and stair hall
  const W = round(Math.min(envelope.w, width), 2);
  if (width > 9.6 && envelope.w < width - 1e-6) return null;
  const wMain = round(W - side, 2);
  if (wMain < 3.6) return null;
  const g = [...floors[0]!.front, ...floors[0]!.rear].filter((i) => i.kind !== 'stair' && i.kind !== 'lift');
  const take = (pred: (i: Item) => boolean) => { const out = g.filter(pred); for (const x of out) g.splice(g.indexOf(x), 1); return out; };
  const living = take((i) => i.kind === 'living' || i.kind === 'living-kitchen');
  const dining = take((i) => i.kind === 'dining');
  const wc = take((i) => i.kind === 'wc');
  const kitchenEtc = take((i) => i.kind === 'kitchen' || i.kind === 'store' || i.kind === 'laundry');
  const z1g = [...living, ...take((i) => i.kind === 'lounge')];
  const z2g = dining.length ? dining : [item(cfg, 'lounge', 'Family lounge')];
  const z3g = [...kitchenEtc, ...g]; // the rest of the ground floor (a guest room, study) at the back
  const uppers = floors.slice(1).map((f) => {
    const items = [...f.front, ...f.rear].filter((i) => i.kind !== 'stair' && i.kind !== 'lift');
    const mi = items.findIndex((i) => !!i.withEnsuite || i.kind === 'master');
    // The master suite faces the street; its ensuite takes the side column beside it (not in front of it).
    const m = mi >= 0 ? items.splice(mi, 1)[0]! : null;
    const z1: Item[] = m ? [{ ...m, withEnsuite: false, target: cfg.rooms.master.targetM2 }] : [];
    // A wide front would stretch the master into a strip across the house: a back bedroom joins it there instead
    // (at the street corner, the master beside its ensuite), when there are two or more at the back.
    const backBeds = items.filter((i) => i.kind === 'bedroom');
    if (m && backBeds.length >= 2 && wMain - bandLength(z1, 3.6) >= Math.max(cfg.rooms.bedroom.minDimM, cfg.rooms.bedroom.minM2 / 3.6) + 0.3) {
      const bed = backBeds[backBeds.length - 1]!;
      items.splice(items.indexOf(bed), 1);
      z1.unshift(bed);
    }
    const li = items.findIndex((i) => i.kind === 'lounge');
    const z2 = li >= 0 ? items.splice(li, 1).map((l) => ({ ...l, name: 'Family lounge' })) : [item(cfg, 'lounge', 'Family lounge')];
    const wet = m?.withEnsuite ? [item(cfg, 'ensuite', 'Ensuite')] : items.filter((i) => WET.has(i.kind)).slice(0, 1);
    return { z1, z1side: wet, z2, z3: items.filter((i) => !wet.includes(i)) };
  });
  const across = (xs: Item[], depth: number) => bandLength(xs, depth);
  // Zone depths: the stair sets the middle; the front and back take what their rooms need across the width.
  const Z2 = run;
  const need = (xs: Item[], w: number) => Math.max(0, ...xs.map((i) => Math.max(i.minDim, i.target / w, i.min / w)));
  // Rounded up to the centimetre: rounding down left the front room a few millimetres too long for the width, and
  // the whole plan was thrown away (no design at all for a 3- or 5-bedroom house on a 12 m plot).
  const Z1 = Math.ceil(Math.max(3.6, need(z1g, wMain), ...uppers.map((u) => need(u.z1, wMain)), wc.length ? 1.8 + 1.2 : 0) * 100 - 1e-6) / 100;
  let Z3 = 3.0;
  for (const xs of [z3g, ...uppers.map((u) => u.z3)]) for (let d = 3.0; d <= 8.01; d += 0.3) { if (across(xs, d) <= W + 1e-6) { Z3 = Math.max(Z3, d); break; } if (d > 7.9) return null; }
  Z3 = round(Z3, 2);
  if (fy0 + Z1 + Z2 + Z3 > envelope.y + envelope.d + 1e-6) return null;
  // Every front and middle band must fit its width.
  if ([z1g, z2g, ...uppers.flatMap((u) => [u.z1, u.z2])].some((xs) => across(xs, Z1) > wMain + 1e-6)) return null;
  const x0 = envelope.x; const y1 = fy0; const y2 = round(fy0 + Z1, 3); const y3 = round(y2 + Z2, 3);
  const xs = round(x0 + wMain, 3);
  const block: Block = { id: 'b1', name: 'House', kind: 'house', storeys: S, ...roundRect({ x: x0, y: y1, w: W, d: Z1 + Z2 + Z3 }), ridge: 'y' };
  const rooms: Placed[] = [];
  const put = (kind: RoomKind, name: string, st: number, r: Rect) => rooms.push({ kind, name, storey: st, block: block.id, ...roundRect(r) });
  const lay = (items: Item[], x: number, w: number, y: number, d: number, sideC: 'start' | 'end', st: number, filler: Filler) => {
    for (const p of layBand(items, { a: x, b: y, la: w, lb: d }, sideC, cfg, filler)) {
      put(p.item.kind, p.item.name, st, { x: p.r.a, y: p.r.b, w: p.r.la, d: p.r.lb });
      if (p.ensuite) put('ensuite', ensuiteName(p.item), st, { x: p.ensuite.a, y: p.ensuite.b, w: p.ensuite.la, d: p.ensuite.lb });
    }
  };
  const none: Filler = { big: null, small: null };
  for (let st = 0; st < S; st++) {
    const u = st > 0 ? uppers[st - 1]! : null;
    // Front: the main room across most of the width, the hall (or a bathroom upstairs) down the side.
    lay(u ? (u.z1.length ? u.z1 : [item(cfg, 'bedroom', 'Bedroom')]) : z1g, x0, wMain, y1, Z1, 'end', st, none);
    if (!u && wc.length) {
      // The guest WC takes the street corner of the column (its window on two outside walls); the hall beside it runs
      // down to the stair's foot, so the stair is entered from its end, never from its side onto the steps.
      put('corridor', 'Entrance hall', 0, { x: xs, y: y1, w: side - 1.2, d: 1.8 });
      put('wc', wc[0]!.name, 0, { x: xs + side - 1.2, y: y1, w: 1.2, d: 1.8 });
      put('corridor', 'Hall', 0, { x: xs, y: y1 + 1.8, w: side, d: Z1 - 1.8 });
    } else if (!u) {
      put('corridor', 'Entrance hall', 0, { x: xs, y: y1, w: side, d: Z1 });
    } else if (u.z1side.length) {
      // Down the side column, front to back: the bathroom at the street wall (its window), a linen store behind.
      for (const p of layBand(u.z1side, { a: y1, b: xs, la: Z1, lb: side }, 'start', cfg, { big: null, small: { kind: 'store', name: 'Walk-in wardrobe' } })) {
        put(p.item.kind, p.item.name, st, { x: p.r.b, y: p.r.a, w: p.r.lb, d: p.r.la });
      }
    } else {
      put('store', 'Linen store', st, { x: xs, y: y1, w: side, d: Z1 });
    }
    // Middle: the dining room or family lounge beside the stair and its hall or landing. It keeps the whole width: it is
    // lit from the outside side wall at one end and opens off the hall or landing at the other, and the rooms behind
    // open off it (a room put between it and the landing would cut it off).
    lay(u ? u.z2 : z2g, x0, wMain, y2, Z2, 'start', st, none);
    put('stair', 'Stair', st, { x: xs + side - stairW, y: y2, w: stairW, d: run });
    put('corridor', st === 0 ? 'Stair hall' : 'Landing', st, { x: xs, y: y2, w: side - stairW, d: run });
    // Back: kitchen and stores below, bedrooms above, across the width.
    const back = u ? u.z3 : z3g;
    // Spare length at the back becomes a study: each floor already has its living room or family lounge in front.
    lay(back.length ? clearOfStair(arrange(back, u ? 'lounge' : z2g[0]!.kind), !u && wc.length > 0) : [item(cfg, 'study', 'Study')], x0, W, y3, Z3, 'start', st, { big: { kind: 'study', name: 'Study' }, small: { kind: 'store', name: 'Linen store' } });
  }
  let blocks = [block]; let placed = rooms;
  if (mirror) {
    const flip = flipIn(envelope); blocks = blocks.map(flip); placed = placed.map(flip);
  }
  const d = finish(plot, brief, cfg, site, {
    key: mirror ? 'narrow-house-r' : 'narrow-house', name: 'Narrow house', typology: 'hub',
    blurb: 'For a narrow plot: the living room at the front beside the entrance hall, the dining room beside the stair, the kitchen across the back; upstairs the master suite faces the street and the bedrooms open off the family lounge.',
  }, blocks, placed);
  // On a plot wide enough for the other house plans this is the side-garden alternative, not the first choice: its
  // master bedroom faces the street, where the others put it at the quiet back.
  if (envelope.w - W >= 3) {
    d.review = { ...d.review, score: d.review.score - 6, considerations: [...d.review.considerations, 'The master bedroom faces the street; on a plot this wide the other layouts keep it at the quiet back.'] };
  }
  return d;
}

/** A boys' quarters at a back corner of the buildable area, kept clear of the house; null when it does not fit. */
function outbuildingFor(plot: Plot, cfg: DesignConfig, envelope: Rect, house: Block[]): { block: Block; rooms: Placed[] } | null {
  const o = cfg.outbuilding;
  const W = round(o.roomW + o.showerW, 3); const D = o.roomD;
  const houseM2 = house.reduce((s, b) => s + b.w * b.d, 0);
  if (((houseM2 + W * D) / (plot.widthM * plot.depthM)) * 100 > cfg.maxCoveragePct) return null;
  const y = round(envelope.y + envelope.d - D, 3);
  for (const x of [round(envelope.x + envelope.w - W, 3), envelope.x]) {
    const r: Rect = { x, y, w: W, d: D };
    if (r.y < envelope.y - 1e-6 || r.x < envelope.x - 1e-6) continue;
    if (!house.every((b) => clearance(b, r) >= o.gapM - 1e-6)) continue;
    const block: Block = { id: 'bq', name: "Boys' quarters", kind: 'outbuilding', storeys: 1, ...r, ridge: 'x' };
    // The shower sits on the outer side, so the room's door and window face into the plot.
    const showerFirst = x === envelope.x;
    const roomX = showerFirst ? round(x + o.showerW, 3) : x;
    const showerX = showerFirst ? x : round(x + o.roomW, 3);
    return {
      block,
      rooms: [
        { kind: 'bedroom', name: "Boys' quarters room", storey: 0, block: block.id, x: roomX, y, w: o.roomW, d: D },
        { kind: 'bathroom', name: "Boys' quarters shower and WC", storey: 0, block: block.id, x: showerX, y, w: o.showerW, d: D },
      ],
    };
  }
  return null;
}

/** The rooms that stand across the garden, in one row along the back of the land; null when the row does not fit. */
function gardenBuilding(plot: Plot, brief: DesignBrief, cfg: DesignConfig, envelope: Rect, others: Block[]): { block: Block; rooms: Placed[] } | null {
  const xs = gardenRooms(brief).slice(0, brief.garden).map((x) => homeItem(cfg, x.key, x.name));
  if (!xs.length) return null;
  const D = 4.2; const wide = xs.map((i) => round(Math.max(i.minDim, i.target / D), 2)); const wet = xs.length > 1 ? 1.5 : 0;
  const W = round(wide.reduce((s, w) => s + w, 0) + wet, 3); const y = round(envelope.y + envelope.d - D, 3);
  if (W > envelope.w + 1e-6 || ((others.reduce((s, b) => s + b.w * b.d, 0) + W * D) / (plot.widthM * plot.depthM)) * 100 > cfg.maxCoveragePct) return null;
  for (const x0 of [envelope.x, round(envelope.x + envelope.w - W, 3), round(envelope.x + (envelope.w - W) / 2, 3)]) {
    const r: Rect = { x: x0, y, w: W, d: D };
    if (!others.every((b) => clearance(b, r) >= (b.kind === 'outbuilding' ? 1 : cfg.outbuilding.gapM) - 1e-6)) continue;
    const block: Block = { id: 'garden', name: 'Garden building', kind: 'outbuilding', storeys: 1, ...r, ridge: 'x' };
    let x = x0; const rooms: Placed[] = xs.map((i, k) => { const p: Placed = { kind: i.kind, name: i.name, storey: 0, block: block.id, x, y, w: wide[k]!, d: D }; x = round(x + wide[k]!, 3); return p; });
    if (wet) rooms.push({ kind: 'bathroom', name: 'Garden shower and WC', storey: 0, block: block.id, x, y, w: round(x0 + W - x, 3), d: D });
    return { block, rooms };
  }
  return null;
}

/** Spare space is called a study only as often as studies were asked for; the rest is a spare room. */
function nameStudies<T extends { kind: RoomKind; name: string }>(rooms: T[], brief: DesignBrief): T[] {
  let n = roomCount(brief, 'study'), k = 0, spare = 0;
  return rooms.map((r) => {
    if (r.kind !== 'study' || !/^Study( \d)?$/.test(r.name)) return r;
    if (n > 0) { n--; k++; return { ...r, name: k > 1 ? `Study ${k}` : 'Study' }; }
    spare++; return { ...r, name: spare > 1 ? `Spare room ${spare}` : 'Spare room' };
  });
}

/** Clear distance between two rectangles (0 when they touch or overlap). */
function clearance(a: Rect, b: Rect): number {
  const dx = Math.max(0, b.x - (a.x + a.w), a.x - (b.x + b.w));
  const dy = Math.max(0, b.y - (a.y + a.d), a.y - (b.y + b.d));
  return Math.hypot(dx, dy);
}

/** Everything after the rooms are placed: outbuilding, parking, walls, openings, metrics, checks and the review. */
function finish(plot: Plot, brief: DesignBrief, cfg: DesignConfig, envelopeIn: Rect,
  meta: { key: string; name: string; blurb: string; typology: Design['typology']; shape?: Shape }, houseBlocksIn: Block[], placedIn: Placed[]): Design {
  let envelope = envelopeIn, houseBlocks = houseBlocksIn, placed = placedIn;
  if (brief.site) {
    // Centred on the ground the person chose.
    const box = bbox(houseBlocks); const z = siteFrame(plot, brief, cfg).envelope;
    const bent = bends(meta.shape); // a bent house was placed on the chosen ground by its own maker
    const dx = bent ? 0 : round(Math.max(z.x - box.x, Math.min(z.x + z.w - box.x - box.w, z.x + z.w / 2 - box.x - box.w / 2)), 2), dy = bent ? 0 : round(Math.max(z.y - box.y, Math.min(z.y + z.d - box.y - box.d, z.y + z.d / 2 - box.y - box.d / 2)), 2);
    if (dx || dy) { const move = <T extends Rect>(r: T): T => ({ ...r, x: round(r.x + dx, 3), y: round(r.y + dy, 3) }); houseBlocks = houseBlocks.map(move); placed = placed.map(move); }
    envelope = buildingLines(plot, cfg);
    if (meta.shape?.kind === 'split' && (dx || dy)) meta = { ...meta, shape: { ...meta.shape, steps: { ...meta.shape.steps, x: round(meta.shape.steps.x + dx, 3), y: round(meta.shape.steps.y + dy, 3) } } };
  }
  const blocks = [...houseBlocks];
  const all = [...placed];
  if (brief.bq) {
    const bq = outbuildingFor(plot, cfg, envelope, bends(meta.shape) ? groundRects({ blocks: houseBlocks, shape: meta.shape }).map((r) => ({ ...houseBlocks[0]!, ...r })) : houseBlocks);
    if (bq) { blocks.push(bq.block); all.push(...bq.rooms); }
  }
  if (brief.garden) {
    const g = gardenBuilding(plot, brief, cfg, envelope, [...blocks.filter((b) => b.kind === 'outbuilding'), ...(bends(meta.shape) ? groundRects({ blocks: houseBlocks, shape: meta.shape }).map((r) => ({ ...houseBlocks[0]!, ...r })) : houseBlocks)]);
    if (g) { blocks.push(g.block); all.push(...g.rooms); }
  }
  const rooms: Room[] = (isHouse(brief.type) ? nameStudies(all, brief) : all).map((r, i) => ({ id: `r${i + 1}`, ...r }));
  const storeys = Math.max(...houseBlocks.map((b) => b.storeys));
  const bq = blocks.some((b) => b.id === 'bq');
  const id = isHouse(brief.type) ? `${meta.key}-${storeys}s-${brief.bedrooms}b${bq ? '-bq' : ''}${brief.garden ? `-gp${brief.garden}` : ''}` : `${brief.type}-${meta.key}-${storeys}s-${brief.units}u`;
  return assemble(plot, brief, cfg, envelope, blocks, rooms, { id, name: meta.name, blurb: meta.blurb, typology: meta.typology, edits: 0, ...(meta.shape ? { shape: meta.shape } : {}) });
}

/** A car space on the open ground nearest the street, clear of every building and of the other cars. */
function parkingSpot(plot: Plot, cfg: DesignConfig, blocks: Block[], taken: Rect[]): Rect | null {
  const { widthM: w, depthM: d } = cfg.parking; const main = bbox(blocks.filter((b) => b.kind === 'house'));
  let best: { r: Rect; s: number } | null = null;
  for (let y = 0.3; y + d <= plot.depthM - 0.3; y += 0.25) for (let x = 0.3; x + w <= plot.widthM - 0.3; x += 0.25) {
    const r = { x: round(x, 2), y: round(y, 2), w, d };
    if (blocks.some((b) => clearance(r, b) < 0.3) || taken.some((t) => clearance(r, t) < 0.29)) continue;
    // Near the street, to one side of the house rather than across its front door; a car must be able to drive straight in.
    if (blocks.some((b) => x < b.x + b.w + 0.2 && x + w > b.x - 0.2 && b.y < y)) continue;
    const s = -y * 2 - Math.abs(x - main.x) * 0.2 - (taken.length ? Math.abs(x - taken[0]!.x) * 0.3 : 0);
    if (!best || s > best.s + 1e-9) best = { r, s };
  }
  return best?.r ?? null;
}

/** Rebuilds everything that follows from the rooms: parking, walls, openings, metrics, roof, checks and the review. */
function assemble(plot: Plot, brief: DesignBrief, cfg: DesignConfig, envelope: Rect, blocks: Block[], roomsIn: Room[],
  meta: { id: string; name: string; blurb: string; typology: Design['typology']; edits: number; grown?: number; shape?: Shape; elements?: ArchElement[]; finishes?: BlockFinish[] }): Design {
  // Designs without their own architecture (BuildWise's engine) get it from the style: glazing first, so the
  // windows follow; porches, balconies and the rest after the openings are known.
  const own = meta.elements !== undefined;
  const plan = own ? null : architecturePlan(roomsIn, brief, blocks);
  const rooms = plan ? roomsIn.map((r) => (plan.glazing.has(r.id) && !r.glazing ? { ...r, glazing: plan.glazing.get(r.id)! } : r)) : roomsIn;
  const houseBlocks = blocks.filter((b) => b.kind === 'house');
  const storeys = Math.max(...houseBlocks.map((b) => b.storeys));
  const footprint = bends(meta.shape) ? groundBox(meta.shape, houseBlocks) : bbox(houseBlocks);
  const onGround = groundRects({ blocks, shape: meta.shape });

  const house = isHouse(brief.type);
  const parking: Rect[] = [];
  let parkingAisles: Rect[] = []; let parkingAccessible = 0;
  // Houses park in front of the house; larger buildings use one row across the whole frontage. More cars, or another
  // position, go to the parking generator (parking.ts).
  const startX = house ? footprint.x : 0.3;
  const pos = brief.parkingPosition ?? 'auto';
  const generated = brief.parking > 2 || (pos !== 'auto' && pos !== 'front');
  if (generated) {
    const avoid = onGround.map((r) => ({ x: r.x, y: r.y, w: r.w, d: r.d }));
    const back = Math.max(...onGround.map((r) => r.y + r.d));
    const areas: Record<'front' | 'left' | 'right' | 'back', Rect> = {
      front: { x: 0.3, y: 0.3, w: plot.widthM - 0.6, d: round(footprint.y - 0.5, 2) },
      left: { x: 0.3, y: 0.3, w: round(footprint.x - 0.6, 2), d: plot.depthM - 0.6 },
      right: { x: round(footprint.x + footprint.w + 0.3, 2), y: 0.3, w: round(plot.widthM - 0.3 - (footprint.x + footprint.w + 0.3), 2), d: plot.depthM - 0.6 },
      back: { x: 0.3, y: round(back + 0.3, 2), w: plot.widthM - 0.6, d: round(plot.depthM - 0.3 - (back + 0.3), 2) },
    };
    // Behind the building only with a driveway past it.
    const drive = bval('parking', 'drivewayWidthM') + 0.3;
    const canBack = Math.max(areas.left.w, areas.right.w) >= drive;
    const order: (keyof typeof areas)[] = pos === 'front' || pos === 'under' ? ['front'] : pos === 'side' ? (areas.left.w >= areas.right.w ? ['left', 'right'] : ['right', 'left'])
      : pos === 'back' ? (canBack ? ['back'] : []) : ['front', 'left', 'right', ...(canBack ? ['back' as const] : [])];
    let best: ParkingLayout | null = null;
    for (const k of order) {
      const a = areas[k]; if (a.w < 2.5 || a.d < 5) continue;
      const lay = layoutParking(a, brief.parking, avoid, cfg.parking);
      if (!best || lay.bays.length > best.bays.length) best = lay;
      if (best.bays.length >= brief.parking && (pos !== 'court' || k !== 'front')) break;
    }
    if (best) { parking.push(...best.bays); parkingAisles = best.aisles; parkingAccessible = best.accessible; }
  }
  for (let i = 0; i < (generated ? 0 : brief.parking); i++) {
    if (brief.site && house) {
      const spot = parkingSpot(plot, cfg, bends(meta.shape) ? onGround.map((r) => ({ ...blocks[0]!, ...r })) : blocks, parking); if (spot) parking.push(spot);
      continue;
    }
    const px = startX + i * (cfg.parking.widthM + 0.3);
    if (px + cfg.parking.widthM <= plot.widthM - 0.3) parking.push({ x: round(px, 2), y: round(Math.max(0.3, footprint.y - cfg.parking.depthM - 0.3), 2), w: cfg.parking.widthM, d: cfg.parking.depthM });
  }

  const walls = wallsFor(rooms, storeys, cfg, brief);
  const openings = trueOpenings(openingsFor(rooms, cfg, walls, brief), meta.shape, walls);
  const area = (bs: Block[]) => bs.reduce((s, b) => s + (b.kind === 'house' ? trueArea(meta.shape, b) : b.w * b.d), 0);
  const footprintM2 = round(area(houseBlocks), 1);
  const metrics = {
    footprintM2,
    grossFloorM2: round(blocks.reduce((s, b) => s + (b.kind === 'house' ? trueArea(meta.shape, b) : b.w * b.d) * b.storeys, 0), 1),
    coveragePct: round((area(blocks) / (plot.widthM * plot.depthM)) * 100, 1),
    plotM2: round(plot.widthM * plot.depthM, 1),
  };
  const main = [...houseBlocks].sort((p, q) => q.w * q.d - p.w * p.d)[0]!;
  const roof: Roof = {
    kind: brief.roof, pitchDeg: brief.roofPitch, overhangM: cfg.roof.overhangM,
    parapetM: brief.roof === 'hidden' ? cfg.roof.hiddenParapetM : cfg.roof.parapetM,
    ridge: main.ridge, finish: brief.roofFinish, colour: roofHex(brief),
  };
  const houseIds = new Set(houseBlocks.map((b) => b.id));
  const beds = rooms.filter((r) => houseIds.has(r.block) && (r.kind === 'bedroom' || r.kind === 'master')).length;
  const extra = blocks.some((b) => b.kind === 'outbuilding') ? " Boys' quarters at the back." : '';
  const what = house ? `${beds}-bedroom ${storeys === 1 ? 'bungalow' : storeys === 2 ? 'two-storey house' : `${storeyWord(storeys)}-storey house`}` : describeBuilding(brief, rooms, storeys);
  const design: Design = {
    id: meta.id,
    name: meta.name,
    summary: `${what}, ${metrics.grossFloorM2} m². ${meta.blurb}${extra}${meta.edits ? ` Adjusted by you (${meta.edits} change${meta.edits > 1 ? 's' : ''}).` : ''}`,
    typology: meta.typology, blurb: meta.blurb, edits: meta.edits, ...(meta.grown ? { grown: meta.grown } : {}), ...(meta.shape ? { shape: meta.shape } : {}),
    plot, brief, envelope, footprint, blocks, parking, storeys, storeyHeightM: house ? cfg.storeyHeightM : typeOf(brief).storeyHeightM, slabM: cfg.slabM,
    rooms, walls, openings, roof, metrics, checks: [], review: { score: 0, highlights: [], considerations: [], source: 'engine' },
    elements: [], finishes: [],
    ...(parkingAisles.length ? { parkingAisles } : {}), ...(parkingAccessible ? { parkingAccessible } : {}),
  };
  if (own) { design.elements = meta.elements!; design.finishes = meta.finishes ?? defaultFinishes(blocks, brief); }
  else { const a = defaultArchitecture(design, plan!); const closed = courtsOf(blocks).filter((c) => c.enclosed);
    // A courtyard stays open to the sky: no pergola or veranda is laid over it.
    design.elements = a.elements.filter((e) => !(['pergola', 'veranda', 'porch', 'canopy'].includes(e.kind) && closed.some((c) => Math.min(e.x + e.w, c.x + c.w) - Math.max(e.x, c.x) > 0.05 && Math.min(e.y + e.d, c.y + c.d) - Math.max(e.y, c.y) > 0.05))); design.finishes = a.finishes; }
  // A carport: a canopy over the cars in front.
  if (pos === 'under' && parking.length) {
    const b = bbox(parking.map((p) => ({ ...p, id: '', name: '', kind: 'house' as const, storeys: 1, ridge: 'x' as const })));
    design.elements = [...design.elements, { id: 'carport', kind: 'canopy', storey: 0, x: round(b.x - 0.2, 2), y: round(b.y - 0.2, 2), w: round(b.w + 0.4, 2), d: round(b.d + 0.4, 2), label: 'Carport', heightM: 2.6 }];
  }
  design.checks = checkDesign(design, cfg);
  design.review = reviewDesign(design, cfg);
  return design;
}

// ---------------------------------------------------------------- default architecture (by style and type)

const LIVING_KINDS: ReadonlySet<RoomKind> = new Set(['living', 'living-kitchen', 'lounge', 'dining']);

/**
 * Loggias: the parts of a house block's upper floors that no room covers (over a ground-floor projection, the room
 * upstairs steps back). Each is one clean rectangle at least 0.9 m deep, floored by the block's slab and covered by its
 * roof; anything else uncovered is not a loggia.
 */
export function loggias(blocks: Block[], rooms: Pick<Room, 'storey' | 'block' | 'x' | 'y' | 'w' | 'd'>[]): { storey: number; block: string; x: number; y: number; w: number; d: number }[] {
  const out: { storey: number; block: string; x: number; y: number; w: number; d: number }[] = [];
  const step = 0.1;
  const cell = (v: number) => Math.round(Math.round(v * 1000) / (step * 1000));
  for (const b of blocks.filter((k) => k.kind === 'house' && k.storeys > 1)) {
    const nx = Math.round(b.w / step); const ny = Math.round(b.d / step);
    if (nx * ny > 200_000) continue;
    for (let s = 1; s < b.storeys; s++) {
      const here = rooms.filter((r) => r.storey === s && r.block === b.id);
      if (!here.length) continue;
      const grid = new Uint8Array(nx * ny);
      for (const r of here) {
        const x0 = Math.max(0, cell(r.x - b.x)); const x1 = Math.min(nx, cell(r.x + r.w - b.x));
        const y0 = Math.max(0, cell(r.y - b.y)); const y1 = Math.min(ny, cell(r.y + r.d - b.y));
        for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) grid[j * nx + i] = 1;
      }
      let i0 = nx, i1 = -1, j0 = ny, j1 = -1, gaps = 0;
      for (let k = 0; k < grid.length; k++) if (!grid[k]) { gaps++; const i = k % nx; const j = Math.floor(k / nx); i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); }
      if (!gaps || gaps !== (i1 - i0 + 1) * (j1 - j0 + 1)) continue;
      const r = { x: round(b.x + i0 * step, 2), y: round(b.y + j0 * step, 2), w: round((i1 - i0 + 1) * step, 2), d: round((j1 - j0 + 1) * step, 2) };
      if (Math.min(r.w, r.d) >= 0.9 && r.w * r.d >= 2) out.push({ storey: s, block: b.id, ...r });
    }
  }
  return out;
}

/** A room's front and back outside walls with nothing lower built in front of them: a balcony there stands over open ground, not over a roof. */
function balconyEdges(r: Room, rooms: Room[], blocks: Block[], least: number): Edge[] {
  return outsidePieces(r, rooms).filter((e) => (e.side === 'front' || e.side === 'rear') && e.to - e.from >= least && !blocks.some((b) => {
    if (b.storeys > r.storey) return false;
    const y0 = e.side === 'front' ? e.at - 2.1 : e.at - 0.05, y1 = e.side === 'front' ? e.at + 0.05 : e.at + 2.1;
    return Math.min(b.y + b.d, y1) - Math.max(b.y, y0) > 0.1 && Math.min(b.x + b.w + 0.7, e.to) - Math.max(b.x - 0.7, e.from) > 0.1;
  })).sort((p, q) => (q.to - q.from) - (p.to - p.from));
}

/** Which rooms get generous glazing, and which get a balcony, before the windows are placed. */
function architecturePlan(rooms: Room[], brief: DesignBrief, blocks: Block[] = []): { glazing: Map<string, Glazing>; balconies: Set<string> } {
  const glazing = new Map<string, Glazing>();
  const balconies = new Set<string>();
  // A habitable room opening onto a loggia gets full-height glass to it, and needs no balcony of its own (a wardrobe or
  // bathroom beside it keeps its ordinary window).
  const onLoggia = new Set<string>();
  for (const l of loggias(blocks, rooms)) {
    for (const r of rooms) {
      const e = r.storey === l.storey ? shared(r, l) : null;
      if (!e || e.to - e.from < 1.2) continue;
      onLoggia.add(r.id);
      if (HABITABLE.has(r.kind)) glazing.set(r.id, 'full-height');
    }
  }
  const house = isHouse(brief.type) || brief.type === 'terrace';
  const outer = (r: Room) => balconyEdges(r, rooms, blocks, 2.4);
  for (const r of rooms) {
    if (r.storey === 0 && LIVING_KINDS.has(r.kind)) glazing.set(r.id, brief.style === 'classic' ? 'large' : 'full-height');
    if (r.storey === 0 && r.kind === 'shop') glazing.set(r.id, 'full-height');
    if (['open-office', 'classroom', 'restaurant', 'lobby', 'meeting'].includes(r.kind)) glazing.set(r.id, 'large');
  }
  const upper = rooms.filter((r) => r.storey > 0 && outer(r).length && !onLoggia.has(r.id));
  // Homes: the master suite and an upstairs lounge first; when neither has a front or back wall, a bedroom does.
  const wants = house
    ? [...upper.filter((r) => r.kind === 'master' || r.kind === 'lounge'), ...upper.filter((r) => r.kind === 'bedroom')].slice(0, 2)
    : upper.filter((r) => r.kind === 'flat' || r.kind === 'guest-room' || r.kind === 'ward').slice(0, 80);
  for (const r of wants) { balconies.add(r.id); glazing.set(r.id, 'full-height'); }
  return { glazing, balconies };
}

function defaultFinishes(blocks: Block[], brief: DesignBrief): BlockFinish[] {
  const commercial = !isHouse(brief.type) && brief.type !== 'terrace' && brief.type !== 'apartments';
  const by: Record<DesignBrief['style'], Omit<BlockFinish, 'block'>> = commercial
    ? { modern: { walls: 'render-grey', base: 'concrete', accent: 'metal-dark' }, tropical: { walls: 'render-white', base: 'stone', accent: 'timber' }, classic: { walls: 'render-cream', base: 'stone', accent: 'render-white' } }
    : { modern: { walls: 'render-white', base: 'render-charcoal', accent: 'timber' }, tropical: { walls: 'render-white', base: 'stone', accent: 'timber' }, classic: { walls: 'render-cream', base: 'stone', accent: 'render-white' } };
  // A house's living wing or pavilion is clad differently from the main house, so its volumes read as distinct.
  const wing: Record<DesignBrief['style'], MaterialKey> = { modern: 'stone', tropical: 'render-sand', classic: 'stone' };
  return blocks.map((b) => ({ block: b.id, ...by[brief.style], ...(isHouse(brief.type) && /^Living (wing|pavilion)$/.test(b.name) ? { walls: wing[brief.style], base: brief.style === 'modern' ? 'render-charcoal' : 'stone' } : {}) }));
}

/** A rectangle projecting `depth` metres out from an outside edge (centred along it, `width` long). */
function projectFrom(e: Edge, depth: number, width: number): Rect {
  const len = e.to - e.from; const w = Math.min(width, len); const a = round(e.from + (len - w) / 2, 2);
  switch (e.side) {
    case 'front': return { x: a, y: round(e.at - depth, 2), w, d: depth };
    case 'rear': return { x: a, y: round(e.at, 2), w, d: depth };
    case 'left': return { x: round(e.at - depth, 2), y: a, w: depth, d: w };
    default: return { x: round(e.at, 2), y: a, w: depth, d: w };
  }
}

/** Porch or canopy at the entrance, balconies, a veranda or pergola to the garden, a feature wall and finishes. */
function defaultArchitecture(d: Design, plan: { balconies: Set<string> }): { elements: ArchElement[]; finishes: BlockFinish[] } {
  const b = d.brief; const house = isHouse(b.type);
  const finishes = defaultFinishes(d.blocks, b);
  const accent = finishes[0]?.accent ?? 'timber';
  const els: Omit<ArchElement, 'id'>[] = [];
  const pieceOf = (roomId: string, o: Opening): Edge | undefined => {
    const r = d.rooms.find((x) => x.id === roomId);
    return r ? outsidePieces(r, d.rooms).find((e) => e.dir === o.dir && Math.abs(e.at - o.at) < 1e-6 && e.from <= o.from + 1e-6 && e.to >= o.to - 1e-6) : undefined;
  };
  // Entrance: a porch on columns for tropical and classic homes, a crisp canopy otherwise.
  const entry = d.openings.find((o) => o.storey === 0 && (o.label === 'Front door' || o.label === 'Main entrance'));
  const ep = entry ? pieceOf(entry.roomId, entry) : undefined;
  if (entry && ep) {
    const porch = house && b.style !== 'modern';
    els.push({ kind: porch ? 'porch' : 'canopy', storey: 0, ...projectFrom({ ...ep, from: entry.from - (porch ? 1.5 : 0.9), to: entry.to + (porch ? 1.5 : 0.9) }, porch ? 2.4 : 1.4, (entry.to - entry.from) + (porch ? 3 : 1.8)), heightM: porch ? undefined : entry.headM + 0.25, material: porch ? accent : 'metal-dark', label: porch ? 'Entrance porch' : 'Entrance canopy' });
  }
  // Balconies off upper rooms (cantilevered slabs with a rail).
  for (const id of plan.balconies) {
    const r = d.rooms.find((x) => x.id === id);
    if (!r) continue;
    const e = balconyEdges(r, d.rooms, d.blocks, 1.8)[0];
    if (e) els.push({ kind: 'balcony', storey: r.storey, ...projectFrom(e, house ? 1.5 : 1.2, house ? 4.2 : Math.max(2, (e.to - e.from) * 0.75)), material: 'metal-dark', label: `${r.name} balcony` });
  }
  // Loggias: covered terraces upstairs over a projecting wing, railed on their open sides.
  for (const l of loggias(d.blocks, d.rooms)) els.push({ kind: 'balcony', storey: l.storey, x: l.x, y: l.y, w: l.w, d: l.d, material: 'metal-dark', label: 'Loggia' });
  // The garden side of the main living room: a veranda (tropical), else a pergola.
  if (house || b.type === 'terrace') {
    // The living room's garden or side wall, else any ground-floor room's back wall.
    const pick = (ok: (r: Room) => boolean, sides: Edge['side'][]) => {
      for (const r of d.rooms.filter((x) => x.storey === 0 && ok(x))) {
        const e = outsidePieces(r, d.rooms).filter((x) => sides.includes(x.side) && x.to - x.from >= 3).sort((p, q) => sides.indexOf(p.side) - sides.indexOf(q.side) || (q.to - q.from) - (p.to - p.from))[0];
        if (e) return e;
      }
      return undefined;
    };
    const e = pick((r) => LIVING_KINDS.has(r.kind), ['rear', 'left', 'right']) ?? pick((r) => HABITABLE.has(r.kind), ['rear']);
    const outdoor = (edge: Edge, label: string) => (b.style === 'tropical'
      ? { kind: 'veranda' as const, storey: 0, ...projectFrom(edge, 2.4, edge.to - edge.from), material: 'timber' as MaterialKey, label }
      : { kind: 'pergola' as const, storey: 0, ...projectFrom(edge, 3, Math.min(6, edge.to - edge.from)), heightM: 2.5, material: (b.style === 'classic' ? 'render-white' : 'timber') as MaterialKey, label });
    if (e) els.push(outdoor(e, b.style === 'tropical' ? 'Garden veranda' : 'Garden pergola'));
    // When that outdoor room is not on the garden side (a living room at the front), the back of a home gets a
    // terrace too, off its widest ground-floor back room, so the garden elevation has an outdoor room.
    if (house && (!e || e.side !== 'rear')) {
      const back = d.rooms.filter((r) => r.storey === 0 && HABITABLE.has(r.kind))
        .flatMap((r) => outsidePieces(r, d.rooms).filter((x) => x.side === 'rear' && x.to - x.from >= 3))
        .sort((p, q) => (q.to - q.from) - (p.to - p.from))[0];
      if (back) els.push(outdoor(back, 'Garden terrace'));
    }
  }
  // A feature wall beside the entrance (modern and commercial), and a louvre screen over a stair window.
  if (ep && (b.style === 'modern' || !house) && b.type !== 'terrace') {
    const block = d.blocks.find((x) => x.id === d.rooms.find((r) => r.id === entry!.roomId)?.block);
    const h = (block?.storeys ?? 1) * d.storeyHeightM;
    const side = entry!.from - ep.from > ep.to - entry!.to ? { ...ep, to: entry!.from - 0.3 } : { ...ep, from: entry!.to + 0.3 };
    if (side.to - side.from >= 1.2) els.push({ kind: 'feature-wall', storey: 0, ...projectFrom(side, 0.12, Math.min(3, side.to - side.from)), heightM: round(h, 2), material: house ? 'stone' : accent, label: 'Feature wall' });
  }
  // Side walls of a home: the small windows of bathrooms, WCs, stores and wardrobes are grouped behind full-height
  // louvre screens, so a long side reads as a composed elevation (shade and privacy too), not a row of punched holes.
  if (house) {
    const small = d.openings.filter((o) => o.kind === 'window' && o.dir === 'v' && o.external
      && (() => { const r = d.rooms.find((x) => x.id === o.roomId); return !!r && (WET.has(r.kind) || HIGH_LIT.has(r.kind)); })());
    const groups: { at: number; from: number; to: number; side: Edge['side']; storeys: number }[] = [];
    for (const o of [...small].sort((p, q) => p.at - q.at || p.from - q.from)) {
      const e = pieceOf(o.roomId, o);
      if (!e || (e.side !== 'left' && e.side !== 'right')) continue;
      const blk = d.blocks.find((k) => k.id === d.rooms.find((r) => r.id === o.roomId)?.block);
      // Windows up to 2.4 m apart share a screen, as long as it stays a panel (at most 4.8 m of windows) and not a band.
      const g = groups.find((x) => x.side === e.side && Math.abs(x.at - o.at) < 1e-3 && o.from <= x.to + 2.4 && o.to >= x.from - 2.4
        && Math.max(x.to, o.to) - Math.min(x.from, o.from) <= 4.8);
      if (g) { g.from = Math.min(g.from, o.from); g.to = Math.max(g.to, o.to); }
      else groups.push({ at: o.at, from: o.from, to: o.to, side: e.side, storeys: blk?.storeys ?? 1 });
    }
    for (const g of groups.slice(0, 4)) {
      const span = { side: g.side, dir: 'v' as const, at: g.at, from: g.from - 0.45, to: g.to + 0.45 };
      els.push({ kind: 'screen', storey: 0, ...projectFrom(span, 0.15, span.to - span.from), heightM: round(g.storeys * d.storeyHeightM, 2), material: accent, label: 'Louvre screen' });
    }
  }
  const stair = d.rooms.find((r) => r.kind === 'stair' && r.storey === 0 && outsidePieces(r, d.rooms).some((e) => e.to - e.from >= 1));
  if (stair && d.storeys > 1 && b.style !== 'classic') {
    const e = outsidePieces(stair, d.rooms).sort((p, q) => (q.to - q.from) - (p.to - p.from))[0]!;
    els.push({ kind: 'screen', storey: 0, ...projectFrom(e, 0.15, Math.min(2.4, e.to - e.from)), heightM: round(d.storeys * d.storeyHeightM, 2), material: accent, label: 'Stair screen' });
  }
  // No long flat wall: bays of cladding and louvres where nothing else breaks one.
  if (!bends(d.shape)) els.push(...reliefFor({ ...d, elements: els.map((x, i) => ({ id: `t${i}`, ...x })) }, accent));
  // Keep everything on the plot; an outdoor room clipped too shallow to use is left out.
  const W = d.plot.widthM; const Dp = d.plot.depthM;
  const kept = els.map((e) => {
    const x = Math.max(0.2, e.x); const y = Math.max(0.2, e.y);
    const x2 = Math.min(W - 0.2, e.x + e.w); const y2 = Math.min(Dp - 0.2, e.y + e.d);
    return { ...e, x: round(x, 2), y: round(y, 2), w: round(x2 - x, 2), d: round(y2 - y, 2) };
  // Porches and canopies need 0.9 m; an outdoor room (veranda, pergola, terrace) at least 1.5 m to be usable.
  }).filter((e) => e.w > 0.05 && e.d > 0.05 && (['screen', 'feature-wall', 'planter'].includes(e.kind) || Math.min(e.w, e.d) >= (e.kind === 'veranda' || e.kind === 'pergola' ? 1.5 : 0.9)));
  return { elements: kept.map((x, i) => ({ id: `e${i + 1}`, ...x })), finishes };
}

/** The buildable area inside the setbacks, and the front depth kept for parking. */
export function siteLimits(plot: Plot, brief: Partial<DesignBrief>, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): { envelope: Rect; forecourtY: number } {
  const f = siteFrame(plot, normaliseBrief(brief), cfg);
  return { envelope: f.envelope, forecourtY: f.fy0 };
}

/** The rooms the brief asks for, floor by floor (what the engine would lay out), for an AI architect to work from. */
export function requiredRooms(brief: Partial<DesignBrief>, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG) {
  const b = normaliseBrief(brief);
  const P = programmeFor(cfg, b);
  return {
    corridorM: P.noCorridor ? 0 : P.corridorM,
    floors: P.floors.map((f, storey) => ({ storey, rooms: [...f.front, ...f.rear].map((i) => ({ kind: i.kind, name: i.name, areaM2: round(i.fixedW ? i.fixedW * cfg.stair.minRunM : i.target, 1) })) })),
  };
}

/** Builds a design from blocks and rooms composed elsewhere (an AI architect): walls, doors, windows, checks, review. */
export function assembleFromRooms(plot: Plot, briefIn: Partial<DesignBrief>, blocks: Block[], rooms: Room[], meta: { id: string; name: string; blurb: string; elements?: ArchElement[]; finishes?: BlockFinish[] }, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): Design {
  const brief = normaliseBrief(briefIn);
  const envelope = buildingLines(plot, cfg);
  return assemble(plot, brief, cfg, envelope, blocks.map((b) => ({ ...b, ...roundRect(b) })), rooms.map((r) => ({ ...r, ...roundRect(r) })), { ...meta, typology: 'ai', edits: 0, elements: meta.elements ?? [], finishes: meta.finishes });
}

const WORDS = ['', 'single', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** "three" for 3, "12" past ten: for "three-storey". */
export const storeyWord = (n: number) => WORDS[n] ?? String(n);

/** One line on what a non-house building holds: "4-storey block of 16 flats (2-bed)". */
export function describeBuilding(brief: DesignBrief, rooms: Pick<Room, 'kind'>[], storeys: number): string {
  const info = typeOf(brief);
  const count = (k: RoomKind) => rooms.filter((r) => r.kind === k).length;
  const tall = storeys === 1 ? 'single-storey' : `${storeyWord(storeys)}-storey`;
  switch (brief.type) {
    case 'terrace': return `Terrace of ${plural(count('living-kitchen'), 'house')}, ${tall}, ${brief.bedrooms} bedrooms each`;
    case 'apartments': return `${tall[0]!.toUpperCase()}${tall.slice(1)} block of ${plural(count('flat'), 'flat')} (${brief.bedrooms}-bed)`;
    case 'shops': return `${tall[0]!.toUpperCase()}${tall.slice(1)} plaza with ${plural(count('shop'), 'shop')}`;
    case 'office': return `${tall[0]!.toUpperCase()}${tall.slice(1)} office building with ${plural(count('open-office'), 'office suite')}`;
    case 'mixed-use': return `${tall[0]!.toUpperCase()}${tall.slice(1)} mixed-use building: ${plural(count('shop'), 'shop')} below, ${count('flat') ? plural(count('flat'), 'flat') : plural(count('open-office'), 'office suite')} above`;
    case 'warehouse': return `${tall[0]!.toUpperCase()}${tall.slice(1)} warehouse with about ${brief.units} m² of storage`;
    case 'hotel': return `${tall[0]!.toUpperCase()}${tall.slice(1)} hotel with ${plural(count('guest-room'), 'guest room')}`;
    case 'event-hall': return `Event centre seating ${brief.units}`;
    case 'school': return `${tall[0]!.toUpperCase()}${tall.slice(1)} school with ${plural(count('classroom'), 'classroom')}`;
    case 'clinic': return `${tall[0]!.toUpperCase()}${tall.slice(1)} clinic with ${plural(count('consult'), 'consulting room')}${count('ward') ? ` and ${plural(count('ward'), 'ward')}` : ''}`;
    case 'worship': return `${info.label} seating ${brief.units}`;
    default: return info.label;
  }
}

/**
 * Recomputes a design after its blocks or rooms changed (the editor): walls, doors, windows, parking, metrics,
 * roof, checks and review all follow from the rooms. `edits` is how many of the person's changes it carries.
 */
export function rebuildDesign(d: Design, blocks: Block[], rooms: Room[], edits: number, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG, grown = 1, shape?: Shape): Design {
  const fixed = blocks.map((b) => ({ ...b, ...roundRect(b), ridge: (b.w >= b.d ? 'x' : 'y') as Block['ridge'] }));
  const keep = d.typology === 'ai' ? { elements: d.elements, finishes: d.finishes } : {};
  return assemble(d.plot, d.brief, cfg, d.envelope, fixed, rooms.map((r) => ({ ...r, ...roundRect(r) })), { id: d.id, name: d.name, blurb: d.blurb, typology: d.typology, edits, ...(grown > 1 ? { grown } : {}), ...(shape ?? d.shape ? { shape: shape ?? d.shape } : {}), ...keep });
}

function bbox(rs: Rect[]): Rect {
  const x = Math.min(...rs.map((r) => r.x)); const y = Math.min(...rs.map((r) => r.y));
  return roundRect({ x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, d: Math.max(...rs.map((r) => r.y + r.d)) - y });
}

function roundRect(r: Rect): Rect { return { x: round(r.x, 3), y: round(r.y, 3), w: round(r.w, 3), d: round(r.d, 3) }; }

// ---------------------------------------------------------------- walls and openings

const key = (n: number) => Math.round(n * 1000);

/** Strictly inside a rectangle (points on its edge are not). */
const within = (r: Rect, x: number, y: number) => x > r.x + 1e-4 && x < r.x + r.w - 1e-4 && y > r.y + 1e-4 && y < r.y + r.d - 1e-4;
/** A probe this far either side of a plan line tells which side has a room. */
const PROBE = 0.05;

/** Halls run into each other without a wall; in a building that is not a home, a lobby opens wide onto its corridor. */
const openHalls = (a: Room, b: Room, brief: DesignBrief) => (a.kind === 'corridor' && (b.kind === 'corridor' || (b.kind === 'lobby' && !isHouse(brief.type)))) || (a.kind === 'lobby' && b.kind === 'corridor' && !isHouse(brief.type));

/** A store that serves the kitchen it stands beside (not a wardrobe or a linen store). */
const kitchenStore = (r: Room) => r.kind === 'store' && /^(pantry|store|kitchen store)\b/i.test(r.name);

/** Adjacent rooms remain named zones, with a continuous floor between the public spaces of the house. */
function openLivingBoundary(a: Room, b: Room, brief: DesignBrief, cfg: DesignConfig): boolean {
  if (!isHouse(brief.type) || a.storey !== b.storey || a.block === 'bq' || b.block === 'bq' || a.block === 'garden' || b.block === 'garden') return false;
  const publicRoom = (r: Room) => r.kind === 'living' || r.kind === 'dining' || r.kind === 'living-kitchen';
  const entry = (r: Room) => r.kind === 'corridor' && (r.name === 'Entrance hall' || r.name === 'Garden hall');
  const kitchen = (r: Room) => brief.kitchen === 'open' && !brief.kitchenWalls && r.kind === 'kitchen';
  const familyLounge = (r: Room) => r.kind === 'lounge' && /^(?:upstairs |family )?lounge$/i.test(r.name.trim());
  const opensInto = (from: Room, to: Room) => {
    if (from.storey > 0) return familyLounge(from) && to.kind === 'corridor';
    if (kitchen(from)) return publicRoom(to);
    return (publicRoom(from) || familyLounge(from)) && (publicRoom(to) || familyLounge(to) || entry(to));
  };
  // A kitchen beside the living, dining or lounge is one space with it, and its store is part of the kitchen: no walls
  // between them, unless they asked for a kitchen behind its own walls.
  const food = a.kind === 'kitchen' ? [a, b] as const : b.kind === 'kitchen' ? [b, a] as const : null;
  if (food && !brief.kitchenWalls) {
    const e = shared(a, b); const len = e ? e.to - e.from : 0;
    if (publicRoom(food[1]) || (food[1].kind === 'lounge' && food[1].storey === 0)) return len >= 1.2;
    if (kitchenStore(food[1])) return len >= 0.9;
  }
  if (brief.style === 'classic' && (a.storey > 0 || brief.kitchen !== 'open')) return false;
  const edge = opensInto(a, b) || opensInto(b, a) ? shared(a, b) : null;
  return !!edge && edge.to - edge.from >= cfg.minDoorM;
}

/**
 * Unions every room edge per plan line, so a wall shared by two rooms is one wall. A stretch of wall is external
 * when one side of it is open air (no room of that storey), which works for any arrangement of wings.
 */
function wallsFor(rooms: Room[], storeys: number, cfg: DesignConfig, brief: DesignBrief): Wall[] {
  const walls: Wall[] = [];
  let n = 0;
  for (let s = 0; s < storeys; s++) {
    const here = rooms.filter((x) => x.storey === s);
    const roomAt = (x: number, y: number) => here.find((r) => within(r, x, y));
    const lines = new Map<string, { dir: 'h' | 'v'; at: number; spans: [number, number][] }>();
    const add = (dir: 'h' | 'v', at: number, a: number, b: number) => {
      const k = `${dir}:${key(at)}`;
      const l = lines.get(k) ?? { dir, at, spans: [] };
      l.spans.push([Math.min(a, b), Math.max(a, b)]);
      lines.set(k, l);
    };
    for (const r of here) {
      add('h', r.y, r.x, r.x + r.w); add('h', r.y + r.d, r.x, r.x + r.w);
      add('v', r.x, r.y, r.y + r.d); add('v', r.x + r.w, r.y, r.y + r.d);
    }
    for (const l of lines.values()) {
      // Cut the line at every span end, keep the pieces some room touches, and classify each by its two sides.
      const cuts = [...new Set(l.spans.flatMap(([a, b]) => [key(a), key(b)]))].sort((p, q) => p - q).map((k) => k / 1000);
      const pieces: { a: number; b: number; external: boolean }[] = [];
      for (let i = 0; i + 1 < cuts.length; i++) {
        const a = cuts[i]!; const b = cuts[i + 1]!;
        const mid = (a + b) / 2;
        if (!l.spans.some(([p, q]) => p <= mid && q >= mid)) continue;
        const [x1, y1, x2, y2] = l.dir === 'h' ? [mid, l.at - PROBE, mid, l.at + PROBE] : [l.at - PROBE, mid, l.at + PROBE, mid];
        const room1 = roomAt(x1, y1);
        const room2 = roomAt(x2, y2);
        const external = !(room1 && room2);
        if (room1 && room2 && (openHalls(room1, room2, brief) || openLivingBoundary(room1, room2, brief, cfg))) continue;
        const last = pieces[pieces.length - 1];
        if (last && Math.abs(last.b - a) < 1e-6 && last.external === external) last.b = b;
        else pieces.push({ a, b, external });
      }
      for (const p of pieces) {
        if (p.b - p.a < 0.05) continue;
        walls.push({ id: `w${++n}`, storey: s, dir: l.dir, at: round(l.at, 3), from: round(p.a, 3), to: round(p.b, 3), thickness: p.external ? cfg.wallM.external : cfg.wallM.internal, external: p.external });
      }
    }
  }
  return walls;
}

type Side = 'front' | 'rear' | 'left' | 'right';
type Edge = { side: Side; dir: 'h' | 'v'; at: number; from: number; to: number };

function edges(r: Rect): Edge[] {
  return [
    { side: 'front', dir: 'h', at: r.y, from: r.x, to: r.x + r.w },
    { side: 'rear', dir: 'h', at: r.y + r.d, from: r.x, to: r.x + r.w },
    { side: 'left', dir: 'v', at: r.x, from: r.y, to: r.y + r.d },
    { side: 'right', dir: 'v', at: r.x + r.w, from: r.y, to: r.y + r.d },
  ];
}

const OUTWARD: Record<Side, [number, number]> = { front: [0, -1], rear: [0, 1], left: [-1, 0], right: [1, 0] };

/** The parts of a room's edges with open air beyond them: where outside doors and windows can go. */
function outsidePieces(r: Room, rooms: Room[]): Edge[] {
  const others = rooms.filter((o) => o.storey === r.storey && o.id !== r.id);
  const out: Edge[] = [];
  for (const e of edges(r)) {
    const cuts = new Set([key(e.from), key(e.to)]);
    for (const o of others) for (const v of e.dir === 'h' ? [o.x, o.x + o.w] : [o.y, o.y + o.d]) if (v > e.from && v < e.to) cuts.add(key(v));
    const ks = [...cuts].sort((p, q) => p - q).map((k) => k / 1000);
    const [nx, ny] = OUTWARD[e.side];
    // Every probe of this edge stands on one line just outside it, within the edge's span: only rooms across that
    // line and near that span can hold one (a looser form of `within`, which still decides each probe).
    const line = e.dir === 'h' ? e.at + ny * PROBE : e.at + nx * PROBE;
    const across = others.filter((o) => (e.dir === 'h'
      ? line > o.y + 1e-4 && line < o.y + o.d - 1e-4 && o.x + o.w > e.from - 0.01 && o.x < e.to + 0.01
      : line > o.x + 1e-4 && line < o.x + o.w - 1e-4 && o.y + o.d > e.from - 0.01 && o.y < e.to + 0.01));
    for (let i = 0; i + 1 < ks.length; i++) {
      const a = ks[i]!; const b = ks[i + 1]!; const mid = (a + b) / 2;
      const [px, py] = e.dir === 'h' ? [mid, line] : [line, mid];
      if (across.some((o) => within(o, px, py))) continue;
      const last = out[out.length - 1];
      if (last && last.side === e.side && Math.abs(last.to - a) < 1e-6) last.to = b;
      else out.push({ ...e, from: a, to: b });
    }
  }
  return out;
}

/** The stretch of wall two rectangles share, if any. */
function shared(r: Rect, o: Rect): Edge | null {
  // Rectangles clearly apart share nothing (a looser test than the one below, so it never turns away a real match).
  if (r.x > o.x + o.w + 1e-3 || o.x > r.x + r.w + 1e-3 || r.y > o.y + o.d + 1e-3 || o.y > r.y + r.d + 1e-3) return null;
  for (const e of edges(r)) {
    for (const f of edges(o)) {
      if (e.dir !== f.dir || Math.abs(e.at - f.at) > 1e-6) continue;
      const from = Math.max(e.from, f.from); const to = Math.min(e.to, f.to);
      if (to - from > 0.3) return { ...e, from, to };
    }
  }
  return null;
}

/** Rooms other rooms may open off when no hallway reaches them, best first. */
const HUBS: RoomKind[] = ['living', 'living-kitchen', 'dining', 'lounge', 'lobby', 'hall', 'open-office', 'restaurant', 'warehouse'];
/** Rooms lit by small high windows only. */
const HIGH_LIT: ReadonlySet<RoomKind> = new Set(['store', 'stair', 'plant', 'loading', 'laundry']);

function openingsFor(rooms: Room[], cfg: DesignConfig, walls: Wall[], brief: DesignBrief): Opening[] {
  const house = isHouse(brief.type);
  const out: Opening[] = [];
  let n = 0;
  const add = (o: Omit<Opening, 'id'>) => out.push({ id: `o${++n}`, ...o });
  const centred = (from: number, to: number, w: number) => { const c = (from + to) / 2; return [round(c - w / 2, 3), round(c + w / 2, 3)] as const; };
  const door = (r: Room, e: Edge, w: number, external: boolean, label: string, at: 'centre' | 'end' = 'centre') => {
    const atM = round(e.at, 3);
    const span = e.to - e.from;
    const wideEnough = span >= 2 * cfg.minDoorM + 0.4;
    const neighbour = wideEnough && !external && house && r.storey === 0 && rooms.find((other) => {
      if (other === r || other.storey !== r.storey) return false;
      const edge = shared(r, other);
      return edge?.dir === e.dir && Math.abs(edge.at - e.at) < 1e-3 && edge.from <= e.from && edge.to >= e.to;
    });
    const style: PassageStyle | undefined = neighbour
      ? ((LIVING_KINDS.has(r.kind) && (LIVING_KINDS.has(neighbour.kind) || neighbour.kind === 'corridor'))
          || (LIVING_KINDS.has(neighbour.kind) && r.kind === 'corridor'))
        ? (brief.style === 'classic' || (brief.style === 'tropical' && (r.kind === 'lounge' || neighbour.kind === 'lounge'))) ? 'arch' : 'open'
        : r.kind === 'kitchen' && neighbour.kind === 'dining' ? 'arch' : undefined
      : undefined;
    const fitsWall = (a: number, b: number) => external || walls.some((wall) => wall.storey === r.storey && wall.dir === e.dir
      && wall.at === atM && wall.from <= a && wall.to >= b);
    const wide = style ? Math.min(span - 0.4, cfg.doorM.internal * (style === 'open' ? 2.5 : 2)) : 0;
    const [left, right] = centred(e.from, e.to, wide);
    const passage = style && fitsWall(left, right) ? style : undefined;
    const width = Math.min(w, span - 0.2);
    const [a, b] = passage ? [left, right]
      : at === 'centre' ? centred(e.from, e.to, width) : [round(e.to - 0.3 - width, 3), round(e.to - 0.3, 3)];
    if (!fitsWall(a, b) || (passage && out.some((opening) => opening.storey === r.storey && opening.dir === e.dir && opening.at === atM
      && Math.min(b, opening.to) - Math.max(a, opening.from) > 1e-6))) return;
    const rise = passage === 'arch' ? Math.max(0, Math.min(wide / 4, cfg.storeyHeightM - cfg.slabM - cfg.doorHeightM)) : 0;
    const suffix = passage === 'arch' ? 'archway' : 'open passage';
    add({ storey: r.storey, kind: 'door', dir: e.dir, at: atM, from: a, to: b, sillM: 0, headM: cfg.doorHeightM + rise,
      external, roomId: r.id, label: passage ? `${r.name} ${suffix}` : label,
      ...(passage ? { passage } : {}), ...(rise > 0 ? { archRiseM: rise } : {}) });

  };
  const longest = (es: Edge[]) => [...es].sort((p, q) => (q.to - q.from) - (p.to - p.from))[0];
  // Street-facing first: the lowest front edge, then the longest.
  const streetward = (es: Edge[]) => es.filter((e) => e.side === 'front').sort((p, q) => p.at - q.at || (q.to - q.from) - (p.to - p.from))[0];
  const outsideOf = new Map(rooms.map((r) => [r.id, outsidePieces(r, rooms)]));
  const courtyard = house && rooms.some((r) => r.kind === 'corridor' && r.glazing === 'full-height');

  for (const r of rooms) {
    if (r.kind === 'corridor') {
      // A hall or lobby longer than 3 m gets a window where it meets an outside wall (no dark passages).
      const e = longest(outsideOf.get(r.id)!);
      if (house && r.glazing === 'full-height') {
        // A gallery: glass between piers all along it, with wide doors to the court or garden on its longest side.
        const doorsOn = e && e.to - e.from >= 3 ? e : undefined;
        for (const g of outsideOf.get(r.id)!) {
          const L = g.to - g.from; if (L < 1.4) continue;
          const n = Math.max(1, Math.round(L / 2.5)); const bay = L / n;
          for (let k = 0; k < n; k++) {
            const [a, b] = centred(g.from + bay * k, g.from + bay * (k + 1), bay - 0.36); const way = g === doorsOn && k === Math.floor(n / 2) && !(r.name === 'Entrance hall' && g.side === 'front');
            if (way) door(r, { ...g, from: g.from + bay * k, to: g.from + bay * (k + 1) }, Math.min(1.8, bay - 0.4), true, 'Garden doors');
            else add({ storey: r.storey, kind: 'window', dir: g.dir, at: round(g.at, 3), from: a, to: b, sillM: 0.05, headM: Math.max(cfg.doorHeightM, Math.min(2.7, cfg.storeyHeightM - cfg.slabM - 0.3)), external: true, roomId: r.id, label: `${r.name} glazed wall` });
          }
        }
      } else if (!house) {
        // Daylight in the halls of larger buildings: a window every few metres where a hall meets the open air.
        for (const g of outsideOf.get(r.id)!) {
          const n = Math.floor((g.to - g.from) / 2.4) || (g.to - g.from >= 1 ? 1 : 0); const bay = (g.to - g.from) / n;
          for (let k = 0; k < n; k++) { const [a, b] = centred(g.from + bay * k, g.from + bay * (k + 1), Math.min(1.5, bay - 0.4)); add({ storey: r.storey, kind: 'window', dir: g.dir, at: round(g.at, 3), from: a, to: b, sillM: cfg.window.sillM, headM: cfg.window.sillM + cfg.window.heightM, external: true, roomId: r.id, label: `${r.name} window` }); }
        }
      } else if (house && Math.max(r.w, r.d) > 3 && e && e.to - e.from >= 0.9) {
        const w = Math.min(1.2, e.to - e.from - 0.3);
        const [a, b] = centred(e.from, e.to, w);
        add({ storey: r.storey, kind: 'window', dir: e.dir, at: round(e.at, 3), from: a, to: b, sillM: cfg.window.sillM, headM: cfg.window.sillM + cfg.window.heightM, external: true, roomId: r.id, label: `${r.name} window` });
      }
      continue;
    }
    const same = rooms.filter((o) => o.storey === r.storey && o.id !== r.id);
    const outside = outsideOf.get(r.id)!;
    // Door: from a hallway; else off a living space; a wet room in an outbuilding off its room; else from outside.
    if (r.kind === 'ensuite') {
      // An ensuite opens from its own bedroom: the one it is named for, else the master, else any bedroom beside it.
      const owner = same.find((m) => (m.kind === 'master' || m.kind === 'bedroom') && shared(r, m) && r.name.startsWith(m.name))
        ?? same.find((m) => m.kind === 'master' && shared(r, m)) ?? same.find((m) => m.kind === 'bedroom' && shared(r, m));
      if (owner) door(r, shared(r, owner)!, cfg.doorM.wet, false, 'Ensuite door');
    } else if (r.kind !== 'stair' && r.kind !== 'lift') {
      const width = WET.has(r.kind) ? cfg.doorM.wet : cfg.doorM.internal;
      // A hall counts when it shares enough wall for a door.
      const beside = (c: Room) => { const e = shared(r, c); return !!e && e.to - e.from >= 1; };
      const hall = r.kind === 'lobby' && !house && same.some((c) => c.kind === 'corridor' && shared(r, c)) ? undefined
        : same.find((c) => c.kind === 'corridor' && beside(c)) ?? (house ? undefined : same.find((c) => c.kind === 'lobby' && r.kind !== 'lobby' && beside(c)));
      const hub = HUBS.map((k) => same.find((h) => h.kind === k && h.block === r.block && shared(r, h))).find(Boolean);
      const host = WET.has(r.kind) ? same.find((h) => (h.kind === 'bedroom' || h.kind === 'master') && h.block === r.block && shared(r, h)) : undefined;
      const living = r.kind === 'living' || r.kind === 'living-kitchen';
      // Upper floors with no landing open off their stair (each house in a terrace).
      const landing = r.storey > 0 ? same.find((st) => st.kind === 'stair' && shared(r, st)) : undefined;
      // A store with no hallway (a pantry or wardrobe) opens from the kitchen or bedroom it serves, on the longest wall.
      const len = (o: Room) => { const e = shared(r, o); return e ? e.to - e.from : 0; };
      const annex = /^(Wardrobe|Walk-in wardrobe|Pantry)$/.test(r.name);
      const owner = r.kind === 'store' && (annex || !hall)
        ? same.filter((h) => (h.kind === 'kitchen' || h.kind === 'master' || h.kind === 'bedroom') && h.block === r.block && len(h) >= 1)
          .sort((p, q) => (q.kind === 'kitchen' ? 1 : 0) - (p.kind === 'kitchen' ? 1 : 0) || len(q) - len(p))[0]
        : undefined;
      // A kitchen opens from the dining room it serves before any hall (guests at the door never look into it).
      const servery = r.kind === 'kitchen' ? same.find((h) => h.kind === 'dining' && shared(r, h) && shared(r, h)!.to - shared(r, h)!.from >= 1.2) : undefined;
      const oneUnit = r.kind === 'store' && same.some((k) => k.kind === 'kitchen' && openLivingBoundary(r, k, brief, cfg));
      if (oneUnit) { /* part of the kitchen: no wall, no door */ }
      else if (owner && (annex || !hall)) door(r, shared(r, owner)!, width, false, `${r.name} door`);
      else if (servery) door(r, shared(r, servery)!, width, false, 'Kitchen to dining door');
      else if (hall) door(r, shared(r, hall)!, width, false, `${r.name} door`);
      else if (hub && !living) door(r, shared(r, hub)!, width, false, `${r.name} door`);
      else if (host) door(r, shared(r, host)!, width, false, `${r.name} door`);
      else if (landing) door(r, shared(r, landing)!, width, false, `${r.name} door`);
      else if (!living && r.storey === 0) {
        const e = streetward(outside) ?? longest(outside);
        if (e) door(r, e, cfg.doorM.external, true, `${r.name} entrance`);
      }
    }
    // Front door into the living space (on the street side when it reaches it), else into the hallway.
    if (r.storey === 0 && (r.kind === 'living' || r.kind === 'living-kitchen')) {
      // An entrance hall that reaches the street takes the front door (the visitor arrives in a hall, not the lounge).
      const entry = rooms.find((c) => c.kind === 'corridor' && c.storey === 0 && c.name === 'Entrance hall' && !!streetward(outsideOf.get(c.id)!));
      if (entry && !out.some((o) => o.label === 'Front door')) {
        // A side entrance where asked for and the hall has a side wall of its own long enough for a door.
        const side = cfg.entrySide ? outsideOf.get(entry.id)!.filter((x) => x.dir === 'v' && x.to - x.from >= cfg.doorM.entrance + 0.4).sort((p, q) => (q.to - q.from) - (p.to - p.from))[0] : undefined;
        const e = side ?? streetward(outsideOf.get(entry.id)!)!;
        door(entry, e, Math.min(cfg.doorM.entrance, e.to - e.from - 0.2), true, 'Front door');
      }
      const front = entry ? undefined : streetward(outside);
      // The living room's own hallway, else an entrance hall elsewhere that reaches the street (a pavilion plan).
      const hall = rooms.find((c) => c.kind === 'corridor' && c.storey === 0 && c.block === r.block)
        ?? rooms.find((c) => c.kind === 'corridor' && c.storey === 0 && !!streetward(outsideOf.get(c.id)!));
      const hallFront = hall ? streetward(outsideOf.get(hall.id)!) : undefined;
      if (entry) { /* the entrance hall has the front door */ }
      else if (front) door(r, front, cfg.doorM.entrance, true, 'Front door');
      else if (hall && hallFront) door(hall, hallFront, Math.min(cfg.doorM.entrance, hall.w - 0.2), true, 'Front door');
      else if (outside.length) door(r, longest(outside)!, cfg.doorM.entrance, true, 'Front door');
    }
    // A living room with no door yet opens wide off the dining room or lounge beside it.
    if (r.storey === 0 && (r.kind === 'living' || r.kind === 'living-kitchen') && !out.some((o) => o.roomId === r.id && o.kind === 'door')) {
      const hub = same.find((h) => (h.kind === 'dining' || h.kind === 'lounge') && shared(r, h));
      const e = hub ? shared(r, hub)! : undefined;
      if (e && e.to - e.from >= 1.4) door(r, e, Math.min(2.4, e.to - e.from - 0.4), false, `${r.name} opening`);
    }
    // The kitchen serves straight into the dining room when they share a wall.
    if (r.kind === 'kitchen') {
      const dining = same.find((h) => h.kind === 'dining' && shared(r, h));
      const e = dining ? shared(r, dining)! : undefined;
      if (e && e.to - e.from >= 1.2 && !out.some((o) => o.roomId === r.id && o.kind === 'door' && Math.abs(o.at - e.at) < 1e-6 && o.dir === e.dir)) door(r, e, cfg.doorM.internal, false, 'Kitchen to dining door');
    }
    // A living room on a court opens onto it.
    if (r.storey === 0 && (r.kind === 'living' || r.kind === 'living-kitchen') && courtyard) {
      const back = longest(outside.filter((e) => e.side === 'rear'));
      if (back && back.to - back.from >= 3) door(r, back, 1.8, true, 'Garden doors', 'end');
    }
    if (r.storey === 0 && r.kind === 'kitchen') {
      const side = longest(outside.filter((e) => e.side !== 'front'));
      if (side && side.to - side.from >= cfg.doorM.external + 2.1) door(r, side, cfg.doorM.external, true, 'Kitchen door', 'end');
    }
    // Shops open to the street; loading bays and halls get wide doors and fire exits to the outside.
    if (r.storey === 0 && r.kind === 'shop') {
      const front = streetward(outside);
      if (front && front.to - front.from >= 1.5) door(r, front, Math.min(2.4, front.to - front.from - 0.4), true, `${r.name} front`);
    }
    if (r.storey === 0 && r.kind === 'loading') {
      const e = streetward(outside) ?? longest(outside);
      if (e && e.to - e.from >= 3.4) door(r, e, 3.0, true, 'Loading door');
    }
    if (r.storey === 0 && (r.kind === 'hall' || r.kind === 'warehouse')) {
      const e = longest(outside.filter((x) => x.side !== 'front')) ?? longest(outside);
      if (e && e.to - e.from >= 2.2) door(r, e, 1.8, true, 'Fire exit', 'end');
    }
    if (r.kind === 'stair') {
      // The stair opens onto the hall at its foot and, above, at its head.
      for (const e of stairOpenings(rooms, r, cfg.storeyHeightM)) {
        const span = e.to - e.from; const w = Math.min(span - 0.1, 2.2); const [a, b] = centred(e.from, e.to, w); const at = round(e.at, 3);
        const wall = walls.some((k) => k.storey === e.storey && k.dir === e.dir && Math.abs(k.at - at) < 1e-6 && k.from <= a + 1e-6 && k.to >= b - 1e-6);
        if (wall && w >= 0.6 && !out.some((o) => o.storey === e.storey && o.dir === e.dir && Math.abs(o.at - at) < 1e-6 && Math.min(b, o.to) - Math.max(a, o.from) > 1e-6)) {
          add({ storey: e.storey, kind: 'door', dir: e.dir, at, from: a, to: b, sillM: 0, headM: cfg.doorHeightM, external: false, roomId: r.id, label: 'Stair opening', passage: 'open' });
        }
      }
    }
    if (r.kind === 'lift' || r.kind === 'cinema') continue;
    // Windows on outside walls: wet rooms get a small high window; habitable rooms enough glass for daylight.
    const sorted = [...outside].sort((p, q) => (q.to - q.from) - (p.to - p.from));
    if (!sorted.length) continue;
    if (WET.has(r.kind) || HIGH_LIT.has(r.kind) || r.kind === 'warehouse') {
      const e = sorted[0]!;
      const w = Math.min(cfg.window.wetWidthM, e.to - e.from - 0.3);
      if (w < 0.3) continue;
      const [a, b] = centred(e.from, e.to, w);
      add({ storey: r.storey, kind: 'window', dir: e.dir, at: round(e.at, 3), from: a, to: b, sillM: cfg.window.wetSillM, headM: cfg.window.wetSillM + cfg.window.wetHeightM, external: true, roomId: r.id, label: `${r.name} window` });
      continue;
    }
    let needM2 = (r.w * r.d * cfg.minWindowPctOfFloor) / 100;
    // A second, smaller window on another wall when there is one, so air can move through the room.
    let crossDone = false;
    for (const e of sorted) {
      if (needM2 <= 0 && crossDone) break;
      const doorOps = out.filter((o) => o.kind === 'door' && o.storey === r.storey && o.dir === e.dir && Math.abs(o.at - e.at) < 1e-6);
      // Free stretches of this wall after any door, keeping 0.3 m returns at the ends and beside the door.
      let free: [number, number][] = [[e.from + 0.3, e.to - 0.3]];
      for (const o of doorOps) free = free.flatMap(([p, q]) => [[p, Math.min(q, o.from - 0.3)], [Math.max(p, o.to + 0.3), q]] as [number, number][]).filter(([p, q]) => q - p >= 0.6);
      free.sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]));
      const span = free[0];
      // A stub of wall too short for a window (and its returns) has none.
      if (!span || span[1] - span[0] < 0.4) continue;
      const want = needM2 > 0 ? Math.max(0.9, Math.ceil((needM2 / cfg.window.heightM) * 10 * 1.2) / 10) : 0.9;
      // Generous glazing on the main wall of rooms that ask for it: large windows, or floor-to-ceiling glass.
      const first = !out.some((o) => o.roomId === r.id && o.kind === 'window');
      const g = first ? r.glazing ?? 'standard' : 'standard';
      const len = span[1] - span[0];
      const w = g === 'full-height' ? Math.min(len, Math.max(want, 2.4, round(len * 0.7, 1))) : g === 'large' ? Math.min(len, Math.max(want, 1.8, round(len * 0.55, 1))) : Math.min(len, want);
      const [sill, head] = g === 'full-height' ? [0.05, Math.max(cfg.doorHeightM, Math.min(2.7, cfg.storeyHeightM - cfg.slabM - 0.3))] : g === 'large' ? [0.6, 2.4] : [cfg.window.sillM, cfg.window.sillM + cfg.window.heightM];
      if (needM2 <= 0 && out.some((o) => o.roomId === r.id && o.kind === 'window' && o.dir === e.dir && Math.abs(o.at - e.at) < 1e-6)) continue;
      const [a, b] = centred(span[0], span[1], w);
      add({ storey: r.storey, kind: 'window', dir: e.dir, at: round(e.at, 3), from: a, to: b, sillM: sill, headM: head, external: true, roomId: r.id, label: g === 'full-height' ? `${r.name} glazed wall` : `${r.name} window` });
      if (needM2 <= 0) crossDone = true;
      needM2 -= w * (head - sill);
    }
  }
  connect(rooms, out, add, cfg, brief);
  if (house) ownDoors(rooms, out, add, cfg);
  // Larger buildings: a main entrance into the lobby, else into the ground-floor corridor.
  // Every separate building (two blocks round a court) gets its own main entrance.
  const groupOf = (b: string) => (/^[ab]b\d+$/.test(b) ? b[0]! : 'main');
  const groups = [...new Set(rooms.filter((r) => r.storey === 0).map((r) => groupOf(r.block)))];
  for (const g of house ? [] : groups) {
    const mine = (r: Room) => groupOf(r.block) === g;
    if (out.some((o) => (o.label === 'Front door' || o.label === 'Main entrance') && rooms.some((r) => r.id === o.roomId && mine(r)))) continue;
    const lobby = rooms.find((r) => r.storey === 0 && r.kind === 'lobby' && mine(r));
    const hall = rooms.find((r) => r.storey === 0 && r.kind === 'corridor' && mine(r));
    for (const r of [lobby, hall]) {
      if (!r) continue;
      const outside = outsideOf.get(r.id)!;
      // A side entrance where asked for (a variant knob, `variants.ts`) and the lobby or corridor reaches a side wall.
      const side = cfg.entrySide ? outside.filter((x) => x.dir === 'v' && x.to - x.from >= 1.4).sort((p, q) => (q.to - q.from) - (p.to - p.from))[0] : undefined;
      const e = side ?? streetward(outside) ?? longest(outside);
      if (e && e.to - e.from >= 1.2) { door(r, e, Math.min(1.8, e.to - e.from - 0.2), true, 'Main entrance'); break; }
    }
  }
  return clearOfDoors(out, rooms, outsideOf);
}

/** Doors and windows along a bent wall at their true width: where the plan is squeezed they are drawn wider in it, and the other way round. */
function trueOpenings(ops: Opening[], shape: Shape | undefined, walls: Wall[]): Opening[] {
  if (!bends(shape)) return ops;
  return ops.map((o) => {
    if (o.dir !== 'h') return o;
    const k = stretchAt(shape, o.at); if (k >= 1) return o; // a wall stretched by the bend only has wider glass
    const w = walls.find((x) => x.storey === o.storey && x.dir === 'h' && Math.abs(x.at - o.at) < 1e-3 && x.from <= o.from + 1e-3 && x.to >= o.to - 1e-3);
    const others = ops.filter((p) => p !== o && p.storey === o.storey && p.dir === 'h' && Math.abs(p.at - o.at) < 1e-3);
    const lo = Math.max(w ? w.from + 0.12 : o.from, ...others.filter((p) => p.to <= o.from + 1e-6).map((p) => p.to + 0.15)), hi = Math.min(w ? w.to - 0.12 : o.to, ...others.filter((p) => p.from >= o.to - 1e-6).map((p) => p.from - 0.15));
    const c = (o.from + o.to) / 2, want = (o.to - o.from) / k; const from = Math.max(lo, Math.min(c - want / 2, hi - want)), to = Math.min(hi, Math.max(c + want / 2, lo + want));
    return to - from > 0.2 ? { ...o, from: round(from, 3), to: round(to, 3) } : o;
  });
}

/**
 * Windows never share a piece of wall with a door (rooms are visited in turn, so a hall can get its window before the
 * front door is put in): one that does moves to the longest clear stretch of its room's outside wall, narrower if it
 * must be, and is left out when no stretch has room for it.
 */
function clearOfDoors(out: Opening[], rooms: Room[], outsideOf: Map<string, Edge[]>): Opening[] {
  const gap = 0.15;
  const clash = (a: Opening, b: Opening) => a !== b && a.storey === b.storey && a.dir === b.dir && Math.abs(a.at - b.at) < 1e-6 && Math.min(a.to, b.to) - Math.max(a.from, b.from) > -gap + 1e-6;
  const kept = [...out];
  for (const w of out) {
    if (w.kind !== 'window' || !kept.some((o) => o.kind === 'door' && o.external && clash(w, o))) continue;
    const room = rooms.find((r) => r.id === w.roomId);
    const others = kept.filter((o) => o !== w && o.storey === w.storey);
    let best: { e: Edge; from: number; to: number } | null = null;
    for (const e of room ? outsideOf.get(room.id) ?? [] : []) {
      let free: [number, number][] = [[e.from + 0.2, e.to - 0.2]];
      for (const o of others) if (o.dir === e.dir && Math.abs(o.at - e.at) < 1e-3) free = free.flatMap(([p, q]) => ([[p, Math.min(q, o.from - gap)], [Math.max(p, o.to + gap), q]] as [number, number][]).filter(([a, b]) => b - a >= 0.45));
      for (const [p, q] of free) if (q - p >= 0.45 && (!best || q - p > best.to - best.from)) best = { e, from: p, to: q };
    }
    if (!best) { kept.splice(kept.indexOf(w), 1); continue; }
    const width = Math.min(w.to - w.from, best.to - best.from); const mid = (best.from + best.to) / 2;
    kept[kept.indexOf(w)] = { ...w, dir: best.e.dir, at: round(best.e.at, 3), from: round(mid - width / 2, 3), to: round(mid + width / 2, 3) };
  }
  return kept;
}

/**
 * The door graph: walks from the entrances through doors, open halls (halls that meet are open to each other) and
 * stairs, and gives any room or hall it cannot reach a door to a reachable neighbour (a hall first, then a living
 * space). Generated plans fail most often by leaving rooms unreachable; this makes every plan walkable.
 */
/** Every bathroom that belongs to a bedroom has its door to that bedroom, and every room its own way in. */
function ownDoors(rooms: Room[], out: Opening[], add: (o: Omit<Opening, 'id'>) => void, cfg: DesignConfig) {
  for (const r of rooms.filter((x) => x.kind === 'ensuite')) {
    const beds = rooms.filter((b) => b.storey === r.storey && (b.kind === 'master' || b.kind === 'bedroom') && (shared(r, b)?.to ?? 0) - (shared(r, b)?.from ?? 0) >= cfg.minDoorM + 0.2);
    const own = beds.find((b) => r.name.startsWith(b.name)) ?? beds.find((b) => b.kind === 'master') ?? beds[0]; if (!own) continue;
    const e = shared(r, own)!; if (out.some((o) => o.kind === 'door' && o.storey === r.storey && o.dir === e.dir && Math.abs(o.at - e.at) < 1e-3 && Math.min(o.to, e.to) - Math.max(o.from, e.from) > 0.35)) continue;
    const w = Math.min(cfg.doorM.wet, e.to - e.from - 0.2); const c = (e.from + e.to) / 2;
    add({ storey: r.storey, kind: 'door', dir: e.dir, at: round(e.at, 3), from: round(c - w / 2, 3), to: round(c + w / 2, 3), sillM: 0, headM: cfg.doorHeightM, external: false, roomId: r.id, label: 'Ensuite door' });
  }
}

function connect(rooms: Room[], out: Opening[], add: (o: Omit<Opening, 'id'>) => void, cfg: DesignConfig, brief: DesignBrief) {
  const byId = new Map(rooms.map((r) => [r.id, r]));
  // The room on the other side of each door, worked out once per door (doors are only ever added between passes).
  const acrossCache = new Map<Opening, Room | undefined>();
  const across = (o: Opening): Room | undefined => {
    if (acrossCache.has(o)) return acrossCache.get(o);
    const r = byId.get(o.roomId);
    const x = r ? rooms.find((y) => y.id !== r.id && y.storey === o.storey && (() => {
      const e = shared(r, y);
      return !!e && e.dir === o.dir && Math.abs(e.at - o.at) < 1e-3 && Math.min(e.to, o.to) - Math.max(e.from, o.from) > 0.1;
    })()) : undefined;
    acrossCache.set(o, x);
    return x;
  };
  // Links that need no door: halls open into each other, stairs join the floors and open onto the hall beside them.
  const fixedLinks = new Map<string, Room[]>(rooms.map((r) => [r.id, []]));
  for (const r of rooms) {
    for (const x of rooms) {
      if (x.id === r.id) continue;
      const halls = x.storey === r.storey && openHalls(r, x, brief);
      const stairs = r.kind === 'stair' && x.kind === 'stair' && Math.abs(x.x - r.x) < 1e-3 && Math.abs(x.y - r.y) < 1e-3;
      const stairHall = (r.kind === 'stair' && x.kind === 'corridor' || r.kind === 'corridor' && x.kind === 'stair') && x.storey === r.storey;
      if (stairs || ((halls || stairHall) && shared(r, x)) || openLivingBoundary(r, x, brief, cfg)) fixedLinks.get(r.id)!.push(x);
    }
  }
  for (let pass = 0; pass < 12; pass++) {
    // Doors as links both ways.
    const links = new Map<string, Room[]>();
    const link = (a: Room, b: Room) => { links.set(a.id, [...(links.get(a.id) ?? []), b]); links.set(b.id, [...(links.get(b.id) ?? []), a]); };
    for (const o of out) {
      if (o.kind !== 'door' || o.external) continue;
      const a = byId.get(o.roomId); const b = across(o);
      if (a && b) link(a, b);
    }
    const reach = new Set<string>();
    const queue: Room[] = [];
    const visit = (r?: Room) => { if (r && !reach.has(r.id)) { reach.add(r.id); queue.push(r); } };
    for (const o of out) if (o.kind === 'door' && o.external) visit(byId.get(o.roomId));
    if (!queue.length) return;
    while (queue.length) {
      const r = queue.shift()!;
      for (const x of links.get(r.id) ?? []) visit(x);
      for (const x of fixedLinks.get(r.id) ?? []) visit(x);
    }
    const lost = rooms.filter((r) => !reach.has(r.id) && r.kind !== 'lift');
    if (!lost.length) return;
    let fixed = false;
    for (const r of lost) {
      const len = (x: Room) => { const e = shared(r, x); return e ? e.to - e.from : 0; };
      const rank = (x: Room) => (x.kind === 'corridor' ? 0 : HUBS.includes(x.kind) && x.kind !== 'living' ? 1 : x.kind === 'living' || x.kind === 'stair' ? 2 : 3);
      const host = rooms.filter((x) => x.storey === r.storey && reach.has(x.id) && len(x) >= 1.0 && !['bathroom', 'ensuite', 'wc', 'store', 'master', 'bedroom'].includes(x.kind))
        .sort((p, q) => rank(p) - rank(q) || len(q) - len(p))[0];
      if (!host) continue;
      const e = shared(r, host)!;
      const wide = r.kind === 'corridor' || host.kind === 'corridor' ? Math.min(1.6, e.to - e.from - 0.2) : Math.min(cfg.doorM.internal, e.to - e.from - 0.2);
      const [a, b] = [round((e.from + e.to) / 2 - wide / 2, 3), round((e.from + e.to) / 2 + wide / 2, 3)];
      const owner = r.kind === 'corridor' ? host : r;
      add({ storey: r.storey, kind: 'door', dir: e.dir, at: round(e.at, 3), from: a, to: b, sillM: 0, headM: cfg.doorHeightM, external: false, roomId: owner.id, label: `${r.kind === 'corridor' ? r.name : r.name} opening` });
      fixed = true;
      break;
    }
    if (!fixed) return;
  }
}

// ---------------------------------------------------------------- the architect's checklist

export function checkDesign(d: Design, base: DesignConfig = DEFAULT_DESIGN_CONFIG): DesignCheck[] {
  const cfg0 = sizedConfig(d.plot, d.brief, base);
  // A house made larger as a whole has halls longer in proportion.
  const cfg = d.grown ? { ...cfg0, maxHouseHallM: cfg0.maxHouseHallM * Math.min(d.grown, 1.35), maxHousePassageM: cfg0.maxHousePassageM * Math.min(d.grown, 1.25), maxGalleryM: cfg0.maxGalleryM * Math.min(d.grown, 1.25) } : cfg0;
  const out: DesignCheck[] = [];
  const push = (code: string, label: string, ok: boolean | DesignCheckStatus, detail: string) => out.push({ code, label, status: typeof ok === 'string' ? ok : ok ? 'pass' : 'fail', detail });
  const env = d.envelope;
  const ground = groundRects(d); const slack = bends(d.shape) ? 0.02 : 1e-6;
  const inside = ground.every((b) => b.x >= env.x - slack && b.y >= env.y - slack && b.x + b.w <= env.x + env.w + slack && b.y + b.d <= env.y + env.d + slack);
  push('setbacks', 'Building lines and setbacks', inside, `At least ${cfg.setbacksM.front} m front, ${cfg.setbacksM.side} m sides, ${cfg.setbacksM.rear} m rear kept clear.`);
  if (d.brief.site) {
    const z = d.brief.site; const kept = ground.filter((b) => b.kind === 'house').every((b) => b.x >= z.x - 0.03 && b.y >= z.y - 0.03 && b.x + b.w <= z.x + z.w + 0.03 && b.y + b.d <= z.y + z.d + 0.03);
    push('chosen-area', 'On the ground you chose', kept, kept ? `The building stays inside the ${round(z.w, 1)} × ${round(z.d, 1)} m you marked.` : 'The building goes outside the ground you marked.');
  }
  if (d.brief.region && !d.brief.site) {
    const poly = d.brief.region; const houses = ground.filter((b) => b.kind === 'house');
    const kept = houses.every((b) => rectInPolygon(b, poly));
    push('region', 'Inside the area you marked', kept, kept ? 'The building stays inside the part of the land you marked.' : 'The building goes outside the part of the land you marked.');
  }
  push('coverage', 'Site coverage', d.metrics.coveragePct <= cfg.maxCoveragePct, `${d.metrics.coveragePct}% of the plot is built on (limit ${cfg.maxCoveragePct}%).`);
  const house = isHouse(d.brief.type);
  push('ceiling', 'Ceiling height', d.storeyHeightM - cfg.slabM >= cfg.minCeilingM, `${round(d.storeyHeightM - cfg.slabM, 2)} m clear (minimum ${cfg.minCeilingM} m).`);

  const small = d.rooms.filter((r) => r.kind !== 'corridor' && r.kind !== 'stair' && r.kind !== 'lift').filter((r) => {
    const rule = cfg.rooms[r.kind as RuledKind];
    return trueArea(d.shape, r) < rule.minM2 - 0.05 || Math.min(trueWidth(d.shape, r), r.d) < rule.minDimM - 0.02;
  });
  // Say which limit each room misses, so a person (or the AI designer on its repair round) knows what to change.
  const why = (r: Room) => {
    const rule = cfg.rooms[r.kind as RuledKind];
    const narrow = Math.min(trueWidth(d.shape, r), r.d) < rule.minDimM - 0.02;
    return `${r.name} (${round(trueArea(d.shape, r), 1)} m², ${round(Math.min(trueWidth(d.shape, r), r.d), 2)} m wide; ${narrow ? `needs at least ${rule.minDimM} m wide` : `needs at least ${rule.minM2} m²`}${narrow && r.kind === 'lobby' ? ', or make a narrow hall a corridor' : ''})`;
  };
  push('room-sizes', 'Minimum room sizes', !small.length, small.length ? `Too small: ${small.map(why).join(', ')}.` : 'Every room meets its minimum floor area and width.');

  const dark = underlitRooms(d, cfg);
  push('daylight', 'Natural light and ventilation', dark.length ? (house ? false : 'warn') : true, dark.length ? `Not enough window area: ${dark.map((r) => r.name).join(', ')}.` : `Every habitable room has windows of at least ${cfg.minWindowPctOfFloor}% of its floor area.`);

  const unvented = d.rooms.filter((r) => WET.has(r.kind) && !d.openings.some((o) => o.roomId === r.id && o.kind === 'window'));
  push('wet-ventilation', 'Bathroom and WC ventilation', unvented.length ? 'warn' : 'pass', unvented.length ? `${unvented.map((r) => r.name).join(', ')} need mechanical extract ventilation.` : 'Every bathroom and WC has an outside window.');

  const corridors = d.rooms.filter((r) => r.kind === 'corridor');
  if (house) {
    // No hallway strips in a home: halls and lobbies stay short and room-like (Alexander: avoid corridors; keep
    // passages short). The longest straight run of any hall.
    // A narrow passage may only be short; a lobby (wider, with doors round it) a little longer.
    const len = (c: Room) => Math.max(c.w, c.d); const wide = (c: Room) => Math.min(c.w, c.d) >= 1.6 - 1e-6;
    const stairs = d.rooms.filter((r) => r.kind === 'stair');
    const withStair = (c: Room) => stairs.some((s) => s.storey === c.storey && !!shared(c, s));
    // A gallery is its own wing, glazed to the garden or a court: a garden walk, not a corridor.
    const gallery = (c: Room) => wide(c) && (bends(d.shape) && c.glazing === 'full-height' || d.rooms.every((r) => r.block !== c.block || r.kind === 'corridor'));
    const tooLong = corridors.filter((c) => len(c) > (gallery(c) ? (d.shape?.kind === 'round' ? 60 : /\.(clusters|comb)\./.test(d.id) ? 26 : cfg.maxGalleryM) : wide(c) ? cfg.maxHouseHallM + (withStair(c) ? cfg.stairHallExtraM : 0) : cfg.maxHousePassageM + (withStair(c) ? cfg.stairHallExtraM : 0)) + 1e-6).sort((p, q) => len(q) - len(p));
    const longestHall = Math.max(0, ...corridors.map(len));
    push('circulation', 'No long corridors', !tooLong.length, !tooLong.length
      ? `Rooms open off halls, lobbies and living spaces; the longest is ${round(longestHall, 1)} m.`
      : `${tooLong[0]!.name} runs ${round(len(tooLong[0]!), 1)} m; homes are planned round halls and short lobbies (passages at most ${cfg.maxHousePassageM} m, lobbies ${cfg.maxHouseHallM} m).`);
  }
  if (house && d.brief.allEnsuite) {
    // Every bedroom of its own house (not the boys' quarters) has its own toilet, unless they said otherwise.
    const own = d.rooms.filter((r) => r.kind === 'ensuite'); const left = d.rooms.filter((r) => (r.kind === 'bedroom' || r.kind === 'master') && r.block !== 'bq' && r.block !== 'garden' && !own.some((e) => doorBetween(d.openings, r, e)));
    push('own-toilet', 'A toilet for every bedroom', !left.length, left.length ? `${left.map((r) => r.name).join(', ')} ${left.length > 1 ? 'have' : 'has'} no toilet of ${left.length > 1 ? 'their' : 'its'} own.` : 'Every bedroom has its own toilet and shower.');
  }
  if (house) { const bad = linkProblems(d); push('connections', 'How the rooms connect', !bad.length, bad.length ? bad.slice(0, 3).join(' ') : 'Every room has its own door, arch or open side; bathrooms open to the rooms they serve.'); }
  push('corridors', 'Corridor width', corridors.every((c) => Math.min(c.w, c.d) >= cfg.minCorridorM - 1e-6), `Hallways are ${cfg.corridorM} m wide (minimum ${cfg.minCorridorM} m).`);
  const narrow = d.openings.filter((o) => o.kind === 'door' && (o.to - o.from) * (o.dir === 'h' ? stretchAt(d.shape, o.at) : 1) < cfg.minDoorM - 0.011);
  push('doors', 'Door widths', !narrow.length, narrow.length ? `${narrow.length} door(s) narrower than ${cfg.minDoorM} m.` : `Every door is at least ${cfg.minDoorM} m wide; the front door is ${cfg.doorM.entrance} m.`);

  const bedrooms = d.rooms.filter((r) => r.kind === 'bedroom' || r.kind === 'master');
  const privateAccess = bedrooms.every((b) => d.openings.some((o) => o.roomId === b.id && o.kind === 'door'));
  if (bedrooms.length) push('privacy', 'Bedrooms reached from circulation', privateAccess, 'Each bedroom opens off a hallway or landing, never through another bedroom.');
  const shut = d.rooms.filter((r) => r.kind !== 'corridor' && r.kind !== 'stair' && r.kind !== 'lift' && r.kind !== 'ensuite' && !d.openings.some((o) => o.roomId === r.id && o.kind === 'door'));
  if (!house && shut.length) push('access', 'Every room has a door', 'warn', `No door yet: ${shut.slice(0, 4).map((r) => r.name).join(', ')}${shut.length > 4 ? '…' : ''}.`);
  const escape = d.rooms.filter((r) => r.storey === 0 && r.kind !== 'corridor').length > 0 && d.openings.some((o) => o.external && o.kind === 'door');
  push('escape', 'Entrance and escape', escape && d.openings.filter((o) => o.external && o.kind === 'door').length >= (d.storeys > 1 ? 1 : 1), `${d.openings.filter((o) => o.external && o.kind === 'door').length} external door(s).`);
  const groundWc = d.rooms.some((r) => r.storey === 0 && WET.has(r.kind));
  // Toilets and bathrooms never share a wall with a kitchen or a dining room (hygiene, smell and noise).
  const DIRTY = new Set<RoomKind>(['wc', 'toilets', 'bathroom']);
  const CLEAN = new Set<RoomKind>(['kitchen', 'dining', 'living-kitchen', 'restaurant']);
  const beside = d.rooms.filter((r) => DIRTY.has(r.kind)).flatMap((r) => d.rooms.filter((c) => CLEAN.has(c.kind) && c.storey === r.storey && shared(r, c)).map((c) => `${r.name} beside ${c.name}`));
  push('hygiene', 'Toilets away from cooking and eating', beside.length ? 'warn' : 'pass', beside.length
    ? `Move these apart (a toilet should open off a hall or lobby, not share a wall with food): ${beside.slice(0, 4).join('; ')}.`
    : 'No toilet or bathroom shares a wall with the kitchen or dining room.');
  if (house) {
    // The rooms the person asked for are all there: a home is never short of its living room, kitchen or a bedroom.
    const has = (...k: RoomKind[]) => d.rooms.some((r) => k.includes(r.kind) && d.blocks.find((b) => b.id === r.block)?.kind !== 'outbuilding');
    const beds = d.rooms.filter((r) => (r.kind === 'bedroom' || r.kind === 'master') && d.blocks.find((b) => b.id === r.block)?.kind !== 'outbuilding').length;
    // The extra rooms, by how they are planned; one the person took out themselves in the editor is theirs to take out.
    const extra = askedRooms(d.brief); const kinds = [...new Set(extra.map((x) => HOME_ROOMS[x.key].kind))];
    const short = kinds.flatMap((k) => { const want = extra.filter((x) => HOME_ROOMS[x.key].kind === k); const got = d.rooms.filter((r) => r.kind === k && r.block !== 'bq').length; return got < want.length ? [want.length - got === 1 && want.length === 1 ? want[0]!.name.toLowerCase() : `${want.length - got} of ${want.map((x) => x.name.toLowerCase()).join(', ')}`] : []; });
    const missing = [...(has('living', 'living-kitchen') ? [] : ['a living room']), ...(has('kitchen', 'living-kitchen') ? [] : ['a kitchen']), ...(beds >= d.brief.bedrooms ? [] : [`${d.brief.bedrooms - beds} bedroom(s)`])];
    push('programme', 'Every room asked for', missing.length ? false : short.length ? (d.edits ? 'warn' : false) : true, missing.length || short.length ? `Missing ${[...missing, ...short].join(', ')}.` : `A living room, a kitchen and all ${d.brief.bedrooms} bedrooms${extra.length ? `, and ${extra.map((x) => x.name.toLowerCase()).join(', ')}` : ''}.`);
  }
  if (house) {
    // Toilets and showers: every bedroom has its own bathroom or a shared one on its floor, at most three to a shared
    // bathroom, and never a floor of bedrooms with none.
    const home = d.rooms.filter((r) => d.blocks.find((b) => b.id === r.block)?.kind !== 'outbuilding');
    const bedsOn = (s: number) => home.filter((r) => r.storey === s && (r.kind === 'bedroom' || r.kind === 'master')).length;
    const on = (s: number, k: RoomKind) => home.filter((r) => r.storey === s && r.kind === k).length;
    const bare: string[] = []; const crowded: string[] = [];
    for (let s = 0; s < d.storeys; s++) {
      const beds = bedsOn(s); const sharing = beds - Math.min(beds, on(s, 'ensuite')); const label = s === 0 ? 'the ground floor' : s === 1 ? 'upstairs' : `floor ${s}`;
      if (sharing > 0 && on(s, 'bathroom') === 0) bare.push(label);
      else if (sharing > 3 * on(s, 'bathroom')) crowded.push(label);
    }
    const showers = home.filter((r) => r.kind === 'bathroom' || r.kind === 'ensuite').length; const toilets = showers + home.filter((r) => r.kind === 'wc').length;
    push('wet-rooms', 'Enough toilets and bathrooms', bare.length || !showers ? 'fail' : crowded.length ? 'warn' : 'pass',
      bare.length || !showers ? `Bedrooms with no bathroom to use: ${bare.join(', ') || 'the whole house'}.`
        : crowded.length ? `More than three bedrooms share a bathroom on ${crowded.join(', ')}.` : `${toilets} toilets, ${showers} of them with a bath or shower, for ${home.filter((r) => r.kind === 'bedroom' || r.kind === 'master').length} bedrooms.`);
  }
  if (house) push('ground-wc', 'Toilet on the entrance floor', groundWc ? 'pass' : 'warn', groundWc ? 'There is a toilet on the ground floor.' : 'No toilet on the ground floor; consider a guest WC.');
  if (d.storeys > 1) {
    // Every stair (and lift) must sit in the same place on every floor it serves.
    const spots = (kind: RoomKind) => {
      const m = new Map<string, number>();
      for (const r of d.rooms.filter((x) => x.kind === kind)) { const k = `${round(r.x, 2)},${round(r.y, 2)},${round(r.w, 2)},${round(r.d, 2)}`; m.set(k, (m.get(k) ?? 0) + 1); }
      return m;
    };
    const stairs = d.rooms.filter((r) => r.kind === 'stair');
    const stairSpots = spots('stair');
    const okStair = stairs.length > 0 && stairs.every((s) => Math.min(s.w, s.d) >= cfg.stair.minWidthM - 0.02 && Math.max(s.w, s.d) >= cfg.stair.minRunM - 0.02)
      && [...stairSpots.values()].every((n) => n === d.storeys);
    // A person can get on at the bottom and off at the top: a hall meets the stair's foot and its head.
    const reached = d.brief.type === 'terrace' || stairs.every((s) => { const o = stairOpenings(d.rooms, s, cfg.storeyHeightM); return o.length > 0 && (s.storey > 0 || d.storeys < 2 || hallEdges(d.rooms, s, 0).some((e) => !!edgeOnStrip(e, stairRun(d.rooms, s, cfg.storeyHeightM).foot))) && (s.storey === 0 || (() => { const b = stairs.find((x) => x.storey === s.storey - 1 && Math.abs(x.x - s.x) < 0.3 && Math.abs(x.y - s.y) < 0.3); return !b || hallEdges(d.rooms, s, s.storey).some((e) => !!edgeOnStrip(e, stairRun(d.rooms, b, cfg.storeyHeightM).head)); })()); });
    const many = stairSpots.size > 1;
    push('stair', 'Stair width and run', okStair && reached, !reached ? 'A stair cannot be stepped onto at its foot or off at its head: no hall meets it there.' : `${many ? `${stairSpots.size} stairs, each at least` : ''} ${Math.min(...stairs.map((s) => Math.min(s.w, s.d))).toFixed(1)} m wide with a ${cfg.stair.minRunM} m run, aligned on ${d.storeys === 2 ? 'both floors' : 'every floor'}.`.trim());
    if (!house && d.brief.type !== 'terrace') {
      const liftSpots = spots('lift');
      if (needsLift(d.brief.type, d.storeys, d.brief.features)) {
        push('lift', 'Lift', liftSpots.size > 0 && [...liftSpots.values()].every((n) => n === d.storeys), `A passenger lift serves all ${d.storeys} floors.`);
      }
      if (needsTwoStairs(d.brief.type, d.storeys)) {
        push('escape-stairs', 'Two ways out of every floor', stairSpots.size >= 2 ? 'pass' : 'warn', stairSpots.size >= 2 ? 'Two separate stairs, one at each end, so a fire never blocks the only way down.' : 'Only one stair: a building this tall needs a second protected stair.');
      }
    }
  }
  if (!house && !['terrace', 'apartments'].includes(d.brief.type)) {
    // Flats and hotel rooms have their own bathrooms.
    const dry = Array.from({ length: d.storeys }, (_, s) => s).filter((s) => !d.rooms.some((r) => r.storey === s && (WET.has(r.kind) || r.kind === 'flat' || r.kind === 'guest-room')));
    push('toilets', 'Toilets on every floor', dry.length ? 'warn' : 'pass', dry.length ? `No toilets on floor ${dry.join(', ')}.` : 'Every floor has toilets.');
  }
  if (d.brief.parking) {
    push('parking', 'Off-street parking', d.parking.length === d.brief.parking ? 'pass' : 'warn', d.parking.length === d.brief.parking
      ? `${d.parking.length} parking space(s) in front of the ${house ? 'house' : 'building'}.`
      : `${d.parking.length} of ${d.brief.parking} parking space(s) fit in front of the ${house ? 'house' : 'building'}${house ? '' : '; the rest need a car park nearby or a basement'}.`);
  }
  if (d.brief.bq) {
    const bq = d.blocks.find((b) => b.id === 'bq') ?? d.blocks.find((b) => b.kind === 'outbuilding' && b.id !== 'garden');
    const gap = bq ? Math.min(...d.blocks.filter((b) => b.kind === 'house').map((b) => clearance(b, bq))) : 0;
    push('outbuilding', "Boys' quarters", bq ? (gap >= cfg.outbuilding.gapM - 1e-6) : 'warn',
      bq ? `Detached at the back, ${round(gap, 1)} m clear of the house (minimum ${cfg.outbuilding.gapM} m), with its own entrance and shower.` : 'Does not fit behind this layout within the setbacks, separation and coverage limit.');
  }
  // Buildability (brief 5.6): spans, support, roof spans, stacked wet rooms, no bedroom through the kitchen.
  out.push(...buildabilityChecks(d));
  return out;
}

// ---------------------------------------------------------------- the architect's review (built-in defaults)

/**
 * How an architect would read the design: zoning, air and light, circulation, cost of the outline, open ground.
 * These are the engine's own notes (no AI needed); the score ranks the options. An AI architect, when connected,
 * can replace the notes and the order, but never the geometry or the checks.
 */
export function reviewDesign(d: Design, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): ArchitectReview {
  if (!isHouse(d.brief.type)) return reviewBuilding(d, cfg);
  const hi: string[] = []; const co: string[] = [];
  let score = 70;
  const warns = d.checks.filter((c) => c.status === 'warn');
  score -= warns.length * 8;
  for (const c of courtsOfDesign(d).filter((x) => x.enclosed).slice(0, 1)) {
    hi.push(`A ${round(c.w, 1)} × ${round(c.d, 1)} m courtyard in the middle brings light and a breeze to rooms on every side of it.`);
    co.push('The courtyard needs its own drain and gutters round it: roofs on every side shed rain into it.');
  }
  if (d.shape) co.push({ round: 'Curved walls, windows and roof edges cost more and need skilled setting out; the estimate does not add for that yet.', triangle: 'Slanting walls waste some block and tile, and the tip needs furniture made to fit; the estimate does not add for that yet.', split: `The raised wing stands on a ${round(d.shape.kind === 'split' ? d.shape.lift : 0, 2)} m base with steps inside and out; the estimate does not add for that yet.` }[d.shape.kind]);
  co.push(...warns.map((c) => c.detail));
  const houseIds = new Set(d.blocks.filter((b) => b.kind === 'house').map((b) => b.id));
  const house = d.rooms.filter((r) => houseIds.has(r.block));

  // Zoning: public rooms to the street, private rooms away from it.
  const living = house.find((r) => r.storey === 0 && (r.kind === 'living' || r.kind === 'living-kitchen'));
  const master = house.find((r) => r.kind === 'master');
  planningNotes(d, hi, co, (n) => { score += n; });
  if (d.typology === 'l-plan') { hi.push('Bedrooms sit in their own wing off the living room, so sleeping rooms stay quiet and away from visitors.'); score += 6; }
  else if (d.typology === 'hub') { hi.push(d.storeys > 1 ? 'No corridors: you arrive in an entrance hall that opens to the living and dining rooms, and upstairs the bedrooms gather round the family lounge and a short lobby.' : 'No corridors: every room opens off the entrance hall, the living spaces or a short bedroom lobby, so nothing is spent on passages and visitors never pass the bedrooms.'); score += 6; }
  else if (d.storeys > 1 && master && master.storey > 0) { hi.push('Living spaces are downstairs and the master suite upstairs, keeping visitors and family rooms apart.'); score += 4; }
  else if (living && master && master.y > living.y + 0.5) { hi.push('Living rooms face the street and the bedrooms the quieter back of the plot.'); score += 3; }

  // Air movement: windows on two walls let breezes through (the single most useful thing in a hot climate).
  const hab = house.filter((r) => HABITABLE.has(r.kind));
  const walls = (r: Room) => new Set(d.openings.filter((o) => o.roomId === r.id && o.kind === 'window').map((o) => `${o.dir}:${key(o.at)}`)).size;
  const cross = hab.filter((r) => walls(r) >= 2).length;
  const share = hab.length ? cross / hab.length : 0;
  score += round(share * 12, 1);
  if (share >= 0.5) hi.push(`${cross} of ${hab.length} living rooms and bedrooms have windows on two walls, so air can flow straight through.`);
  else co.push(`Only ${cross} of ${hab.length} living rooms and bedrooms have windows on two walls; ceiling fans or high louvres will help air move.`);

  // Circulation: hallways are floor you pay for but cannot use.
  const gross = house.reduce((s, r) => s + r.w * r.d, 0);
  const circ = house.filter((r) => r.kind === 'corridor').reduce((s, r) => s + r.w * r.d, 0);
  const circPct = gross ? round((circ / gross) * 100, 0) : 0;
  if (circPct <= 12) { hi.push(`Hallways take only ${circPct}% of the floor area, so nearly everything you build is usable room.`); score += 4; }
  else if (circPct > 18) { co.push(`Hallways take ${circPct}% of the floor area: easy to move around, but that floor costs as much as a room.`); score -= 4; }

  // Outline: the longer the outside walls for the area, the more foundations, walling and roof edge.
  const extLen = d.walls.filter((w) => w.storey === 0 && w.external && d.rooms.some((r) => houseIds.has(r.block) && r.storey === 0 && touches(r, w))).reduce((s, w) => s + (w.to - w.from), 0);
  const ratio = d.metrics.footprintM2 ? extLen / (4 * Math.sqrt(d.metrics.footprintM2)) : 1;
  if (ratio <= 1.12) { hi.push('A compact outline keeps outside walls, foundations and roof edge short, which keeps the cost down.'); score += 4; }
  else if (ratio > 1.3) { co.push('The longer outline costs more in outside walls, foundations and roofing than a squarer plan; that buys light, air and privacy.'); score -= 3; }

  // Proportion: a bedroom much wider than it is deep reads as a strip and is hard to furnish (the bed blocks the way).
  const strips = house.filter((r) => (r.kind === 'bedroom' || r.kind === 'master') && Math.max(r.w, r.d) / Math.min(r.w, r.d) > 1.75);
  if (strips.length) {
    co.push(`${strips.map((r) => r.name).join(' and ')} ${strips.length > 1 ? 'are' : 'is'} long and shallow (${strips.map((r) => `${round(Math.max(r.w, r.d), 1)} × ${round(Math.min(r.w, r.d), 1)} m`).join(', ')}); a squarer room furnishes better.`);
    score -= Math.min(4, 2 * strips.length);
  }

  // Open ground for a garden, drainage and the soakaway.
  const open = round(d.metrics.plotM2 * (1 - d.metrics.coveragePct / 100) - d.parking.reduce((s, p) => s + p.w * p.d, 0), 0);
  if (open > 0) hi.push(`Leaves about ${open} m² of open ground for a garden, rainwater soakage and the septic tank.`);
  if (d.metrics.coveragePct > cfg.maxCoveragePct - 5) { co.push(`Covers ${d.metrics.coveragePct}% of the plot, close to the ${cfg.maxCoveragePct}% limit; check the local planning office's figure early.`); score -= 3; }

  // Plumbing: wet rooms above wet rooms share stacks and drains.
  if (d.storeys > 1) {
    const wetAt = (s: number) => house.filter((r) => r.storey === s && (WET.has(r.kind) || r.kind === 'kitchen'));
    const stacked = wetAt(1).filter((u) => wetAt(0).some((g) => Math.min(u.x + u.w, g.x + g.w) - Math.max(u.x, g.x) > 0.3 && Math.min(u.y + u.d, g.y + g.d) - Math.max(u.y, g.y) > 0.3));
    if (stacked.length) { hi.push(`${stacked.length} upstairs bathroom(s) sit over wet rooms below, sharing pipes and drains.`); score += 2; }
  }
  if (d.openings.some((o) => o.label === 'Kitchen door')) hi.push('The kitchen has its own outside door for deliveries, gas cylinders and refuse.');
  const bq = d.blocks.find((b) => b.kind === 'outbuilding');
  if (bq) hi.push("The boys' quarters is detached at the back with its own entrance and shower, private for both household and staff.");

  co.push('Confirm north on site: keep the largest windows off the west, where the afternoon sun is hottest, or shade them with deep eaves.');
  if (d.roof.kind === 'flat') co.push('Flat roofs need falls to the outlets and a good waterproofing membrane; allow for upkeep.');
  return { score: Math.max(0, Math.min(100, round(score, 0))), highlights: hi.slice(0, 5), considerations: co.slice(0, 4), source: 'engine' };
}

/** How the rooms relate (from the affinity logic): the best relationship as a note, every conflict as a concern. */
function planningNotes(d: Design, hi: string[], co: string[], add: (n: number) => void) {
  const a = planningAnalysis(d.rooms);
  add(Math.max(-16, Math.min(12, a.score)));
  const best = a.good[0];
  if (best) hi.unshift(`${best.a} sits beside ${best.b}: ${best.why}.`);
  for (const r of a.bad.slice(0, 2)) co.unshift(`${r.a} is beside ${r.b}, but ${r.why}.`);
}

/** The architect's read of a larger building: core and escape, repeatable floors, light and air, cost of the outline. */
function reviewBuilding(d: Design, cfg: DesignConfig): ArchitectReview {
  const hi: string[] = []; const co: string[] = [];
  let score = 70;
  const warns = d.checks.filter((c) => c.status === 'warn');
  score -= warns.length * 6;
  co.push(...warns.map((c) => c.detail));
  const t = d.brief.type;
  const count = (k: RoomKind) => d.rooms.filter((r) => r.kind === k).length;
  const stairs = new Set(d.rooms.filter((r) => r.kind === 'stair').map((r) => `${round(r.x, 1)},${round(r.y, 1)}`)).size;
  const lifts = count('lift') > 0;

  planningNotes(d, hi, co, (n) => { score += n; });
  if (t === 'terrace') { hi.push('Each house has its own front door, stair and garden; pairs share a party wall, which saves walling and keeps neighbours quiet.'); score += 4; }
  else if (d.storeys > 1) {
    hi.push(`${stairs > 1 ? `Two stairs${lifts ? ' and a lift' : ''}` : `A stair${lifts ? ' and lift' : ''}`} serve every floor from the same spot, so structure, lift shaft and services stack straight up.`);
    score += 4;
    hi.push('Upper floors repeat one plan: one structural grid, the same formwork floor after floor, and pipes and cables that run straight down. That is the cheapest way to build tall.');
    score += 3;
  }
  const longest = Math.max(...d.blocks.filter((b) => b.kind === 'house').map((b) => Math.max(b.w, b.d)));
  if (d.typology === 'wings') { hi.unshift('Short wings round a garden court instead of one long block: no hall runs the length of the building, and the garden lights the halls.'); score += 10; }
  else if (t !== 'terrace' && t !== 'shops' && t !== 'warehouse' && longest > 30) { co.unshift(`One block ${round(longest, 0)} m long; where the plot allows it, wings round a court make a livelier building.`); score -= 6; }
  if (t === 'shops' || t === 'mixed-use') { const front = d.openings.filter((o) => o.label.endsWith(' front')).length; if (front) { hi.push(`${front} shop${front > 1 ? 's' : ''} open straight onto the street, where passing trade sees them.`); score += 4; } }
  if (t === 'hotel') hi.push(`${count('guest-room')} guest rooms, and every one gets an outside window.`);
  if (t === 'school') hi.push('Classrooms open off wide corridors with windows on the outside wall, for daylight and air without glare on the boards.');
  if (t === 'clinic') hi.push('Outpatients stay on the ground floor near the entrance; wards are upstairs, away from the waiting crowd.');
  if (t === 'apartments') hi.push(`Every flat has its own outside wall for windows; ${count('flat')} flats share one entrance and ${stairs > 1 ? 'two stairs' : 'a stair'}.`);
  if (t === 'event-hall' || t === 'worship') hi.push('The hall is a clear span behind a foyer band of toilets, offices and stores, so crowds gather inside before an event, not on the road.');
  if (t === 'warehouse') hi.push('A clear-span floor behind the office band, with the loading bay on the street side for trucks.');

  // Air and light: rooms with windows on two walls.
  const occ = d.rooms.filter((r) => HABITABLE.has(r.kind));
  const walls = (r: Room) => new Set(d.openings.filter((o) => o.roomId === r.id && o.kind === 'window').map((o) => `${o.dir}:${key(o.at)}`)).size;
  const lit = occ.filter((r) => walls(r) >= 1).length;
  const share = occ.length ? lit / occ.length : 1;
  score += round(share * 10, 1);
  if (share < 0.9 && occ.length) co.push(`${occ.length - lit} room(s) have no outside window; plan for mechanical ventilation and good lighting there.`);

  // Circulation share.
  const gross = d.rooms.reduce((s, r) => s + r.w * r.d, 0);
  const circ = d.rooms.filter((r) => r.kind === 'corridor' || r.kind === 'stair' || r.kind === 'lift').reduce((s, r) => s + r.w * r.d, 0);
  const circPct = gross ? round((circ / gross) * 100, 0) : 0;
  if (circPct <= 20) { hi.push(`Corridors, stairs and lifts take ${circPct}% of the floor area: efficient for this kind of building.`); score += 3; }
  else if (circPct > 28) { co.push(`Corridors, stairs and lifts take ${circPct}% of the floor area; a deeper plan would let more of it earn rent.`); score -= 3; }

  const open = round(d.metrics.plotM2 * (1 - d.metrics.coveragePct / 100) - d.parking.reduce((s, p) => s + p.w * p.d, 0), 0);
  if (open > 0) hi.push(`Leaves about ${open} m² of open ground for parking overflow, drainage, the septic tank and landscaping.`);
  if (d.metrics.coveragePct > cfg.maxCoveragePct - 5) { co.push(`Covers ${d.metrics.coveragePct}% of the plot, close to the ${cfg.maxCoveragePct}% limit; check the local planning office's figure early.`); score -= 3; }
  if (d.storeys >= 4) co.push(`At ${d.storeys} storeys, a structural engineer sizes the frame and foundations early (after a soil test), and a fire engineer confirms escape routes and fire-fighting access.`);
  co.push('Confirm north on site and keep the largest glazing off the west, or shade it with fins and deep overhangs.');
  return { score: Math.max(0, Math.min(100, round(score, 0))), highlights: hi.slice(0, 5), considerations: co.slice(0, 4), source: 'engine' };
}

// ---------------------------------------------------------------- the AI architect (optional)

export function underlitRooms(d: Pick<Design, 'rooms' | 'openings'>, cfg: DesignConfig): Room[] {
  return d.rooms.filter((r) => HABITABLE.has(r.kind)).filter((r) => {
    const glass = d.openings.filter((o) => o.roomId === r.id && o.kind === 'window').reduce((s, o) => s + (o.to - o.from) * (o.headM - o.sillM), 0);
    return glass < (r.w * r.d * cfg.minWindowPctOfFloor) / 100 - 0.05;
  });
}

export function hasMasterEnsuite(d: Pick<Design, 'rooms' | 'openings'>): boolean {
  return d.rooms.filter((room) => room.kind === 'master').some((master) => d.rooms.some((room) => {
    if (room.kind !== 'ensuite' || room.storey !== master.storey) return false;
    const edge = shared(master, room);
    return edge && d.openings.some((opening) => opening.roomId === room.id && opening.kind === 'door' && !opening.external
      && opening.dir === edge.dir && Math.abs(opening.at - edge.at) < 0.001
      && opening.from >= edge.from - 0.001 && opening.to <= edge.to + 0.001);
  }));
}

/** Bumped whenever the generator changes what it produces, so cached AI reviews of old designs are not reused. */
export const DESIGN_ENGINE_VERSION = 'design-2026.12zd';

/** What an AI architect returns: an order (best first) and its notes per design. Geometry is never its to change. */
export interface AiArchitectReview {
  overview: string;
  order: string[];
  reviews: Record<string, { score: number; highlights: string[]; considerations: string[] }>;
  /** The architect's concept for the design it recommends: a name, the idea, the moves and a material palette. */
  concept?: Omit<DesignConcept, 'source'>;
}

/** The idea behind a design, told the way an architect presents it to a client. */
export interface DesignConcept {
  designId: string;
  title: string;
  story: string;
  moves: string[];
  palette: { walls: string; accents: string; roof: string };
  source: 'engine' | 'ai';
}

const CONCEPT_NOUN: Record<BuildingType, string> = {
  bungalow: 'Bungalow', duplex: 'Residence', terrace: 'Terraces', apartments: 'Residences', shops: 'Plaza', office: 'Offices',
  'mixed-use': 'Court', warehouse: 'Logistics Hub', hotel: 'Hotel', 'event-hall': 'Event Centre', school: 'Academy', clinic: 'Medical Centre', worship: 'Sanctuary',
};
const STYLE_WORD: Record<DesignBrief['style'], string> = { modern: 'Modern', classic: 'Classic', tropical: 'Tropical' };
const PALETTES: Record<DesignBrief['style'], { walls: string; accents: string }> = {
  modern: { walls: 'Off-white render with charcoal bands at each floor', accents: 'Dark aluminium window frames, timber-look cladding by the entrance' },
  classic: { walls: 'Warm cream render on a stone-clad plinth', accents: 'White window surrounds and cornices, dark hardwood doors' },
  tropical: { walls: 'White render under deep, shading eaves', accents: 'Hardwood louvres, terracotta tiles and planted verandas' },
};

/** The engine's own concept for a design (the AI architect's, when connected, replaces it). */
export function conceptFor(d: Design): DesignConcept {
  const b = d.brief;
  const colour = b.roofColour === 'auto' ? STYLE_COLOUR[b.style] : b.roofColour;
  const roof = d.roof.kind === 'flat' || d.roof.kind === 'hidden'
    ? `${d.roof.kind === 'flat' ? 'Flat roof' : 'Roof hidden behind a parapet'}, ${ROOF_FINISHES[b.roofFinish].label.toLowerCase()} in ${ROOF_COLOURS[colour].label.toLowerCase()}`
    : `${ROOF_OPTIONS[d.roof.kind].label} roof in ${ROOF_COLOURS[colour].label.toLowerCase()} ${ROOF_FINISHES[b.roofFinish].label.toLowerCase()}`;
  const tall = d.storeys > 1 ? ` on ${d.storeys} floors` : '';
  const story = `${d.summary.split('. ')[0]}${tall && !d.summary.includes('storey') ? tall : ''}. ${d.blurb} ${d.review.highlights[0] ?? ''}`.trim();
  return {
    designId: d.id,
    title: `The ${STYLE_WORD[b.style]} ${CONCEPT_NOUN[b.type] ?? 'Building'}`,
    story,
    moves: d.review.highlights.slice(1, 4),
    palette: { ...PALETTES[b.style], roof },
    source: 'engine',
  };
}

/** A compact, numbers-only description of a design for an AI architect to read (no personal data). */
export function designDigest(d: Design) {
  // Tall buildings repeat their upper floors: the ground and first floor are enough to judge, with a count per floor.
  const shown = d.storeys > 2 ? d.rooms.filter((r) => r.storey <= 1) : d.rooms;
  const house = shown.filter((r) => r.kind !== 'corridor');
  const gross = d.rooms.reduce((s, r) => s + r.w * r.d, 0);
  const floorName = (s: number) => (s === 0 ? 'ground' : s === 1 ? 'first' : `floor ${s}`);
  return {
    id: d.id,
    name: d.name,
    buildingType: typeOf(d.brief).label,
    summary: d.summary,
    layout: d.typology,
    ...(d.storeys > 2 ? { upperFloorsRepeatFirstFloor: d.storeys - 2, roomsPerFloor: Array.from({ length: d.storeys }, (_, s) => d.rooms.filter((r) => r.storey === s && r.kind !== 'corridor').length) } : {}),
    storeys: d.storeys,
    grossFloorM2: d.metrics.grossFloorM2,
    coveragePct: d.metrics.coveragePct,
    roof: d.roof.kind,
    blocks: d.blocks.map((b) => ({ name: b.name, w: r1(b.w), d: r1(b.d), storeys: b.storeys })),
    circulationPct: gross ? round((d.rooms.filter((r) => r.kind === 'corridor').reduce((s, r) => s + r.w * r.d, 0) / gross) * 100, 0) : 0,
    rooms: house.map((r) => ({
      name: r.name,
      floor: d.blocks.find((b) => b.id === r.block)?.kind === 'outbuilding' ? 'outbuilding' : floorName(r.storey),
      size: `${r1(r.w)} x ${r1(r.d)} m`,
      areaM2: r1(r.w * r.d),
      windowWalls: new Set(d.openings.filter((o) => o.roomId === r.id && o.kind === 'window').map((o) => `${o.dir}:${key(o.at)}`)).size,
      outsideDoor: d.openings.some((o) => o.roomId === r.id && o.kind === 'door' && o.external),
      metresFromStreet: r1(r.y), // the front boundary is y = 0
    })),
    checksToNote: d.checks.filter((c) => c.status !== 'pass').map((c) => `${c.label}: ${c.detail}`),
    engineNotes: { score: d.review.score, highlights: d.review.highlights, considerations: d.review.considerations },
  };
}

/**
 * Applies an AI architect's review: its notes replace the engine's for the designs it reviewed, and its order
 * ranks them. Unknown ids are ignored and any design it left out keeps the engine's notes, after the ranked ones.
 */
export function applyAiReview(designs: Design[], ai: AiArchitectReview): Design[] {
  const byId = new Map(designs.map((d) => [d.id, d]));
  const clean = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean).slice(0, 5);
  const reviewed = designs.map((d) => {
    const r = ai.reviews[d.id];
    if (!r || !r.highlights.length) return d;
    return { ...d, review: { score: Math.max(0, Math.min(100, Math.round(r.score))), highlights: clean(r.highlights), considerations: clean(r.considerations), source: 'ai' as const } };
  });
  const rank = new Map(ai.order.filter((id) => byId.has(id)).map((id, i) => [id, i]));
  const c = ai.concept;
  const withConcept = c && byId.has(c.designId)
    ? reviewed.map((d) => (d.id === c.designId ? { ...d, concept: { ...c, moves: clean(c.moves).slice(0, 4), source: 'ai' as const } } : d))
    : reviewed;
  return [...withConcept].sort((p, q) => (rank.get(p.id) ?? 1e9) - (rank.get(q.id) ?? 1e9));
}

/** True when a wall lies along one of the room's edges. */
function touches(r: Rect, w: Wall): boolean {
  return w.dir === 'h'
    ? (Math.abs(w.at - r.y) < 1e-6 || Math.abs(w.at - (r.y + r.d)) < 1e-6) && Math.min(w.to, r.x + r.w) - Math.max(w.from, r.x) > 0.05
    : (Math.abs(w.at - r.x) < 1e-6 || Math.abs(w.at - (r.x + r.w)) < 1e-6) && Math.min(w.to, r.y + r.d) - Math.max(w.from, r.y) > 0.05;
}

// ---------------------------------------------------------------- 3D solids

/** A box in plan coordinates: x along the frontage, y into the plot, z up. Centre plus size, in metres. */
export interface Solid { kind: 'wall' | 'lintel' | 'sill' | 'slab' | 'parapet'; storey: number; external: boolean; cx: number; cy: number; cz: number; sx: number; sy: number; sz: number }

/** Walls cut around their doors and windows, plus floor slabs: what the 3D view draws and the quantities count. */
/** Each loggia with its open edges (those no room's wall runs along). */
function loggiaEdges(d: Pick<Design, 'blocks' | 'rooms'>): (ReturnType<typeof loggias>[number] & { open: Edge[] })[] {
  return loggias(d.blocks, d.rooms).map((l) => {
    const here = d.rooms.filter((r) => r.storey === l.storey);
    const closed = (e: Edge) => here.some((r) => { const s = shared(r, l); return !!s && s.dir === e.dir && Math.abs(s.at - e.at) < 1e-3 && s.to - s.from > 0.3; });
    return { ...l, open: edges(l).filter((e) => !closed(e)) };
  });
}

/** The columns that carry the roof over each loggia: one at every corner where two open edges meet (plan centres). */
export function loggiaColumns(d: Pick<Design, 'blocks' | 'rooms'>): { storey: number; x: number; y: number; size: number }[] {
  const size = 0.25;
  return loggiaEdges(d).flatMap((l) => {
    const open = new Set(l.open.map((e) => e.side));
    const corners: [Side, Side, number, number][] = [['front', 'left', l.x, l.y], ['front', 'right', l.x + l.w, l.y], ['rear', 'left', l.x, l.y + l.d], ['rear', 'right', l.x + l.w, l.y + l.d]];
    return corners.filter(([a, b]) => open.has(a) && open.has(b))
      .map(([a, b, x, y]) => ({ storey: l.storey, x: round(x + (b === 'left' ? size / 2 : -size / 2), 3), y: round(y + (a === 'front' ? size / 2 : -size / 2), 3), size }));
  });
}

/** Sample the curved head of an arch for both the solids and the area deducted from wall quantities. */
function openingHeadBands(o: Opening): { from: number; to: number; head: number }[] {
  const rise = o.archRiseM ?? 0;
  if (o.passage !== 'arch' || rise <= 0) return [{ from: o.from, to: o.to, head: o.headM }];
  const count = 32;
  const span = (o.to - o.from) / count;
  return Array.from({ length: count }, (_, i) => {
    const x = (i + 0.5) * 2 / count - 1;
    return { from: o.from + i * span, to: o.from + (i + 1) * span, head: o.headM - rise + rise * Math.sqrt(1 - x * x) };
  });
}

/** A porch or veranda roof sits this far below the storey height, so it tucks under the eaves and the floor band. */
export const PORCH_DROP_M = 0.2;

export function solidsFor(d: Design): Solid[] {
  const out: Solid[] = [];
  const H = d.storeyHeightM;
  for (const w of d.walls) {
    const z0 = w.storey * H;
    const ops = d.openings.filter((o) => o.storey === w.storey && o.dir === w.dir && Math.abs(o.at - w.at) < 1e-6 && o.from >= w.from - 1e-6 && o.to <= w.to + 1e-6).sort((a, b) => a.from - b.from);
    const box = (kind: Solid['kind'], a: number, b: number, zA: number, zB: number) => {
      if (b - a < 1e-3 || zB - zA < 1e-3) return;
      const len = b - a; const mid = (a + b) / 2;
      out.push(w.dir === 'h'
        ? { kind, storey: w.storey, external: w.external, cx: mid, cy: w.at, cz: (zA + zB) / 2, sx: len, sy: w.thickness, sz: zB - zA }
        : { kind, storey: w.storey, external: w.external, cx: w.at, cy: mid, cz: (zA + zB) / 2, sx: w.thickness, sy: len, sz: zB - zA });
    };
    let cur = w.from;
    for (const o of ops) {
      box('wall', cur, o.from, z0, z0 + H);
      box('sill', o.from, o.to, z0, z0 + o.sillM);
      for (const band of openingHeadBands(o)) box('lintel', band.from, band.to, z0 + band.head, z0 + H);
      cur = o.to;
    }
    box('wall', cur, w.to, z0, z0 + H);
  }
  for (const b of d.blocks) {
    for (let s = 0; s < b.storeys; s++) {
      out.push({ kind: 'slab', storey: s, external: false, cx: b.x + b.w / 2, cy: b.y + b.d / 2, cz: s * H - d.slabM / 2 + (s === 0 ? d.slabM : 0), sx: b.w + 0.2, sy: b.d + 0.2, sz: d.slabM });
    }
    if (d.roof.kind === 'flat') {
      const z = b.storeys * H;
      out.push({ kind: 'slab', storey: b.storeys, external: true, cx: b.x + b.w / 2, cy: b.y + b.d / 2, cz: z + d.slabM / 2, sx: b.w + 0.2, sy: b.d + 0.2, sz: d.slabM });
    }
  }
  // Loggias: a column at each corner where two open edges meet (the roof over a loggia stands on them), and on a
  // flat or hidden roof a parapet along the open edges that run on the block's outline.
  const flatTop = d.roof.kind === 'flat' || d.roof.kind === 'hidden';
  for (const c of loggiaColumns(d)) out.push({ kind: 'wall', storey: c.storey, external: true, cx: c.x, cy: c.y, cz: c.storey * H + H / 2, sx: c.size, sy: c.size, sz: H });
  for (const l of flatTop ? loggiaEdges(d) : []) {
    const b = d.blocks.find((k) => k.id === l.block);
    if (!b || l.storey !== b.storeys - 1) continue;
    const t = 0.225; const ph = d.roof.parapetM; const zc = b.storeys * H + (d.roof.kind === 'flat' ? d.slabM : 0) + ph / 2;
    for (const e of l.open) {
      const onOutline = e.dir === 'h' ? Math.abs(e.at - b.y) < 1e-3 || Math.abs(e.at - (b.y + b.d)) < 1e-3 : Math.abs(e.at - b.x) < 1e-3 || Math.abs(e.at - (b.x + b.w)) < 1e-3;
      if (!onOutline) continue;
      const len = e.to - e.from + t; const mid = (e.from + e.to) / 2;
      out.push(e.dir === 'h'
        ? { kind: 'parapet', storey: b.storeys, external: true, cx: mid, cy: e.at, cz: zc, sx: len, sy: t, sz: ph }
        : { kind: 'parapet', storey: b.storeys, external: true, cx: e.at, cy: mid, cz: zc, sx: t, sy: len, sz: ph });
    }
  }
  if (flatTop) {
    // Parapets stand on the outside walls of each block's top floor (on the roof slab, or hiding a pitched roof).
    const t = 0.225; const ph = d.roof.parapetM;
    for (const w of d.walls.filter((x) => x.external)) {
      // Where a lower wing meets a taller block they share this line: the parapet belongs to the block whose top floor the wall is on.
      const b = d.blocks.find((k) => w.storey === k.storeys - 1 && onRect(k, w));
      if (!b) continue;
      const z = b.storeys * H; const zc = z + (d.roof.kind === 'flat' ? d.slabM : 0) + ph / 2; const len = w.to - w.from + t; const mid = (w.from + w.to) / 2;
      out.push(w.dir === 'h'
        ? { kind: 'parapet', storey: b.storeys, external: true, cx: mid, cy: w.at, cz: zc, sx: len, sy: t, sz: ph }
        : { kind: 'parapet', storey: b.storeys, external: true, cx: w.at, cy: mid, cz: zc, sx: t, sy: len, sz: ph });
    }
  }
  return out;
}

/** True when a wall lies on the boundary of a block. */
function onRect(b: Rect, w: Wall): boolean {
  const mid = (w.from + w.to) / 2;
  return w.dir === 'h'
    ? (Math.abs(w.at - b.y) < 1e-6 || Math.abs(w.at - (b.y + b.d)) < 1e-6) && mid >= b.x - 1e-6 && mid <= b.x + b.w + 1e-6
    : (Math.abs(w.at - b.x) < 1e-6 || Math.abs(w.at - (b.x + b.w)) < 1e-6) && mid >= b.y - 1e-6 && mid <= b.y + b.d + 1e-6;
}

type Ends = { x0: boolean; x1: boolean; y0: boolean; y1: boolean };
export type RoofPlane = [number, number, number][];

/** True for an upright face (a gable end or an infill wall under a roof), as opposed to a roof slope. */
export function isVerticalPlane(p: RoofPlane): boolean {
  const n = normal(p);
  return Math.abs(n[2]) < 1e-6 * Math.max(1, Math.hypot(n[0], n[1]));
}
function normal(p: RoofPlane): [number, number, number] {
  // Newell's method: robust for any planar polygon.
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1, z1] = p[i]!; const [x2, y2, z2] = p[(i + 1) % p.length]!;
    nx += (y1 - y2) * (z1 + z2); ny += (z1 - z2) * (x1 + x2); nz += (x1 - x2) * (y1 + y2);
  }
  return [nx, ny, nz];
}
/** Area of a planar polygon in 3D. */
export function planeArea(p: RoofPlane): number { const n = normal(p); return Math.hypot(n[0], n[1], n[2]) / 2; }

/** Effective pitch of a roof: shed and butterfly roofs stay shallow. */
export function roofPitchDeg(r: Pick<Roof, 'kind' | 'pitchDeg'>): number {
  return r.kind === 'shed' || r.kind === 'butterfly' ? Math.min(r.pitchDeg, 12) : r.pitchDeg;
}

/**
 * Roof planes per block: each plane a list of 3D points (x, y plan; z up). Every block gets its own roof; where
 * two wings meet, the one whose ridge runs into the join carries on into the other roof as far as its ridge line,
 * which is how an L- or T-shaped roof is framed (the planes meet in a valley). Upright faces (gable ends, the
 * infill walls under shed and butterfly roofs) are included; tell them apart with `isVerticalPlane`.
 */
export function roofParts(d: Design): { blockId: string; planes: RoofPlane[] }[] {
  if (d.roof.kind === 'flat') return [];
  const span = (b: Block) => (b.ridge === 'x' ? b.d : b.w);
  return d.blocks.map((b) => {
    const inner: Ends = { x0: false, x1: false, y0: false, y1: false };
    let r: Rect = { ...b };
    for (const o of d.blocks) {
      if (o === b) continue;
      if (o.storeys > b.storeys) {
        // A lower wing against a taller one: its roof meets that wall, with no eave running into it.
        if (Math.abs(b.x + b.w - o.x) < 1e-6 && overlaps(b.y, b.d, o.y, o.d)) inner.x1 = true;
        if (Math.abs(b.x - (o.x + o.w)) < 1e-6 && overlaps(b.y, b.d, o.y, o.d)) inner.x0 = true;
        if (Math.abs(b.y + b.d - o.y) < 1e-6 && overlaps(b.x, b.w, o.x, o.w)) inner.y1 = true;
        if (Math.abs(b.y - (o.y + o.d)) < 1e-6 && overlaps(b.x, b.w, o.x, o.w)) inner.y0 = true;
        continue;
      }
      if (o.storeys !== b.storeys) continue;
      const yJoin = (Math.abs(b.y - (o.y + o.d)) < 1e-6 || Math.abs(b.y + b.d - o.y) < 1e-6) && overlaps(b.x, b.w, o.x, o.w);
      const xJoin = (Math.abs(b.x - (o.x + o.w)) < 1e-6 || Math.abs(b.x + b.w - o.x) < 1e-6) && overlaps(b.y, b.d, o.y, o.d);
      if (!yJoin && !xJoin) continue;
      // The wing whose ridge runs into the join carries on into the other roof; if both or neither do, the narrower.
      const endOn = (k: Block) => (yJoin ? k.ridge === 'y' : k.ridge === 'x');
      const extends_ = endOn(b) !== endOn(o) ? endOn(b) : span(b) < span(o) - 1e-6 || (Math.abs(span(b) - span(o)) < 1e-6 && b.id > o.id);
      if (!extends_ || d.roof.kind === 'hidden') continue; // a concealed roof stays inside its own parapets
      const ext = span(o) / 2; // as far as the other roof's ridge line
      if (yJoin && Math.abs(b.y - (o.y + o.d)) < 1e-6) { inner.y0 = true; r = { ...r, y: r.y - ext, d: r.d + ext }; }
      if (yJoin && Math.abs(b.y + b.d - o.y) < 1e-6) { inner.y1 = true; r = { ...r, d: r.d + ext }; }
      if (xJoin && Math.abs(b.x - (o.x + o.w)) < 1e-6) { inner.x0 = true; r = { ...r, x: r.x - ext, w: r.w + ext }; }
      if (xJoin && Math.abs(b.x + b.w - o.x) < 1e-6) { inner.x1 = true; r = { ...r, w: r.w + ext }; }
    }
    return { blockId: b.id, planes: blockRoof(r, b, b.ridge, b.storeys * d.storeyHeightM, d.roof, inner) };
  });
}

/** Every roof plane, all blocks together. */
export function roofPlanes(d: Design): RoofPlane[] { return roofParts(d).flatMap((p) => p.planes); }

const overlaps = (a: number, la: number, b: number, lb: number) => Math.min(a + la, b + lb) - Math.max(a, b) > 0.3;

/**
 * One block's roof, built in a local frame (u along the ridge, v across it) and turned into plan coordinates.
 * `fp` is the roofed rectangle (it may run on into a neighbouring wing), `wall` the block's own walls.
 * Ends marked inner sit inside another wing's roof: they get no overhang.
 */
function blockRoof(fp: Rect, wall: Rect, ridge: 'x' | 'y', z: number, roof: Roof, inner: Ends): RoofPlane[] {
  const kind = roof.kind;
  const o = kind === 'hidden' ? 0 : roof.overhangM;
  const X = ridge === 'x';
  // Local frame.
  const iu0 = X ? inner.x0 : inner.y0; const iu1 = X ? inner.x1 : inner.y1;
  const iv0 = X ? inner.y0 : inner.x0; const iv1 = X ? inner.y1 : inner.x1;
  const [fu, fv, fU, fV] = X ? [fp.x, fp.y, fp.w, fp.d] : [fp.y, fp.x, fp.d, fp.w];
  const u0 = fu - (iu0 ? 0 : o), u1 = fu + fU + (iu1 ? 0 : o), v0 = fv - (iv0 ? 0 : o), v1 = fv + fV + (iv1 ? 0 : o);
  const [wu0, wv0, wu1, wv1] = X ? [wall.x, wall.y, wall.x + wall.w, wall.y + wall.d] : [wall.y, wall.x, wall.y + wall.d, wall.x + wall.w];
  const P = (u: number, v: number, h: number): [number, number, number] => (X ? [u, v, h] : [v, u, h]);
  const half = (v1 - v0) / 2; const vm = (v0 + v1) / 2;
  let t = Math.tan((roofPitchDeg(roof) * Math.PI) / 180);
  if (kind === 'hidden') t = Math.min(t, Math.max(0.05, (roof.parapetM - 0.15) / Math.max(half, 0.5)));

  const hip = (a0: number, a1: number, b0: number, b1: number, zz: number, tt: number): RoofPlane[] => {
    const h2 = (b1 - b0) / 2; const bm = (b0 + b1) / 2; const am = (a0 + a1) / 2; const zr = zz + h2 * tt;
    const ra = Math.min(a0 + h2, am); const rb = Math.max(a1 - h2, am);
    return [
      [P(a0, b0, zz), P(a1, b0, zz), P(rb, bm, zr), P(ra, bm, zr)],
      [P(a0, b1, zz), P(a1, b1, zz), P(rb, bm, zr), P(ra, bm, zr)],
      [P(a0, b0, zz), P(a0, b1, zz), P(ra, bm, zr)],
      [P(a1, b0, zz), P(a1, b1, zz), P(rb, bm, zr)],
    ];
  };
  const zr = z + half * t;
  switch (kind) {
    case 'flat': return [];
    case 'gable':
      return [
        [P(u0, v0, z), P(u1, v0, z), P(u1, vm, zr), P(u0, vm, zr)],
        [P(u0, v1, z), P(u1, v1, z), P(u1, vm, zr), P(u0, vm, zr)],
        [P(u0, v0, z), P(u0, v1, z), P(u0, vm, zr)],
        [P(u1, v0, z), P(u1, v1, z), P(u1, vm, zr)],
      ];
    case 'hip': case 'hidden':
      return hip(u0, u1, v0, v1, z, t);
    case 'dutch': {
      // A hip cut halfway up, with a small upright gable (gablet) above the cut at each end.
      const fh = half * 0.5; const zf = z + fh * t;
      if (u1 - u0 < 2 * fh + 0.6) return hip(u0, u1, v0, v1, z, t);
      return [
        [P(u0, v0, z), P(u1, v0, z), P(u1 - fh, v0 + fh, zf), P(u1 - fh, vm, zr), P(u0 + fh, vm, zr), P(u0 + fh, v0 + fh, zf)],
        [P(u0, v1, z), P(u1, v1, z), P(u1 - fh, v1 - fh, zf), P(u1 - fh, vm, zr), P(u0 + fh, vm, zr), P(u0 + fh, v1 - fh, zf)],
        [P(u0, v0, z), P(u0, v1, z), P(u0 + fh, v1 - fh, zf), P(u0 + fh, v0 + fh, zf)],
        [P(u1, v0, z), P(u1, v1, z), P(u1 - fh, v1 - fh, zf), P(u1 - fh, v0 + fh, zf)],
        [P(u0 + fh, v0 + fh, zf), P(u0 + fh, v1 - fh, zf), P(u0 + fh, vm, zr)],
        [P(u1 - fh, v0 + fh, zf), P(u1 - fh, v1 - fh, zf), P(u1 - fh, vm, zr)],
      ];
    }
    case 'mansard': {
      // Steep lower slopes (70°) to a curb, then a gentle hip on top.
      const hm = Math.min(1.3, half * 0.9); const a = hm / Math.tan((70 * Math.PI) / 180); const zc = z + hm;
      if (u1 - u0 < 2 * a + 0.6 || v1 - v0 < 2 * a + 0.6) return hip(u0, u1, v0, v1, z, t);
      return [
        [P(u0, v0, z), P(u1, v0, z), P(u1 - a, v0 + a, zc), P(u0 + a, v0 + a, zc)],
        [P(u0, v1, z), P(u1, v1, z), P(u1 - a, v1 - a, zc), P(u0 + a, v1 - a, zc)],
        [P(u0, v0, z), P(u0, v1, z), P(u0 + a, v1 - a, zc), P(u0 + a, v0 + a, zc)],
        [P(u1, v0, z), P(u1, v1, z), P(u1 - a, v1 - a, zc), P(u1 - a, v0 + a, zc)],
        ...hip(u0 + a, u1 - a, v0 + a, v1 - a, zc, Math.tan((18 * Math.PI) / 180)),
      ];
    }
    case 'shed': {
      // One slope rising across the span; the walls under it are built up to meet it.
      const at = (v: number) => z + (v - v0) * t;
      return [
        [P(u0, v0, z), P(u1, v0, z), P(u1, v1, at(v1)), P(u0, v1, at(v1))],
        [P(wu0, wv0, z), P(wu0, wv1, z), P(wu0, wv1, at(wv1)), P(wu0, wv0, at(wv0))],
        [P(wu1, wv0, z), P(wu1, wv1, z), P(wu1, wv1, at(wv1)), P(wu1, wv0, at(wv0))],
        [P(wu0, wv1, z), P(wu1, wv1, z), P(wu1, wv1, at(wv1)), P(wu0, wv1, at(wv1))],
        [P(wu0, wv0, z), P(wu1, wv0, z), P(wu1, wv0, at(wv0)), P(wu0, wv0, at(wv0))],
      ];
    }
    case 'butterfly': {
      // Two slopes falling to a central valley gutter; the walls rise to meet the high outer edges.
      const at = (v: number) => z + Math.abs(v - vm) * t; const zh = z + half * t;
      return [
        [P(u0, v0, zh), P(u1, v0, zh), P(u1, vm, z), P(u0, vm, z)],
        [P(u0, v1, zh), P(u1, v1, zh), P(u1, vm, z), P(u0, vm, z)],
        ...[wu0, wu1].flatMap((u) => [[P(u, wv0, z), P(u, wv0, at(wv0)), P(u, vm, z)], [P(u, wv1, z), P(u, wv1, at(wv1)), P(u, vm, z)]] as RoofPlane[]),
        [P(wu0, wv0, z), P(wu1, wv0, z), P(wu1, wv0, at(wv0)), P(wu0, wv0, at(wv0))],
        [P(wu0, wv1, z), P(wu1, wv1, z), P(wu1, wv1, at(wv1)), P(wu0, wv1, at(wv1))],
      ];
    }
  }
}

// ---------------------------------------------------------------- bill of materials

export interface MaterialLine {
  key: string;
  section: 'substructure' | 'frame' | 'walls' | 'roof' | 'openings' | 'finishes' | 'services' | 'external';
  name: string;
  unit: string;
  quantity: number;
  basis: string;
  /**
   * How to find it in the marketplace: a category when one exists, search words, the size of one unit when the unit
   * is a package (a 50 kg bag), and category attributes a listing must not contradict (a 6 inch block, sharp sand).
   */
  shop: { category?: string; q: string; pack?: { value: number; unit: string }; attrs?: Record<string, string> };
  provisional?: boolean;
}

export function billOfMaterials(d: Design, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): MaterialLine[] {
  const m = cfg.materials;
  const H = d.storeyHeightM;
  // Every block counts: the house wings and any outbuilding.
  // A round or triangular house is measured as it stands, not as its straight plan.
  const fpArea = d.blocks.reduce((s, b) => s + blockArea(d, b), 0);
  const allFloors = d.blocks.reduce((s, b) => s + blockArea(d, b) * b.storeys, 0);
  const lines: MaterialLine[] = [];
  const add = (l: MaterialLine) => { if (l.quantity > 0) lines.push(l); };

  // Wall lengths and net areas per type (openings deducted).
  const outs = bends(d.shape) ? d.blocks.filter((b) => b.kind === 'outbuilding') : [];
  const wallLen = (w: Wall) => trueLength(outs.some((b) => onRect(b, w)) && !d.blocks.some((b) => b.kind === 'house' && onRect(b, w)) ? undefined : d.shape, w);
  const len = (pred: (w: Wall) => boolean) => d.walls.filter(pred).reduce((s, w) => s + wallLen(w), 0);
  const stretch = new Map(d.openings.map((o) => [o, bends(d.shape) ? trueLength(shapeOf(d, d.rooms.find((r) => r.id === o.roomId)?.block ?? ''), o) / Math.max(1e-6, o.to - o.from) : 1]));
  const openArea = (external: boolean) => d.openings.filter((o) => o.external === external).reduce((s, o) => s + openingHeadBands(o).reduce((area, band) => area + (band.to - band.from) * (band.head - o.sillM), 0) * stretch.get(o)!, 0);
  const extLen = len((w) => w.external); const intLen = len((w) => !w.external);
  const groundLen = len((w) => w.storey === 0);
  const extArea = extLen * H - openArea(true);
  const intArea = intLen * H - openArea(false);
  const topExtLen = len((w) => w.external && d.blocks.some((b) => onRect(b, w) && w.storey === b.storeys - 1));
  const parapetArea = d.roof.kind === 'flat' || d.roof.kind === 'hidden' ? topExtLen * d.roof.parapetM : 0;
  // The roof as built: sloped planes take the covering; upright faces (gable ends, infill under shed and butterfly
  // roofs) are built in blockwork like the walls.
  const roofPlanesAll = roofParts(d).flatMap((q) => q.planes.map((plane) => ({ plane, m2: bends(shapeOf(d, q.blockId)) ? bentArea(d.shape, plane) : planeArea(plane) })));
  const roofArea = roofPlanesAll.filter((p) => !isVerticalPlane(p.plane)).reduce((sum, p) => sum + p.m2, 0);
  const gableArea = roofPlanesAll.filter((p) => isVerticalPlane(p.plane)).reduce((sum, p) => sum + p.m2, 0);
  const perM2 = 1 / (m.block.faceLengthM * m.block.faceHeightM);
  const waste = 1 + m.block.wastePct / 100;
  const foundationArea = groundLen * m.foundation.coursesBelowDpc * m.block.faceHeightM;

  const blocksExt = Math.ceil((extArea + parapetArea + gableArea + foundationArea) * perM2 * waste);
  const blocksInt = Math.ceil(intArea * perM2 * waste);

  // Concrete volumes (1:2:4 unless configured otherwise).
  const vFoundation = groundLen * m.foundation.widthM * m.foundation.depthM;
  const vGroundSlab = fpArea * d.slabM;
  const vUpperSlabs = (allFloors - fpArea) * d.slabM + (d.roof.kind === 'flat' ? fpArea * d.slabM : 0);
  const allWallLen = len(() => true);
  const vRingBeams = allWallLen * m.ringBeamM * m.ringBeamM;
  const perimeter = len((w) => w.external && w.storey === 0);
  const columns = Math.ceil(perimeter / m.columnSpacingM) + (d.storeys > 1 ? Math.ceil(intLen / d.storeys / (m.columnSpacingM * 2)) : 0);
  const vColumns = columns * m.ringBeamM * m.ringBeamM * H * d.storeys;
  const lintelLen = d.openings.reduce((s, o) => s + (o.to - o.from) * stretch.get(o)! + 0.3, 0);
  const vLintels = lintelLen * m.ringBeamM * m.ringBeamM;
  const stairs = d.storeys - 1;
  const vStair = stairs * cfg.stair.widthM * Math.hypot(cfg.stair.minRunM, H) * 0.2;
  const vConcrete = vFoundation + vGroundSlab + vUpperSlabs + vRingBeams + vColumns + vLintels + vStair;

  const [c, s, g] = m.concreteMix; const parts = c + s + g;
  const dryC = vConcrete * m.dryFactor.concrete;
  const cementConcreteM3 = (dryC * c) / parts;
  const sandConcreteM3 = (dryC * s) / parts;
  const graniteM3 = (dryC * g) / parts;

  const mortarM3 = (blocksExt * m.mortarM3PerBlock.external + blocksInt * m.mortarM3PerBlock.internal);
  const dryMortar = mortarM3 * m.dryFactor.mortar;
  const cementMortarM3 = dryMortar / (1 + m.mortarMix);
  const sandMortarM3 = dryMortar - cementMortarM3;

  // Plaster: both faces of internal walls, inside face of external walls; render outside.
  const plasterArea = intArea * 2 + extArea * 2 + (parapetArea + gableArea) * 2;
  const plasterM3 = plasterArea * m.plasterM * m.dryFactor.mortar;
  const cementPlasterM3 = plasterM3 / (1 + m.plasterMix);
  const sandPlasterM3 = plasterM3 - cementPlasterM3;

  const bags = (m3: number) => Math.ceil((m3 * m.cementKgPerM3) / m.bagKg);
  const tonnes = (m3: number, t: number) => round(Math.ceil(m3 * t * 2) / 2, 1);

  add({ key: 'excavation', section: 'substructure', name: 'Trench excavation', unit: 'm³', quantity: round(groundLen * m.foundation.widthM * m.foundation.excavationM, 1), basis: `${round(groundLen, 1)} m of ground-floor walls × ${m.foundation.widthM} m × ${m.foundation.excavationM} m deep`, shop: { category: 'plant-hire', q: 'excavator' }, provisional: true });
  add({ key: 'hardcore', section: 'substructure', name: 'Laterite filling (hardcore)', unit: 'm³', quantity: round(fpArea * m.hardcoreM, 1), basis: `${round(fpArea, 1)} m² floor × ${m.hardcoreM} m`, shop: { q: 'laterite filling' } });
  add({ key: 'dpm', section: 'substructure', name: 'Damp-proof membrane', unit: 'm²', quantity: Math.ceil(fpArea * 1.1), basis: 'Ground floor area + 10% laps', shop: { q: 'damp proof membrane' } });
  add({ key: 'brc-mesh', section: 'substructure', name: 'BRC mesh (A142) for ground slab', unit: 'm²', quantity: Math.ceil(fpArea * 1.1), basis: 'Ground floor area + 10% laps', shop: { category: 'reinforcement', q: 'BRC mesh' } });

  add({ key: 'cement', section: 'walls', name: 'Cement (50 kg bags)', unit: 'bag', quantity: bags(cementConcreteM3) + bags(cementMortarM3) + bags(cementPlasterM3), basis: `Concrete ${round(vConcrete, 1)} m³ at ${c}:${s}:${g}, block mortar 1:${m.mortarMix}, plaster and render 1:${m.plasterMix}`, shop: { category: 'cement', q: 'cement', pack: { value: 50, unit: 'kg' } } });
  add({ key: 'blocks-9in', section: 'walls', name: `Sandcrete blocks, ${m.block.external}`, unit: 'piece', quantity: blocksExt, basis: `${round(extArea + parapetArea + gableArea, 1)} m² of outside walls${gableArea ? ' (with gable and roof infill walls)' : ''} plus ${round(foundationArea, 1)} m² below ground, ${round(perM2, 2)} blocks/m² + ${m.block.wastePct}% waste`, shop: { category: 'blocks', q: '9 inch block', attrs: { size: '9in' } } });
  add({ key: 'blocks-6in', section: 'walls', name: `Sandcrete blocks, ${m.block.internal}`, unit: 'piece', quantity: blocksInt, basis: `${round(intArea, 1)} m² of internal walls, ${round(perM2, 2)} blocks/m² + ${m.block.wastePct}% waste`, shop: { category: 'blocks', q: '6 inch block', attrs: { size: '6in' } } });
  add({ key: 'sharp-sand', section: 'walls', name: 'Sharp sand', unit: 'tonne', quantity: tonnes(sandConcreteM3 + sandMortarM3, m.sandTPerM3), basis: 'Concrete and block-laying mortar', shop: { category: 'sand-granite', q: 'sharp sand', attrs: { material: 'sharp-sand' } } });
  add({ key: 'plaster-sand', section: 'finishes', name: 'Plaster sand', unit: 'tonne', quantity: tonnes(sandPlasterM3, m.sandTPerM3), basis: `${round(plasterArea, 0)} m² of plaster and render, ${m.plasterM * 1000} mm`, shop: { category: 'sand-granite', q: 'plaster sand', attrs: { material: 'plaster-sand' } } });
  add({ key: 'granite', section: 'frame', name: 'Granite chippings ¾"', unit: 'tonne', quantity: tonnes(graniteM3, m.graniteTPerM3), basis: `Concrete ${round(vConcrete, 1)} m³ (foundations, slabs, columns, beams, lintels${stairs ? ', stair' : ''})`, shop: { category: 'sand-granite', q: 'granite', attrs: { material: 'granite-3-4' } } });

  // Reinforcement: columns, ring beams and lintels (4 × Y12 with R8 links at 200 mm), slabs and stairs by weight.
  const y12Len = (columns * H * d.storeys + allWallLen + lintelLen) * 4;
  const linkCount = (columns * H * d.storeys + allWallLen + lintelLen) / 0.2;
  const r8Len = linkCount * 0.8;
  const slabKg = vUpperSlabs * m.rebarKgPerM3.slab + vStair * m.rebarKgPerM3.stair;
  const bw = 1 + m.bar.wastePct / 100;
  add({ key: 'rebar-y12', section: 'frame', name: 'Reinforcement bars, 12 mm', unit: 'piece', quantity: Math.ceil(((y12Len + slabKg / m.bar.y12KgPerM) * bw) / m.bar.lengthM), basis: `${columns} columns, ${round(allWallLen, 0)} m of ring beams, lintels${slabKg ? ` and ${round(slabKg, 0)} kg for slabs and stairs` : ''}; ${m.bar.lengthM} m lengths`, shop: { category: 'reinforcement', q: '12mm' } });
  add({ key: 'rebar-r8', section: 'frame', name: 'Reinforcement bars, 8 mm (links)', unit: 'piece', quantity: Math.ceil((r8Len * bw) / m.bar.lengthM), basis: `Links at 200 mm in columns, beams and lintels; ${m.bar.lengthM} m lengths`, shop: { category: 'reinforcement', q: '8mm' } });
  add({ key: 'binding-wire', section: 'frame', name: 'Binding wire', unit: 'roll', quantity: Math.max(1, Math.ceil((y12Len * m.bar.y12KgPerM) / 1000 / 0.5)), basis: 'About one 20 kg roll per 500 kg of bars', shop: { category: 'reinforcement', q: 'binding wire' } });

  // Roof.
  const o = d.roof.overhangM;
  const kind = d.roof.kind;
  const roofLabel = ROOF_OPTIONS[kind].label;
  if (kind === 'flat') {
    add({ key: 'waterproofing', section: 'roof', name: 'Roof waterproofing membrane', unit: 'm²', quantity: Math.ceil(fpArea * 1.15), basis: 'Roof slab + 15% upstands and laps', shop: { q: 'waterproofing membrane' } });
  } else {
    const fin = ROOF_FINISHES[d.roof.finish];
    const pitch = Math.round(roofPitchDeg(d.roof));
    const area = roofArea * 1.08;
    add({
      key: d.roof.finish === 'aluminium' ? 'roofing-sheets' : `roofing-${d.roof.finish}`, section: 'roof', name: fin.name, unit: fin.unit,
      quantity: fin.unit === 'piece' ? Math.ceil(area / fin.m2PerPiece!) : Math.ceil(area),
      basis: `${roofLabel} roof at ${pitch}°, ${round(roofArea, 1)} m² of slopes${d.blocks.length > 1 ? ` over ${d.blocks.length} blocks` : ''}${kind === 'hidden' ? ', behind the parapets' : `, ${o} m overhang`}, + 8% laps${fin.m2PerPiece ? `; about ${round(1 / fin.m2PerPiece, 1)} per m²` : ''}`,
      shop: fin.shop,
    });
    // Rafters at fixed spacing, purlins or battens to suit the covering, a wall plate on every outside wall.
    const rafters = Math.ceil((roofArea / m.timber.rafterSpacingM / m.timber.pieceLengthM) * 1.1);
    const battens = Math.ceil((roofArea / fin.battenM / m.timber.pieceLengthM) * 1.1);
    add({ key: 'timber-2x4', section: 'roof', name: 'Timber 2" × 4" (rafters, wall plate)', unit: 'piece', quantity: rafters + Math.ceil(perimeter / m.timber.pieceLengthM), basis: `Rafters at ${m.timber.rafterSpacingM} m over ${round(roofArea, 0)} m² of roof, plus the wall plate; ${m.timber.pieceLengthM} m lengths`, shop: { q: '2x4 timber' } });
    add({ key: 'timber-2x3', section: 'roof', name: fin.battenM < 0.5 ? 'Timber battens 2" × 2" (for tiles)' : 'Timber 2" × 3" (purlins)', unit: 'piece', quantity: battens, basis: `${fin.battenM < 0.5 ? 'Battens' : 'Purlins'} at ${fin.battenM} m to suit ${fin.label.toLowerCase()}; ${m.timber.pieceLengthM} m lengths`, shop: { q: fin.battenM < 0.5 ? '2x2 timber' : '2x3 timber' } });
    const along = d.blocks.reduce((sum, b) => sum + (b.ridge === 'x' ? trueWidth(shapeOf(d, b.id), b) : b.d), 0);
    if (kind === 'hidden') {
      add({ key: 'box-gutter', section: 'roof', name: 'Box gutter and downpipes (behind the parapets)', unit: 'm', quantity: Math.ceil(topExtLen), basis: 'Along the inside of every parapet; outlets sized by the plumber', shop: { q: 'gutter' }, provisional: true });
    } else {
      add({ key: 'fascia', section: 'roof', name: 'Fascia board', unit: 'm', quantity: Math.ceil(d.blocks.reduce((sum, b) => sum + truePerimeter(shapeOf(d, b.id), b) + 8 * o, 0)), basis: 'Roof edge', shop: { q: 'fascia board' } });
    }
    if (kind === 'butterfly') add({ key: 'valley-gutter', section: 'roof', name: 'Valley gutter and outlets (butterfly roof)', unit: 'm', quantity: Math.ceil(along + 2 * o * d.blocks.length), basis: 'Along the central valley of each block', shop: { q: 'gutter' }, provisional: true });
    if (kind !== 'shed' && kind !== 'butterfly') {
      const hips = kind === 'gable' ? 1 : 1.8;
      add({ key: 'ridge-capping', section: 'roof', name: kind === 'gable' ? 'Ridge capping' : 'Ridge and hip capping', unit: 'm', quantity: Math.ceil(along * hips), basis: kind === 'gable' ? 'Along each ridge' : 'Along each ridge and hip', shop: { category: 'roofing', q: 'ridge cap' } });
    }
  }

  // Openings.
  const extDoors = d.openings.filter((x) => x.kind === 'door' && x.external);
  const intDoors = d.openings.filter((x) => x.kind === 'door' && !x.external && !x.passage);
  const doubleDoors = d.openings.filter((x) => x.kind === 'door' && !x.external && x.passage === 'double');
  const windows = d.openings.filter((x) => x.kind === 'window');
  add({ key: 'door-security', section: 'openings', name: 'Steel security doors (external)', unit: 'piece', quantity: extDoors.length, basis: extDoors.map((x) => x.label).join(', '), shop: { q: 'security door' } });
  add({ key: 'door-flush', section: 'openings', name: 'Flush doors with frames (internal)', unit: 'piece', quantity: intDoors.length, basis: `${intDoors.length} internal doors`, shop: { q: 'flush door' } });
  add({ key: 'door-double', section: 'openings', name: 'Double interior door sets', unit: 'set', quantity: doubleDoors.length, basis: `${doubleDoors.length} paired-leaf openings`, shop: { q: 'double interior door' } });
  add({ key: 'windows', section: 'openings', name: 'Aluminium casement windows', unit: 'm²', quantity: round(windows.reduce((sum, x) => sum + (x.to - x.from) * stretch.get(x)! * (x.headM - x.sillM), 0), 1), basis: `${windows.length} windows`, shop: { q: 'aluminium window' } });

  // Finishes.
  const rooms = d.rooms.filter((r) => r.kind !== 'stair');
  const floorArea = rooms.reduce((sum, r) => sum + roomArea(d, r), 0);
  const wet = d.rooms.filter((r) => WET.has(r.kind) || r.kind === 'kitchen');
  const wallTile = wet.reduce((sum, r) => sum + truePerimeter(shapeOf(d, r.block), r) * m.tile.wetWallHeightM, 0) * (1 - 0.1);
  add({ key: 'floor-tiles', section: 'finishes', name: 'Floor tiles', unit: 'm²', quantity: Math.ceil(floorArea * (1 + m.tile.wastePct / 100)), basis: `${round(floorArea, 1)} m² of floors + ${m.tile.wastePct}%`, shop: { q: 'floor tiles' } });
  add({ key: 'wall-tiles', section: 'finishes', name: 'Wall tiles (bathrooms and kitchen)', unit: 'm²', quantity: Math.ceil(wallTile * (1 + m.tile.wastePct / 100)), basis: `${m.tile.wetWallHeightM} m high in wet rooms and the kitchen`, shop: { q: 'wall tiles' } });
  add({ key: 'tile-adhesive', section: 'finishes', name: 'Tile adhesive (20 kg bags)', unit: 'bag', quantity: Math.ceil((floorArea + wallTile) / m.tile.adhesiveM2PerBag), basis: `About ${m.tile.adhesiveM2PerBag} m² per bag`, shop: { q: 'tile adhesive' } });
  add({ key: 'ceiling', section: 'finishes', name: 'PVC ceiling panels', unit: 'm²', quantity: Math.ceil(allFloors * 1.05), basis: 'Ceilings on every floor + 5%', shop: { q: 'pvc ceiling' } });
  const paintInt = ((intArea * 2 + extArea) * m.paint.coats) / m.paint.m2PerLitre.internal;
  const cladding = cladAreas(d); const cladM2 = cladding.reduce((s, x) => s + x.m2, 0);
  const paintable = Math.max(0, extArea + parapetArea - cladM2);
  const paintExt = (paintable * m.paint.coats) / m.paint.m2PerLitre.external;
  add({ key: 'paint-emulsion', section: 'finishes', name: `Emulsion paint (${m.paint.bucketLitres} L buckets)`, unit: 'bucket', quantity: Math.ceil(paintInt / m.paint.bucketLitres), basis: `${round(intArea * 2 + extArea, 0)} m² inside, ${m.paint.coats} coats`, shop: { q: 'emulsion paint' } });
  add({ key: 'paint-exterior', section: 'finishes', name: `Exterior textured paint (${m.paint.bucketLitres} L buckets)`, unit: 'bucket', quantity: Math.ceil(paintExt / m.paint.bucketLitres), basis: `${round(paintable, 0)} m² outside${cladM2 ? ` (${round(cladM2, 0)} m² of cladding left out)` : ''}, ${m.paint.coats} coats`, shop: { q: 'exterior paint' } });
  const CLAD: Partial<Record<MaterialKey, string>> = { stone: 'stone cladding', brick: 'facing brick', timber: 'timber cladding', 'metal-dark': 'aluminium cladding', 'tile-terracotta': 'terracotta tiles' };
  for (const x of cladding) if (CLAD[x.material]) add({ key: `clad-${x.material}`, section: 'finishes', name: MATERIALS[x.material].label, unit: 'm²', quantity: Math.ceil(x.m2 * 1.08), basis: `${round(x.m2, 1)} m² of outside wall + 8% cutting`, shop: { q: CLAD[x.material]! }, provisional: true });

  // Services: provisional counts per room, to be confirmed by the electrician and plumber.
  const habitable = d.rooms.filter((r) => HABITABLE.has(r.kind));
  const wetRooms = d.rooms.filter((r) => WET.has(r.kind));
  // Electrical points and cable from the MEP values in config/buildability.json (brief 5.10): all unverified, so every
  // line is an estimate until an MEP engineer signs the numbers off.
  const mepNote = ' (estimate: MEP values not yet checked by an engineer)';
  const lightM2 = bval('mep', 'lightM2PerPoint');
  const lightPts = d.rooms.filter((r) => r.kind !== 'store').reduce((sum, r) => sum + Math.max(1, Math.ceil(roomArea(d, r) / lightM2)), 0);
  const socketsOf = (r: Room) => (r.kind === 'bedroom' || r.kind === 'master' ? bval('mep', 'socketsPerBedroom') : r.kind === 'living' || r.kind === 'living-kitchen' ? bval('mep', 'socketsPerLivingRoom') : r.kind === 'kitchen' ? bval('mep', 'socketsPerKitchen') : ['study', 'lounge', 'laundry', 'dining', 'gym', 'gaming', 'cinema'].includes(r.kind) || habitable.includes(r) ? bval('mep', 'socketsPerOtherRoom') : 0);
  const socketPts = d.rooms.reduce((sum, r) => sum + socketsOf(r), 0);
  const perPoint = bval('mep', 'cableMPerPoint');
  add({ key: 'light-points', section: 'services', name: 'Light points (fittings, switches)', unit: 'point', quantity: lightPts, basis: `One per ${lightM2} m² of room, at least one per room${mepNote}`, shop: { q: 'light fitting' }, provisional: true });
  add({ key: 'sockets', section: 'services', name: 'Socket outlets', unit: 'point', quantity: socketPts, basis: `${bval('mep', 'socketsPerBedroom')} per bedroom, ${bval('mep', 'socketsPerLivingRoom')} in the living room, ${bval('mep', 'socketsPerKitchen')} in the kitchen, ${bval('mep', 'socketsPerOtherRoom')} in other rooms${mepNote}`, shop: { q: 'socket' }, provisional: true });
  add({ key: 'cable', section: 'services', name: 'Electrical cable, 2.5 mm² (100 m coils)', unit: 'coil', quantity: Math.max(2, Math.ceil((socketPts * perPoint) / 100)), basis: `About ${perPoint} m per socket point${mepNote}`, shop: { q: '2.5mm cable' }, provisional: true });
  add({ key: 'cable-lights', section: 'services', name: 'Electrical cable, 1.5 mm² (100 m coils)', unit: 'coil', quantity: Math.max(1, Math.ceil((lightPts * perPoint) / 100)), basis: `About ${perPoint} m per light point${mepNote}`, shop: { q: '1.5mm cable' }, provisional: true });
  // Public toilet rooms hold about one WC per 4 m²; flats and hotel rooms have their own bathrooms (and flats a kitchen).
  const flatsN = d.rooms.filter((r) => r.kind === 'flat').length;
  const ownBaths = flatsN * (1 + Math.floor(d.brief.bedrooms / 2)) + d.rooms.filter((r) => r.kind === 'guest-room').length;
  const wcs = wetRooms.reduce((n, r) => n + (r.kind === 'toilets' ? Math.max(2, Math.round((r.w * r.d) / 4)) : 1), 0) + ownBaths;
  const ownNote = ownBaths ? `; ${ownBaths} in flats and guest rooms` : '';
  add({ key: 'wc-sets', section: 'services', name: 'WC sets', unit: 'piece', quantity: wcs, basis: `${wetRooms.length > 8 ? `${wetRooms.length} toilet and bathroom rooms` : wetRooms.map((r) => r.name).join(', ')}${ownNote}`, shop: { q: 'wc set' } });
  add({ key: 'basins', section: 'services', name: 'Wash-hand basins', unit: 'piece', quantity: wcs, basis: 'One per WC', shop: { q: 'wash hand basin' } });
  add({ key: 'showers', section: 'services', name: 'Shower sets', unit: 'piece', quantity: wetRooms.filter((r) => r.kind !== 'wc' && r.kind !== 'toilets').length + ownBaths, basis: 'One per bathroom and ensuite', shop: { q: 'shower' } });
  add({ key: 'kitchen-sink', section: 'services', name: 'Kitchen sink', unit: 'piece', quantity: Math.max(1, flatsN + d.rooms.filter((r) => r.kind === 'kitchen' || r.kind === 'living-kitchen').length), basis: flatsN ? 'One per flat and kitchen' : 'One', shop: { q: 'kitchen sink' } });
  const pipeM = Math.round(wetRooms.length * bval('mep', 'pipeMPerWetRoom') + Math.max(1, d.rooms.filter((r) => r.kind === 'kitchen' || r.kind === 'living-kitchen' || r.kind === 'laundry').length) * bval('mep', 'pipeMPerKitchen'));
  add({ key: 'pipes', section: 'services', name: 'PVC pipes and fittings (supply and waste)', unit: 'm', quantity: pipeM, basis: `${bval('mep', 'pipeMPerWetRoom')} m per toilet or bathroom, ${bval('mep', 'pipeMPerKitchen')} m per kitchen or laundry; sized by the plumber${mepNote}`, shop: { q: 'pvc pipe' }, provisional: true });
  add({ key: 'water-tank', section: 'services', name: 'Water storage tank (2,000 L)', unit: 'piece', quantity: 1, basis: 'One', shop: { q: 'water tank' } });
  add({ key: 'septic', section: 'services', name: 'Septic tank and soakaway', unit: 'lot', quantity: 1, basis: 'Sized by the engineer for the number of users', shop: { category: 'trades', q: 'septic tank' }, provisional: true });

  // Porches, balconies, canopies, pergolas, screens and cladding (provisional: sized by the architect and engineer).
  const els = d.elements ?? [];
  const sum = (k: ElementKind[]) => els.filter((e) => k.includes(e.kind)).reduce((s2, e) => s2 + trueArea(d.shape, e), 0);
  const long = (e: Rect) => (bends(d.shape) && e.w >= e.d ? trueWidth(d.shape, e) : Math.max(e.w, e.d));
  const n = (k: ElementKind) => els.filter((e) => e.kind === k).length;
  const balconyM2 = sum(['balcony']);
  if (balconyM2) {
    add({ key: 'balcony-slabs', section: 'frame', name: 'Balcony slabs (reinforced concrete, 200 mm)', unit: 'm³', quantity: round(balconyM2 * 0.2, 2), basis: `${n('balcony')} balcony slab(s), ${round(balconyM2, 1)} m² × 0.2 m`, shop: { category: 'cement', q: 'ready mix concrete' }, provisional: true });
    const rail = els.filter((e) => e.kind === 'balcony').reduce((s2, e) => s2 + long(e) + 2 * Math.min(e.w, e.d), 0);
    add({ key: 'balcony-railing', section: 'finishes', name: 'Balcony railing (glass or steel)', unit: 'm', quantity: Math.ceil(rail), basis: 'Open sides of each balcony', shop: { q: 'balcony railing' }, provisional: true });
  }
  const roofed = sum(['porch', 'veranda']);
  if (roofed) {
    add({ key: 'porch-roof', section: 'roof', name: 'Porch and veranda roofs (slab or light roof)', unit: 'm²', quantity: Math.ceil(roofed), basis: `${n('porch') + n('veranda')} roofed outdoor area(s)`, shop: { category: 'roofing', q: 'roofing sheet' }, provisional: true });
    const posts = els.filter((e) => e.kind === 'porch' || e.kind === 'veranda').reduce((c, e) => c + 2 + Math.max(0, Math.floor(long(e) / 3)), 0);
    add({ key: 'porch-columns', section: 'frame', name: 'Porch and veranda columns', unit: 'piece', quantity: posts, basis: 'Two outer columns plus one every 3 m', shop: { q: 'column' }, provisional: true });
  }
  if (n('canopy')) add({ key: 'canopies', section: 'roof', name: 'Entrance canopies', unit: 'm²', quantity: Math.ceil(sum(['canopy'])), basis: `${n('canopy')} canopy(ies)`, shop: { q: 'canopy' }, provisional: true });
  if (n('pergola')) add({ key: 'pergolas', section: 'external', name: 'Pergolas (timber or steel)', unit: 'm²', quantity: Math.ceil(sum(['pergola'])), basis: `${n('pergola')} pergola(s)`, shop: { category: 'timber', q: 'pergola' }, provisional: true });
  const faceM2 = (k: ElementKind) => els.filter((e) => e.kind === k).reduce((s2, e) => s2 + long(e) * (e.heightM ?? d.storeyHeightM), 0);
  if (n('screen')) add({ key: 'screens', section: 'finishes', name: 'Louvre screens', unit: 'm²', quantity: Math.ceil(faceM2('screen')), basis: `${n('screen')} screen(s), face area`, shop: { q: 'louvre' }, provisional: true });
  if (n('feature-wall')) add({ key: 'cladding', section: 'finishes', name: 'Feature wall cladding (stone, timber or brick)', unit: 'm²', quantity: Math.ceil(faceM2('feature-wall')), basis: `${n('feature-wall')} feature wall(s), face area`, shop: { q: 'wall cladding' }, provisional: true });
  return lines;
}

// ---------------------------------------------------------------- helpers

function clampInt(n: unknown, lo: number, hi: number) { const v = Math.round(Number(n)); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo; }

// ---------------------------------------------------------------- reading a brief from plain words (no AI needed)

/** Extra rooms in a person's own words, beyond those read as features of any building. */
const HOME_WORDS: [FeatureKey, RegExp][] = [
  ['studio', /(?:podcast|content|recording|photo|youtube|music) (?:studio|room)/], ['workshop', /workshop|craft room|sewing room|hobby room/], ['playroom', /play ?room|kids'? room/],
  ['visitors-lounge', /ante ?-?room|visitors'? ?(?:lounge|parlou?r|sitting room)/], ['pantry', /pantry/], ['meeting', /(?:client )?meeting room/],
];
const DROP_WORDS = "(?:remove|drop|delete|take out|lose|skip|no|without|don'?t (?:need|want)|do not (?:need|want)|not (?:need|want))";
const COUNT_WORDS: [HomeRoomKey, string][] = [['study', 'studies|study rooms?|home offices|offices'], ['store', 'stores|store ?rooms'], ['studio', 'studios'], ['workshop', 'workshops'], ['family-lounge', 'family lounges|lounges']];

export type BuildIntent = 'build_home' | 'other_project' | 'shopping' | 'unclear';
export interface BriefReading { intent: BuildIntent; plot: Plot | null; brief: Partial<DesignBrief> }

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, twenty: 20 };
const NUM = '(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|twenty)';

/** Building types recognised in plain words, most specific first. */
const TYPE_WORDS: [BuildingType, RegExp][] = [
  ['mixed-use', /\b(mixed[- ]use|shops? (?:below|downstairs|on the ground floor)|(?:flats|apartments|offices) (?:above|upstairs|on top of) (?:the )?shops)\b/],
  ['hotel', /\b(hotel|guest ?house|motel|hostel|lodge|inn|short[- ]let)\b/],
  ['event-hall', /\b(event (?:centre|center|hall)|events? centre|wedding hall|banquet hall|multi-?purpose hall|town hall)\b/],
  ['worship', /\b(church|mosque|chapel|cathedral|parish|place of worship|worship centre)\b/],
  ['school', /\b(school|college|nursery|creche|crèche|academy|classrooms?)\b/],
  ['clinic', /\b(clinic|hospital|health ?cent(?:re|er)|maternity|medical cent(?:re|er))\b/],
  ['warehouse', /\b(warehouse|factory|depot|storage facility|cold room|godown)\b/],
  ['office', /\b(office (?:block|building|complex|space|tower)|offices|head ?office|corporate (?:hq|headquarters))\b/],
  ['shops', /\b(plaza|shopping (?:complex|centre|center|mall)|shops|lock[- ]?up shops?|mall|stalls)\b/],
  ['terrace', /\b(terraced? (?:houses?|duplex(?:es)?|bungalows?)|townhouses?|town houses?|row houses?)\b/],
  ['apartments', /\b(block of (?:flats|apartments)|apartment (?:block|building|complex)|blocks? of \d+ flats|\d+ flats|apartments|\d+ units)\b/],
];

/**
 * A rule-based reading of what someone typed, used when the AI is not connected (and as a cross-check).
 * It only fills what the words clearly say; everything else stays unset.
 */
export function readBriefText(text: string): BriefReading {
  const t = ` ${text.toLowerCase().replace(/[‐–—]/g, '-')} `;
  const brief: Partial<DesignBrief> = {};
  const num = (s: string) => NUMBER_WORDS[s] ?? Number(s);
  const beds = t.match(/(\d|one|two|three|four|five|six)\s*-?\s*(?:bed(?:room)?s?|br)\b/);
  if (beds) brief.bedrooms = num(beds[1]!);
  // "All ensuite", "every room with its own toilet", "one bathroom per room": a bathroom for each bedroom.
  const everyRoom = /\b(?:all|every|each)(?: the| of the)?(?: (?:bed)?rooms?)?(?: (?:is|are|be|to be|should be|must be|being|get|gets|has|have|having|with))?(?: (?:its|their|his|her) own)? (?:en-?suites?|en suite)\b|\ben-?suites? (?:all through|throughout|for (?:all|every|each))\b|\b(?:all|every|each) (?:bed)?rooms? (?:with|has|have|having|get|gets|to have|should have|must have)(?: (?:its|their|an?|his|her))?(?: own)? (?:toilets?|bathrooms?|baths?)\b|\b(?:one|1|a) (?:toilet|bathroom|bath)s? (?:per|for each|for every|in each|in every) (?:bed)?rooms?\b/.test(t);
  if (everyRoom) { brief.allEnsuite = true; brief.ensuite = true; }
  const noWc = /\b(?:no|without|remove|drop|don'?t (?:need|want))(?: the| an?)? (?:guest|visitors?'?s?) (?:toilet|wc)\b/.test(t);
  if (noWc) brief.guestWc = false;
  else if (/\b(?:guest|visitors?'?s?|down ?stairs?) (?:toilet|wc|convenience|cloakroom)\b|\btoilet (?:for (?:guests?|visitors?)|down ?stairs)\b/.test(t)) brief.guestWc = true;
  // "5 toilets" counts them all: the ensuites and the guest toilet first, the rest shared.
  const baths = t.match(/(\d|one|two|three|four)\s*-?\s*bath(?:room)?s?\b(?! (?:per|for each|for every|in each|in every))/);
  const toilets = t.match(/(\d|one|two|three|four|five|six)\s*-?\s*(?:toilets?|wcs?)\b(?! (?:per|for each|for every|in each|in every|down|up))/);
  // Fewer bathrooms than bedrooms, or bathrooms to share, says that not every bedroom has its own.
  if (baths && !everyRoom) { const n = num(baths[1]!); if (brief.bedrooms && n >= brief.bedrooms) { brief.allEnsuite = true; brief.ensuite = true; } else { brief.bathrooms = n; if (brief.bedrooms) brief.allEnsuite = false; } }
  else if (toilets && !everyRoom) {
    const n = num(toilets[1]!); const rooms = brief.bedrooms ?? 3;
    if (n > rooms) { brief.allEnsuite = true; brief.ensuite = true; brief.guestWc = true; } else { brief.bathrooms = Math.max(1, Math.min(4, n - 1 - (noWc ? 0 : 1))); brief.allEnsuite = false; }
  }
  const type = TYPE_WORDS.find(([, re]) => re.test(t))?.[0];
  if (type) brief.type = type;
  // Storeys: "4-storey", "four floors", or the Nigerian "G+3" (ground plus three = four storeys).
  const gplus = t.match(/\bg\s*\+\s*(\d{1,2})\b/);
  const floors = t.match(new RegExp(`\\b${NUM}[- ]?(?:stor(?:e)?y|stories|storeys|floors?|levels?)\\b`));
  if (gplus) brief.storeys = Math.min(10, num(gplus[1]!) + 1);
  else if (floors && num(floors[1]!) >= 1 && num(floors[1]!) <= 10) brief.storeys = num(floors[1]!);
  else if (/\b(duplex|storey building|upstairs)\b/.test(t)) brief.storeys = 2;
  else if (/\b(bungalow|single[- ]stor(?:e)?y)\b/.test(t)) brief.storeys = 1;
  if (type === 'bungalow' || (!type && /\bbungalow\b/.test(t))) brief.type = 'bungalow';
  if (!type && /\bduplex\b/.test(t)) brief.type = 'duplex';
  // How big: rooms, flats, shops, classrooms, seats or floor area, as the type counts it.
  const count = (re: string) => { const m = t.match(new RegExp(`\\b${NUM}\\s*-?\\s*(?:${re})\\b`)); return m ? num(m[1]!) : undefined; };
  const per = (n: number | undefined) => (n === undefined ? undefined : Math.ceil(n / Math.max(1, brief.storeys ?? BUILDING_TYPES[type ?? 'bungalow'].storeys.default)));
  const units = type === 'hotel' ? per(count('(?:guest )?rooms?|keys|suites'))
    : type === 'apartments' ? per(count('flats|apartments|units'))
    : type === 'shops' ? per(count('shops|stores|lock[- ]?ups|stalls'))
    : type === 'mixed-use' ? count('shops|stores|lock[- ]?ups')
    : type === 'school' ? per(count('classrooms?'))
    : type === 'clinic' ? count('consulting rooms?|wards?')
    : type === 'office' ? per(count('office suites|suites'))
    : type === 'terrace' ? count('(?:terraced? )?(?:houses|homes|units|townhouses|duplexes)')
    : type === 'event-hall' || type === 'worship' ? count('seats?|seater|people|guests|worshippers|capacity') ?? (t.match(/capacity (?:of )?(\d+)/) ? Number(t.match(/capacity (?:of )?(\d+)/)![1]) : undefined)
    : type === 'warehouse' ? count('m2|m²|sqm|square met(?:re|er)s')
    : undefined;
  if (units !== undefined && units > 0) brief.units = units;
  const feats: [FeatureKey, RegExp][] = [
    ['gym', /\b(gym|fitness)\b/], ['cinema', /\b(cinema|movie room|theatre room|theater room)\b/], ['gaming', /\b(gaming|game room|games room|playstation)\b/],
    ['laundry', /\blaundry\b/], ['prayer', /\bprayer room\b/], ['family-lounge', /\bfamily (?:lounge|room)\b/], ['lift', /\b(lift|elevator)\b/],
    ['conference', /\b(conference|boardroom)\b/], ['restaurant', /\b(restaurant|bar and restaurant)\b/], ['canteen', /\b(canteen|cafeteria)\b/],
    ['library', /\blibrary\b/], ['lab', /\b(lab|labs|laboratory)\b/], ['pharmacy', /\bpharmacy\b/], ['upper-offices', /\boffices (?:above|upstairs)\b/],
  ];
  const found = feats.filter(([, re]) => re.test(t)).map(([f]) => f);
  for (const [k, re] of HOME_WORDS) if (re.test(t) && !new RegExp(`\\b${DROP_WORDS} (?:the |a |an |any )?(?:${re.source})`).test(t)) found.push(k);
  if (found.length) brief.features = [...new Set(found)];
  // "Two studies", "3 home offices": how many, when more than one.
  const counts: RoomCounts = {};
  for (const [k, words] of COUNT_WORDS) { const m = t.match(new RegExp(`\\b${NUM}\\s*-?\\s*(?:${words})\\b`)); const n = m ? num(m[1]!) : 0; if (n > 1) counts[k] = n; }
  if (Object.keys(counts).length) brief.counts = cleanCounts(counts);
  if (counts.store || /\bstore ?rooms?\b/.test(t)) brief.store = true;
  if (/\bopen[- ]plan\b/.test(t)) brief.kitchen = 'open';
  else if (/\b(?:closed|enclosed|separate|walled)(?:[- ]off)? kitchen\b|\bkitchen (?:closed off|behind (?:its own )?walls?|separate(?:d)? from|with (?:its own )?(?:walls?|door))/.test(t)) { brief.kitchen = 'closed'; brief.kitchenWalls = true; }
  // "Remove the study", "no study", "we don't need a study" take it out; otherwise naming it asks for one.
  const DROP = DROP_WORDS;
  if (new RegExp(`\\b${DROP} (?:the |a |an )?(?:study|home office)\\b`).test(t)) brief.study = false;
  else if (/\b(study|studies|home offices?)\b/.test(t) || (!type && /\boffice\b/.test(t))) brief.study = true;
  if (/\bshar(?:e|ed|ing) (?:an? |one |the |\d )?(?:bath ?rooms?|toilets?|baths?)\b|\bonly (?:the )?(?:master|main)(?: bed ?room)? (?:is |to be |should be )?(?:an? )?(?:en-?suite|self[- ]contained)\b|\b(?:en-?suite|toilet|bath ?room) (?:for|in) (?:the )?(?:master|main)(?: bed ?room)? only\b/.test(t) && !everyRoom) brief.allEnsuite = false;
  if (/\b(no|without) (an? )?ensuite\b/.test(t)) { brief.ensuite = false; brief.allEnsuite = false; }
  else if (/\b(ensuite|en-suite|master bath)\b/.test(t)) brief.ensuite = true;
  if (new RegExp(`\\b${DROP} (?:the |a |an )?(?:bq|boys'? ?quarters?|staff quarters?)\\b`).test(t)) brief.bq = false;
  else if (/\b(bq|boys'? ?quarters?|staff quarters?|servants'? quarters?|domestic quarters?)\b/.test(t)) brief.bq = true;
  if (/\b(parapet|concealed|hidden) roof\b/.test(t)) brief.roof = 'hidden';
  else if (/\bflat roof\b/.test(t)) brief.roof = 'flat';
  else if (/\bdutch gable\b/.test(t)) brief.roof = 'dutch';
  else if (/\bmansard\b/.test(t)) brief.roof = 'mansard';
  else if (/\bbutterfly\b/.test(t)) brief.roof = 'butterfly';
  else if (/\b(shed|skillion|mono[- ]?pitch(ed)?|lean[- ]to) roof\b/.test(t)) brief.roof = 'shed';
  else if (/\bgable\b/.test(t)) brief.roof = 'gable';
  else if (/\bhip(ped)? roof\b/.test(t)) brief.roof = 'hip';
  if (/\bstone[- ]coated\b/.test(t)) brief.roofFinish = 'stone-coated';
  else if (/\b(concrete|clay) (roof )?tiles?\b/.test(t)) brief.roofFinish = 'concrete-tile';
  else if (/\bstanding[- ]seam\b/.test(t)) brief.roofFinish = 'standing-seam';
  else if (/\b(long[- ]?span|aluminium|aluminum) (roof|roofing|sheets?)\b/.test(t)) brief.roofFinish = 'aluminium';
  const cars = t.match(/(\d|one|two)\s*-?\s*(?:car|parking)/);
  if (cars) brief.parking = num(cars[1]!);
  else if (/\b(garage|parking|car port|carport)\b/.test(t)) brief.parking = 1;
  if (/\b(modern|contemporary|minimalist)\b/.test(t)) brief.style = 'modern';
  else if (/\b(classic|traditional|colonial)\b/.test(t)) brief.style = 'classic';
  else if (/\b(tropical|veranda|verandah|breezy)\b/.test(t)) brief.style = 'tropical';
  const plot = parsePlotSize(t);
  const building = /\b(build|house|home|bungalow|duplex|bedroom|bed\b|flat|apartment|storey)/.test(t) || brief.bedrooms !== undefined || !!type;
  const shopping = /\b(buy|shop|shopping|price|prices|cost of|where can i get|supplier|order)\b/.test(t);
  const other = /\b(fence|fencing|shop front|renovat|extension|borehole|swimming pool)\b/.test(t);
  const intent: BuildIntent = building && !shopping ? 'build_home' : other ? 'other_project' : shopping ? 'shopping' : plot ? 'build_home' : 'unclear';
  return { intent, plot, brief };
}


/**
 * @internal The parts the free-form solver (`solver.ts`) builds with: the room programme, band layout, site frame and
 * the shared finishing pipeline (walls, openings, checks, review). Not a public API.
 */
export const ENGINE = { item, programme, layBand, arrange, siteFrame, cmInside, finish, bandLength, baseWidth, HOME_FILLER, roundRect, liftItem, shared, openLivingBoundary, programmeFor, breakRow, pauseItem };
/** @internal */ export type EngineItem = Item;
/** @internal */ export type EngineFiller = Filler;
/** @internal */ export type EnginePlaced = Placed;
