/**
 * The design engine's vocabulary: room kinds, the rule values (`DesignConfig`, from the market pack), the brief, roof
 * choices, and the shapes a design is made of (blocks, rooms, walls, openings, elements). Units are metres.
 */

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
  type: 'bungalow', storeys: 1, units: 0, features: [], bedrooms: 3, bathrooms: 1, ensuite: true, allEnsuite: false, kitchen: 'closed',
  study: false, guestWc: true, store: true,
  parking: 1, style: 'modern', roof: 'hip', roofFinish: 'aluminium', roofColour: 'auto', roofPitch: 25, bq: false,
};

/** Where a person's brief starts: every bedroom has its own toilet unless they say otherwise (its wardrobe comes with the room). */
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

/** The roof colour to draw: the chosen one, or the style's. */
export function roofHex(b: Pick<DesignBrief, 'roofColour' | 'style'>): string {
  const chosen = b.roofColour as Exclude<RoofColour, 'auto'>;
  return ROOF_COLOURS[b.roofColour === 'auto' || !ROOF_COLOURS[chosen] ? STYLE_COLOUR[b.style] : chosen].hex;
}

export interface Rect { x: number; y: number; w: number; d: number }
export interface Room extends Rect {
  id: string; kind: RoomKind; name: string; storey: number; /** The block (wing or outbuilding) it is in. */ block: string;
  /** How generously it is glazed: standard windows, large windows, or floor-to-ceiling glass to a garden or view. */
  glazing?: Glazing;
}
export type Glazing = 'standard' | 'large' | 'full-height';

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

export type Placed = Omit<Room, 'id'>;
