/**
 * The engineering concept of a project: cooling and ventilation, circuits, pipes, drainage, fire and structure, and
 * where they meet (mep.ts, structure.ts), from the same design and choices as the planning calculators. Kept apart from
 * `planProject` so a page that only needs costs does not work it out.
 */
import type { Design } from './design';
import { coordinationChecks, drainagePlan, electricalPlan, firePlan, hvacPlan, plumbingPlan } from './mep';
import { DEFAULT_PLANNING_CONFIG, type CompassPoint, type PlanningConfig } from './planning';
import type { ProjectPlans, ProjectRecord } from './project';
import { structurePlan } from './structure';

export const COMPASS_POINTS: readonly CompassPoint[] = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
/** What is known of the site and the choices the engineering depends on (null: not known yet). */
export interface SiteFacts { frontFaces: CompassPoint | null; roofInsulation: boolean; electricCooking: boolean; /** Safe bearing pressure from a soil test, kPa. */ bearingKpa: number | null }

export function normaliseSite(s?: Partial<SiteFacts> | null): SiteFacts {
  const kpa = Number(s?.bearingKpa);
  return { frontFaces: COMPASS_POINTS.find((c) => c === s?.frontFaces) ?? null, roofInsulation: !!s?.roofInsulation, electricCooking: s?.electricCooking !== false, bearingKpa: Number.isFinite(kpa) && kpa >= 25 && kpa <= 1000 ? kpa : null };
}

/** `o` holds what-if overrides: airConditioning, kitchenAc, borehole, hotWater, frontFaces, roofInsulation, electricCooking, bearingKpa. */
export function engineeringPlans(design: Design, p: ProjectRecord, base: ProjectPlans, cfg: PlanningConfig = DEFAULT_PLANNING_CONFIG, o: Record<string, unknown> = {}) {
  const sys = p.systems; const site = normaliseSite({ ...sys.site, ...(o as Partial<SiteFacts>) });
  const bool = (k: string, d: boolean) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : d);
  const water = base.water; const occupants = water.result.people;
  const hvac = hvacPlan(design, { airConditioning: bool('airConditioning', sys.airConditioning), kitchenAc: bool('kitchenAc', sys.kitchenAc), roofInsulation: site.roofInsulation, frontFaces: site.frontFaces }, cfg);
  const plumbing = plumbingPlan(design, { occupants, hotWater: bool('hotWater', sys.hotWater), storageL: water.result.storageL }, cfg);
  const drainage = drainagePlan(design, { occupants, borehole: bool('borehole', sys.borehole) }, cfg);
  const electrical = electricalPlan(design, { hvac, water, plumbing, generatorKva: base.energy.result.generatorKva, electricCooking: site.electricCooking }, cfg);
  const fire = firePlan(design, cfg);
  const structure = structurePlan(design, { tankLitres: plumbing.result.tank.where === 'roof' ? plumbing.result.tank.highTankL : 0, ...(site.bearingKpa ? { bearingKpa: site.bearingKpa } : {}) }, cfg);
  const coordination = coordinationChecks(design, { hvac, electrical, plumbing, drainage, fire, structure }, cfg);
  return { hvac, electrical, plumbing, drainage, fire, structure, coordination };
}
export type EngineeringSet = ReturnType<typeof engineeringPlans>;
export const ENGINEERING_KEYS = ['hvac', 'electrical', 'plumbing', 'drainage', 'fire', 'structure'] as const;
export type EngineeringKey = (typeof ENGINEERING_KEYS)[number];

/** Each plan in one or two plain sentences: what the assistant says, and the opening line of each screen. */
export function engineeringSummary(e: EngineeringSet): Record<EngineeringKey, string> {
  const n = (x: number) => x.toLocaleString('en', { maximumFractionDigits: 1 });
  const h = e.hvac.result; const el = e.electrical.result; const p = e.plumbing.result; const d = e.drainage.result; const f = e.fire.result; const s = e.structure.result;
  const ok = f.floors.every((x) => x.ok);
  return {
    hvac: h.units.count ? `${h.system.label}: ${h.units.count} indoor unit${h.units.count === 1 ? '' : 's'} for about ${n(h.blockW / 1000)} kW of cooling at once (${n(h.wPerM2)} W/m² of cooled floor). ${h.system.why}` : `${h.system.label}. ${h.system.why}`,
    electrical: `About ${n(el.demandKw)} kW of demand at once on a ${el.supply.phases === 3 ? 'three' : 'single'}-phase supply: ${el.supply.breakerA} A with ${el.supply.cableMm2} mm² cable, ${el.circuits.length} circuit lines over ${el.boards.reduce((t, b) => t + b.qty, 0)} board${el.boards.reduce((t, b) => t + b.qty, 0) === 1 ? '' : 's'}.`,
    plumbing: `A peak of about ${n(p.peakLps)} litres a second through a ${p.pipes[0]?.mm ?? 25} mm main; ${p.booster ? `a ${n(p.booster.hp)} hp booster pump keeps pressure` : 'the tank gives enough pressure without a booster'}.`,
    drainage: `${d.stacks.length ? `${d.stacks.length} soil stack${d.stacks.length === 1 ? '' : 's'} of ${d.stacks[0]!.mm} mm` : 'Ground-floor drains'} to a ${d.drain.mm} mm drain falling 1:${Math.round(d.drain.fall)}; ${d.septic.treatmentPlant ? 'a treatment plant is advised for this many people' : `a septic tank of about ${n(d.septic.volumeL)} litres and ${n(d.septic.soakawayM2)} m² of soakaway`}; ${d.storm.downpipes} rainwater pipes of ${d.storm.downpipeMm} mm.`,
    fire: `About ${f.people} people: ${ok ? 'stairs, exits and walking distances pass the concept check' : `${f.floors.filter((x) => !x.ok).length} floor(s) need another stair, exit or a shorter way out`}. ${f.detectors.smoke} smoke and ${f.detectors.heat} heat detectors, ${f.extinguishers.water + f.extinguishers.co2} extinguisher${f.extinguishers.water + f.extinguishers.co2 === 1 ? '' : 's'}${f.hoseReels ? `, ${f.hoseReels} hose reels` : ''}.`,
    structure: `${s.system.replace(/\.$/, '')}. Longest span ${n(s.longestSpan.spanM)} m (${s.longestSpan.room}); ${s.slab.kind === 'none' ? 'no suspended slab' : `${s.slab.kind} slab of ${s.slab.thicknessMm} mm`}, columns about ${s.columns.sizeMm} mm, ${s.foundation.kind} foundation${s.foundation.widthM ? ` about ${n(s.foundation.widthM)} m wide` : ''}, if the soil carries ${s.foundation.bearingKpa} kPa.`,
  };
}
