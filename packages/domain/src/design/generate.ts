/** The generator: every plan tried for a brief, the passing ones ranked, and fallbacks when nothing fits. */

import { FEATURES, isHouse } from '../building';
import { houseBlocks } from '../geom';
import { gardenRooms, outdoorSteps } from '../home-rooms';
import { courtPlan } from '../wings';
import { lPlan, layout, twinPlan, typeVariants } from './banded';
import { normaliseBrief, typeOf, validPlot } from './brief';
import { ENTRY_COURT_VARIANT, HOSTING_VARIANT, HUB_VARIANTS, hubPlan } from './hub';
import { narrowPlan } from './narrow';
import { homeItem, programme, type Item } from './programme';
import { sizedConfig } from './site';
import { DEFAULT_DESIGN_CONFIG, type Design, type DesignBrief, type DesignConfig, type DesignResult, type Plot } from './types';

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
  // Larger buildings too big for the plot get the most that fits: without extras, then fewer units, then no parking.
  const info = typeOf(brief);
  if (!designs.length && !isHouse(brief.type)) {
    const asked = brief;
    const unitSteps = [asked.units];
    const U = info.units;
    // Large counts drop by about 15% a time.
    for (let u = asked.units; U && u > U.min;) {
      u = Math.max(U.min, U.max <= 24 ? u - U.step : Math.min(u - U.step, Math.floor((u * 0.85) / U.step) * U.step));
      unitSteps.push(u);
    }
    search: for (const parking of [...new Set([asked.parking, 0])]) {
      for (const features of asked.features.length ? [asked.features, []] : [asked.features]) {
        // Flats (apartments, or over shops) may also come smaller, once fewer units are not enough.
        const flatted = (asked.type === 'apartments' || (asked.type === 'mixed-use' && !asked.features.includes('upper-offices')))
          && asked.bedrooms > 1;
        const bedSteps = flatted ? Array.from({ length: asked.bedrooms }, (_, i) => asked.bedrooms - i) : [asked.bedrooms];
        for (const bedrooms of bedSteps) for (const units of unitSteps) {
          if (units === asked.units && features === asked.features && parking === asked.parking && bedrooms === asked.bedrooms) continue;
          const tryBrief = normaliseBrief({ ...asked, units, features, parking, bedrooms });
          const found = tryAll(plot, tryBrief, cfg);
          if (!found.length) continue;
          const limits = 'do not fit this plot within the setbacks and coverage limit, so these designs have';
          if (features !== asked.features) {
            notes.push(`To fit this plot, these designs leave out: ${asked.features.map((f) => FEATURES[f].label.toLowerCase()).join(', ')}.`);
          }
          if (bedrooms !== asked.bedrooms) notes.push(`Flats of ${asked.bedrooms} bedrooms ${limits} ${bedrooms}-bedroom flats.`);
          if (units !== asked.units && U) notes.push(`${asked.units} ${U.short} ${limits} ${units}.`);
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

/** Every passing design for this brief and plot, best first (the gallery). */
export function candidateDesigns(plot: Plot, briefIn: Partial<DesignBrief>, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): Design[] {
  return validPlot(plot) ? tryAll(plot, normaliseBrief(briefIn), cfg, Infinity, true) : [];
}

/** True when the rooms at their smallest already cover more of the land than may be covered. */
export function tooMuch(plot: Plot, brief: DesignBrief, cfg: DesignConfig): boolean {
  if (!isHouse(brief.type)) return false;
  const least = (i: Item) => (i.fixedW ? 0 : i.min) + (i.withEnsuite ? cfg.rooms.ensuite.minM2 : 0);
  const floor = Math.max(...programme(cfg, brief).map((f) => [...f.front, ...f.rear].reduce((s, i) => s + least(i), 0)));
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
    : [
      ...typeVariants(brief.type).map((v) => layout(plot, brief, cfg, v)), ...(['l', 'u'] as const).map((f) => courtPlan(plot, brief, cfg, f)),
      twinPlan(plot, brief, cfg, 'depth'), twinPlan(plot, brief, cfg, 'width'),
    ]);
  const full = tooMuch(plot, brief, base);
  // On chosen ground: rooms sized to fill it, then a little smaller while that does not fit.
  const candidates = full ? []
    : brief.site && isHouse(brief.type) ? [1, 0.85, 0.72, 0.6].flatMap((f) => at(sizedConfig(plot, brief, base, f)))
      : at(sizedConfig(plot, brief, base));
  const seen = new Set<string>();
  const out = candidates.filter((d): d is Design => {
    if (!d || d.checks.some((c) => c.status === 'fail')) return false;
    const sig = `${d.typology}:${houseBlocks(d).map((b) => `${b.w.toFixed(1)}x${b.d.toFixed(1)}`).join('+')}`;
    return !seen.has(sig) && !!seen.add(sig);
  });
  // A full house: the rooms that mind it least move to a garden building, as few as it takes.
  if (!out.length && isHouse(brief.type) && !brief.garden && !brief.allEnsuite) {
    for (const k of outdoorSteps(brief).filter((k, i, all) => i % 2 === 1 || k === all.at(-1))) {
      const found = tryAll(plot, { ...brief, garden: k }, base, max, includeComparisonVariants);
      if (found.length) return found;
    }
  }
  // Ties go to the squarer (cheaper to build) house.
  const squareness = (d: Design) => Math.max(d.footprint.w, d.footprint.d) / Math.min(d.footprint.w, d.footprint.d);
  out.sort((p, q) => q.review.score - p.review.score || squareness(p) - squareness(q));
  // The best of each form first, then the next best.
  const varied = out.filter((d, i) => out.findIndex((x) => x.typology === d.typology) === i);
  const chosen = new Set([...varied, ...out].slice(0, max));
  return out.filter((d) => chosen.has(d));
}

export const CONCEPT_FORMS = ['entry-court', 'garden-wing', 'pavilion', 'compact', 'side-garden'] as const;
export const CONCEPT_EMPHASES = ['garden', 'privacy', 'host'] as const;
export type ConceptDirection = { form: (typeof CONCEPT_FORMS)[number]; emphasis: (typeof CONCEPT_EMPHASES)[number] };

/** Alternatives within a planning direction, keeping the programme. */
export function directionalCandidates(plot: Plot, briefIn: Partial<DesignBrief>, direction: ConceptDirection, cfg: DesignConfig): Design[] {
  if (!validPlot(plot)) return [];
  const brief = normaliseBrief(briefIn);
  if (!isHouse(brief.type)) return [];
  if (direction.form === 'side-garden') return [false, true].flatMap((mirror) => narrowPlan(plot, brief, cfg, mirror) ?? []);
  const base = direction.form === 'entry-court' ? ENTRY_COURT_VARIANT : HUB_VARIANTS[direction.form === 'garden-wing' ? 1 : direction.form === 'pavilion' ? 2 : 3]!;
  const widths = direction.emphasis === 'host' ? [5.7, 5.4, base.livingW] : [base.livingW, 4.5, 5.1];
  return [...new Set(widths)].flatMap((livingW, i) => {
    const design = hubPlan(plot, brief, cfg, { ...base, livingW, key: `${base.key}-guided-${i}`,
      ...(direction.emphasis === 'host' && brief.kitchen === 'closed' ? { diningW: 3.75, frontDepthM: 5.2 } : {}) });
    return design?.checks.every((check) => check.status !== 'fail') ? [design] : [];
  });
}
