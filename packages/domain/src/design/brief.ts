/** Plot sizes and briefs: parsing, validation and normalising what a person (or an older saved brief) asked for. */

import { BUILDING_TYPES, FEATURES, isBuildingType, isHouse, type BuildingType, type BuildingTypeInfo, type FeatureKey } from '../building';
import { cleanCounts } from '../home-rooms';
import { round } from '../num';
import { PARKING_POSITIONS } from '../parking';
import { DEFAULT_BRIEF, ROOF_COLOURS, ROOF_FINISHES, ROOF_OPTIONS, type DesignBrief, type Plot, type Rect } from './types';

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

function clampInt(n: unknown, lo: number, hi: number) { const v = Math.round(Number(n)); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo; }
