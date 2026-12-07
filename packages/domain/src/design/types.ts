/** The engine's vocabulary: room kinds, rule values (`DesignConfig`, from the market pack), the brief, roofs and a design's parts, in metres. */

import type { BuildingType, FeatureKey } from '../building';
import type { RoomCounts } from '../home-rooms';
import type { ParkingPosition } from '../parking';
import type { Shape } from '../shape';
import type { DesignConcept } from './concept';

export type RoomKind =
  | 'living' | 'dining' | 'kitchen' | 'living-kitchen' | 'lounge'
  | 'master' | 'bedroom' | 'study'
  | 'bathroom' | 'ensuite' | 'wc' | 'store'
  | 'stair' | 'corridor'
  | 'gym' | 'gaming' | 'cinema' | 'laundry' | 'prayer'
  | 'lobby' | 'lift' | 'toilets' | 'plant' | 'office' | 'open-office' | 'meeting'
  | 'shop' | 'flat' | 'guest-room' | 'restaurant' | 'hall' | 'stage' | 'classroom' | 'library' | 'lab' | 'consult' | 'ward'
  | 'warehouse' | 'loading';

/** Rooms people spend time in: they need daylight and air (and take a band's spare length). */
export const HABITABLE: ReadonlySet<RoomKind> = new Set([
  'living', 'dining', 'kitchen', 'living-kitchen', 'lounge', 'master', 'bedroom', 'study', 'gym', 'gaming', 'prayer',
  'office', 'open-office', 'meeting', 'shop', 'flat', 'guest-room', 'restaurant', 'classroom', 'library', 'lab', 'consult', 'ward',
]);
export const WET: ReadonlySet<RoomKind> = new Set(['bathroom', 'ensuite', 'wc', 'toilets']);
type Unruled = 'corridor' | 'stair' | 'lift';
export type RuledKind = Exclude<RoomKind, Unruled>;

export interface RoomRule { targetM2: number; minM2: number; minDimM: number }

export interface DesignConfig {
  /** Front door on the entrance hall's side wall where it has one (a recipe knob, patterns.ts). */
  entrySide?: boolean;
  setbacksM: { front: number; side: number; rear: number };
  maxCoveragePct: number;
  /** Longest hall or lobby (1.6 m wide or more) in a home, m. */
  maxHouseHallM: number;
  /** While sized to a chosen area. */
  sizeScale?: number;
  /** How much longer a hall may be when a stair opens off it. */
  stairHallExtraM: number;
  maxHousePassageM: number;
  maxGalleryM: number;
  storeyHeightM: number;
  minCeilingM: number;
  slabM: number;
  wallM: { external: number; internal: number };
  rooms: Record<RuledKind, RoomRule>;
  corridorM: number;
  minCorridorM: number;
  /** So rooms are never strips. */
  minBandM: number;
  doorM: { entrance: number; internal: number; wet: number; external: number };
  minDoorM: number;
  doorHeightM: number;
  window: { heightM: number; sillM: number; wetWidthM: number; wetHeightM: number; wetSillM: number };
  minWindowPctOfFloor: number;
  /** `foldedM`: width of a stair folded back on itself (the hall meets it at one end only). */
  stair: { widthM: number; minRunM: number; minWidthM: number; foldedM: number };
  parking: { widthM: number; depthM: number };
  roof: { pitchDeg: number; overhangM: number; parapetM: number; /** Parapet that hides a concealed pitched roof. */ hiddenParapetM: number };
  /** Boys' quarters: a detached room and shower at the back. */
  outbuilding: { gapM: number; roomW: number; roomD: number; showerW: number };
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

export interface Plot { widthM: number; depthM: number }

export interface DesignBrief {
  /** Houses are designed room by room; the rest from their own programme. */
  type: BuildingType;
  /** Up to 10 for the tallest types (BUILDING_TYPES). */
  storeys: number;
  /** What sizes other buildings: flats or guest rooms per floor, seats… (0 for houses). */
  units: number;
  features: FeatureKey[];
  bedrooms: number;            // 1–6, including the master (per home or flat for terraces and flats)
  bathrooms: number;           // shared bathrooms, besides the master's ensuite
  ensuite: boolean;
  allEnsuite: boolean;
  kitchen: 'open' | 'closed';
  /** A kitchen behind its own walls: otherwise it and its store open to the living space beside it. */
  kitchenWalls?: boolean;
  study: boolean;
  guestWc: boolean;
  store: boolean;
  /** Cars to park (a home 20 at most, other buildings 500). */
  parking: number;
  /** Where the cars go (brief 5.9); omitted means Kọ́léNest decides. */
  parkingPosition?: ParkingPosition;
  style: 'modern' | 'classic' | 'tropical';
  roof: RoofKind;
  roofFinish: RoofFinish;
  /** 'auto' follows the style. */
  roofColour: RoofColour;
  /** Degrees, 10–45. */
  roofPitch: number;
  bq: boolean;
  counts?: RoomCounts;
  /** How many of the extra rooms stand in a garden building (set when the house is full). */
  garden?: number;
  site?: Rect;
  /** Rooms against their usual sizes (0.7–1.8): the same layout grown or shrunk (brief 5.8). */
  roomScale?: number;
  /** The floor area wanted, m² (a single number is about ±10% of it). */
  areaM2?: [number, number];
  /** The part of the land the building may stand on (brief 4.1): a boundary polygon, never its outline. Omitted: all of it. */
  region?: [number, number][];
}

export const DEFAULT_BRIEF: DesignBrief = {
  type: 'bungalow', storeys: 1, units: 0, features: [], bedrooms: 3, bathrooms: 1, ensuite: true, allEnsuite: false, kitchen: 'closed',
  study: false, guestWc: true, store: true,
  parking: 1, style: 'modern', roof: 'hip', roofFinish: 'aluminium', roofColour: 'auto', roofPitch: 25, bq: false,
};

/** Where a person's brief starts: every bedroom has its own toilet unless they say otherwise. */
export const STARTING_BRIEF: Partial<DesignBrief> = { allEnsuite: true };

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

export interface RoofFinishInfo {
  label: string; name: string; unit: 'm²' | 'piece'; m2PerPiece?: number; battenM: number; shop: { category?: string; q: string };
}
export const ROOF_FINISHES: Record<RoofFinish, RoofFinishInfo> = {
  aluminium: {
    label: 'Long-span aluminium', name: 'Long-span aluminium roofing sheets (0.55 mm)', unit: 'm²', battenM: 0.9,
    shop: { category: 'roofing', q: 'long span aluminium' },
  },
  'stone-coated': {
    label: 'Stone-coated steel tiles', name: 'Stone-coated steel roof tiles', unit: 'piece', m2PerPiece: 0.46, battenM: 0.37,
    shop: { category: 'roofing', q: 'stone coated' },
  },
  'concrete-tile': {
    label: 'Concrete tiles', name: 'Concrete roof tiles', unit: 'piece', m2PerPiece: 0.095, battenM: 0.34,
    shop: { category: 'roofing', q: 'roof tiles' },
  },
  'standing-seam': {
    label: 'Standing-seam metal', name: 'Standing-seam metal roofing', unit: 'm²', battenM: 0.9, shop: { category: 'roofing', q: 'standing seam' },
  },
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
export const STYLE_COLOUR: Record<DesignBrief['style'], Exclude<RoofColour, 'auto'>> = { modern: 'charcoal', classic: 'brick-red', tropical: 'forest-green' };

export function roofHex(b: Pick<DesignBrief, 'roofColour' | 'style'>): string {
  return (ROOF_COLOURS[b.roofColour as Exclude<RoofColour, 'auto'>] ?? ROOF_COLOURS[STYLE_COLOUR[b.style]]).hex;
}

export interface Rect { x: number; y: number; w: number; d: number }
export interface Room extends Rect {
  id: string; kind: RoomKind; name: string; storey: number; block: string;
  glazing?: Glazing;
}
export type Glazing = 'standard' | 'large' | 'full-height';

/** What makes a building more than boxes, each a plan rectangle on floor `storey`: a screen is a louvre panel, a feature wall cladding. */
export type ElementKind = 'porch' | 'veranda' | 'balcony' | 'canopy' | 'pergola' | 'screen' | 'feature-wall' | 'planter';
export type MaterialKey =
  | 'render-white' | 'render-cream' | 'render-sand' | 'render-grey' | 'render-charcoal'
  | 'stone' | 'brick' | 'timber' | 'concrete' | 'metal-dark' | 'tile-terracotta';
export interface ArchElement {
  id: string; kind: ElementKind; storey: number; x: number; y: number; w: number; d: number;
  /** Screens, feature walls, pergolas and planters (m); porches and verandas take the storey height. */
  heightM?: number;
  material?: MaterialKey;
  label?: string;
}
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

/** A rectangular mass: the house is one or more wings; an outbuilding (boys' quarters) a separate single-storey block. */
export interface Block extends Rect { id: string; name: string; kind: 'house' | 'outbuilding'; storeys: number; ridge: 'x' | 'y' }

export interface ArchitectReview {
  score: number;
  highlights: string[];
  considerations: string[];
  source: 'engine' | 'ai';
}

/** A wall run on a plan line: horizontal walls lie on y = at (from..to along x), vertical walls on x = at. */
export interface Wall { id: string; storey: number; dir: 'h' | 'v'; at: number; from: number; to: number; thickness: number; external: boolean }
export type PassageStyle = 'arch' | 'double' | 'open';
export interface Opening {
  id: string; storey: number; kind: 'door' | 'window'; dir: 'h' | 'v'; at: number; from: number; to: number;
  sillM: number; headM: number; external: boolean; roomId: string; label: string;
  /** Omitted for a single door or window. */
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
  typology: 'l-plan' | 'hub' | 'core' | 'wings' | 'row' | 'ai';
  blurb: string;
  edits: number;
  /** The whole house made larger by this factor (halls may be as much longer). */
  grown?: number;
  /** Not on right angles, or not on one level (`shape.ts`). */
  shape?: Shape;
  envelope: Rect;
  /** The house's bounding box (no outbuildings). */
  footprint: Rect;
  blocks: Block[];
  parking: Rect[];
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
  /** The AI architect's concept (else use conceptFor). */
  concept?: DesignConcept;
  planning?: DesignPlanning;
  elements: ArchElement[];
  finishes: BlockFinish[];
}

export interface DesignResult { designs: Design[]; notes: string[] }

export type Placed = Omit<Room, 'id'>;
