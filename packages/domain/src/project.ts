/**
 * The project record: the building as a connected set of decisions, not a chat history. It keeps apart what the
 * person confirmed, what was assumed or estimated and what a professional must verify, records decisions and the
 * revisions each change affects, and checks the systems against each other. Pure, so the page and the AI see the same record.
 */
import type { Design, DesignBrief, Plot } from './design';
import { BUILDING_TYPES, FEATURES, isHouse } from './building';
import { DEFAULT_PREFERENCES, normalisePreferences, type Preferences } from './preferences';
import { DEFAULT_PLANNING_CONFIG, budgetPlan, coolingPlan, defaultLoads, energyPlan, waterPlan, type BudgetPlan, type EnergyPlan, type FinishBand, type Load, type PlanningConfig, type SolarOptions, type WaterPlan } from './planning';
import type { CoordinationCheck } from './mep';
import { normaliseSite, type SiteFacts } from './engineering';
import { HOME_ROOMS, type HomeRoomKey } from './home-rooms';

export type StageKey = 'understand' | 'constraints' | 'concept' | 'systems' | 'estimate' | 'refine';
export const STAGES: { key: StageKey; n: string; label: string; blurb: string }[] = ([
  ['understand', 'Understand', 'Who will live here, what you want, the land and the budget.'],
  ['constraints', 'Constraints', 'Site, setbacks, climate, access, budget and rules.'],
  ['concept', 'Concept', 'Building form, rooms and how they work together.'],
  ['systems', 'Systems', 'Cooling, water, power and optional solar, coordinated with the rooms.'],
  ['estimate', 'Estimate', 'Budget, materials, quantities and where to buy.'],
  ['refine', 'Refine', 'Decisions, open questions, conflicts and deliverables.'],
] as const).map(([key, label, blurb], i) => ({ key, n: `0${i + 1}`, label, blurb }));

export type FactStatus = 'confirmed' | 'assumed' | 'estimated' | 'recommended' | 'needs_verification';
export type DecisionStatus = 'suggested' | 'proposed' | 'confirmed' | 'rejected' | 'superseded' | 'pending_verification';
export type Author = 'you' | 'ai' | 'engine';

export interface ProjectFact { id: string; label: string; value: string; status: FactStatus; by: Author; stage: StageKey }
export interface ProjectDecision { id: string; topic: string; choice: string; status: DecisionStatus; by: Author; at: string; note?: string; affects: string[] }
export interface OpenQuestion { id: string; question: string; stage: StageKey; by: Author; at: string; resolved: boolean }
export interface Revision { at: string; summary: string; affects: string[] }

export interface ProjectRecord {
  version: 1;
  name: string;
  location: { country: string; state: string; city: string };
  occupants: { adults: number; children: number; elders: number; staff: number };
  lifestyle: string;
  /** Who it is for, how it should feel and what matters most (kept apart from the brief: see preferences.ts). */
  preferences: Preferences;
  budget: { amountMinor: number | null; includesLand: boolean; landCostMinor: number; finish: FinishBand; externalWorks: boolean; furniture: boolean };
  systems: { airConditioning: boolean; kitchenAc: boolean; borehole: boolean; hotWater: boolean; solar: SolarOptions; loads: Load[] | null; /** What the engineering concept needs to know about the site and choices. */ site: SiteFacts };
  /** Where each brief value came from: said or chosen by the person, or read by the AI from their words. */
  briefSource: Partial<Record<keyof DesignBrief, Author>>;
  /** Facts the AI proposed (assumptions, recommendations); the person can confirm or drop them. */
  notes: ProjectFact[];
  decisions: ProjectDecision[];
  questions: OpenQuestion[];
  revisions: Revision[];
}

export const DEFAULT_PROJECT: ProjectRecord = {
  version: 1, name: 'My home', location: { country: '', state: '', city: '' }, occupants: { adults: 2, children: 2, elders: 0, staff: 0 }, lifestyle: '', preferences: DEFAULT_PREFERENCES,
  budget: { amountMinor: null, includesLand: false, landCostMinor: 0, finish: 'standard', externalWorks: true, furniture: false },
  systems: { airConditioning: true, kitchenAc: false, borehole: true, hotWater: true, solar: { enabled: false, cover: 'most', autonomyDays: 1 }, loads: null, site: normaliseSite() },
  briefSource: {}, notes: [], decisions: [], questions: [], revisions: [],
};

const FINISHES = ['basic', 'standard', 'premium'] as const;
const COVERS = ['essential', 'most', 'all'] as const;
const oneOf = <T extends string>(xs: readonly T[], v: unknown, d: T) => xs.find((x) => x === v) ?? d;

export function normaliseProject(x: Partial<ProjectRecord> | null | undefined): ProjectRecord {
  const p = { ...DEFAULT_PROJECT, ...(x ?? {}) };
  const num = (v: unknown, d: number, lo = 0, hi = 1e15) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
  const text = (v: unknown, max: number) => String(v ?? '').slice(0, max);
  const list = <T>(v: T[], max: number) => (Array.isArray(v) ? v.slice(-max) : []);
  const { location: l, occupants: o, budget: b, systems: s } = p;
  return {
    version: 1,
    name: text(p.name || 'My home', 80),
    location: { country: text(l?.country, 60), state: text(l?.state, 60), city: text(l?.city, 60) },
    occupants: { adults: num(o?.adults, 2, 1, 20), children: num(o?.children, 0, 0, 20), elders: num(o?.elders, 0, 0, 10), staff: num(o?.staff, 0, 0, 10) },
    lifestyle: text(p.lifestyle, 600),
    preferences: normalisePreferences(p.preferences),
    budget: {
      amountMinor: b?.amountMinor == null ? null : num(b.amountMinor, 0), includesLand: !!b?.includesLand, landCostMinor: num(b?.landCostMinor, 0),
      finish: oneOf(FINISHES, b?.finish, 'standard'), externalWorks: b?.externalWorks !== false, furniture: !!b?.furniture,
    },
    systems: {
      airConditioning: s?.airConditioning !== false, kitchenAc: !!s?.kitchenAc, borehole: s?.borehole !== false, hotWater: s?.hotWater !== false,
      solar: { enabled: !!s?.solar?.enabled, cover: oneOf(COVERS, s?.solar?.cover, 'most'), autonomyDays: num(s?.solar?.autonomyDays, 1, 0.5, 3) },
      loads: Array.isArray(s?.loads) ? s.loads.slice(0, 80) : null,
      site: normaliseSite(s?.site),
    },
    briefSource: p.briefSource && typeof p.briefSource === 'object' ? p.briefSource : {},
    notes: list(p.notes, 60), decisions: list(p.decisions, 120), questions: list(p.questions, 60), revisions: list(p.revisions, 120),
  };
}

export const occupantCount = (p: ProjectRecord) => p.occupants.adults + p.occupants.children + p.occupants.elders + p.occupants.staff;

/** What a change to each part of the project touches, so a revision never forgets its consequences. */
export const IMPACTS: Record<string, string[]> = {
  plot: ['setbacks and coverage', 'layout options', 'parking and driveway', 'landscaping', 'cost'],
  bedrooms: ['floor area', 'structure (columns, beams, slabs)', 'roof', 'cooling loads', 'electrical points', 'plumbing', 'finishes', 'cost', 'energy demand'],
  storeys: ['structure and foundations', 'stair', 'roof', 'plumbing stacks', 'cooling loads', 'cost'],
  'room size': ['floor area', 'structure (column positions, beam spans, slab)', 'window placement', 'cooling load', 'electrical outlets', 'furniture layout', 'flooring and wall finishes', 'cost', 'energy demand'],
  layout: ['rooms and circulation', 'structure', 'roof', 'plumbing routes', 'cooling', 'cost', 'drawings'],
  roof: ['roof structure', 'roofing materials', 'gutters and drainage', 'heat gain and cooling', 'solar panel space', 'cost'],
  budget: ['finish level', 'scope and phasing', 'systems (solar, cooling)', 'contingency'],
  occupants: ['water demand and storage', 'septic tank', 'energy demand', 'room programme'],
  solar: ['battery space and ventilation', 'inverter and wiring', 'roof loading and layout', 'generator size', 'cost'],
  cooling: ['electrical demand', 'inverter and generator size', 'solar size', 'wall sleeves and drainage', 'cost'],
  water: ['pump power', 'tank stand structure', 'plumbing', 'energy demand', 'cost'],
  location: ['climate assumptions', 'cooling loads', 'solar yield', 'materials and prices', 'regulations'],
  finish: ['cost', 'materials', 'interior concept'],
};

export function impactOf(topic: string): string[] { return IMPACTS[topic] ?? ['related parts of the design', 'cost']; }

const nowIso = () => new Date().toISOString();
let seq = 0;
const newId = (p: string) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/**
 * Records a decision. A new confirmed choice on a topic supersedes the previous one and adds a revision with what
 * the change affects. AI proposals arrive as `proposed` and never become confirmed without the person.
 */
export function recordDecision(p: ProjectRecord, topic: string, choice: string, by: Author, status: DecisionStatus = by === 'you' ? 'confirmed' : 'proposed', note?: string): ProjectRecord {
  const current = p.decisions.find((d) => d.topic === topic && d.status === 'confirmed');
  const confirms = status === 'confirmed';
  if (current && current.choice === choice && confirms) return p;
  if (!confirms && p.decisions.some((d) => d.topic === topic && d.choice === choice && (d.status === 'proposed' || d.status === 'suggested'))) return p;
  const at = nowIso();
  const decisions = p.decisions.map((d) => (confirms && d.topic === topic && d.status === 'confirmed' ? { ...d, status: 'superseded' as const } : d));
  decisions.push({ id: newId('d'), topic, choice, status, by, at, note, affects: impactOf(topic) });
  const revisions = confirms && current ? [...p.revisions, { at, summary: `${topic}: ${current.choice} → ${choice}`, affects: impactOf(topic) }] : p.revisions;
  return { ...p, decisions, revisions };
}

/** The person confirms or rejects a proposal. */
export function settleDecision(p: ProjectRecord, id: string, to: 'confirmed' | 'rejected'): ProjectRecord {
  const d = p.decisions.find((x) => x.id === id);
  if (!d) return p;
  if (to === 'rejected') return { ...p, decisions: p.decisions.map((x) => (x.id === id ? { ...x, status: 'rejected' } : x)) };
  return recordDecision({ ...p, decisions: p.decisions.filter((x) => x.id !== id) }, d.topic, d.choice, 'you', 'confirmed', d.note);
}

export function addQuestion(p: ProjectRecord, question: string, stage: StageKey, by: Author): ProjectRecord {
  const q = question.trim();
  if (!q || p.questions.some((x) => !x.resolved && x.question.toLowerCase() === q.toLowerCase())) return p;
  return { ...p, questions: [...p.questions, { id: newId('q'), question: q.slice(0, 300), stage, by, at: nowIso(), resolved: false }] };
}

const BRIEF_LABELS: Record<keyof DesignBrief, string> = {
  type: 'Building type', units: 'Size', features: 'Extra rooms and services', storeys: 'Storeys', bedrooms: 'Bedrooms', bathrooms: 'Shared bathrooms', ensuite: 'Master ensuite', allEnsuite: 'Every bedroom ensuite', kitchen: 'Kitchen', kitchenWalls: 'Kitchen behind its own walls', study: 'Study', guestWc: 'Guest toilet',
  store: 'Store room', parking: 'Parking spaces', parkingPosition: 'Where the cars park', style: 'Style', roof: 'Roof form', roofFinish: 'Roof covering', roofColour: 'Roof colour', roofPitch: 'Roof pitch', bq: "Boys' quarters", site: 'Where the house stands', counts: 'How many of each', garden: 'Rooms in the garden building', roomScale: 'Room sizes', areaM2: 'Floor area wanted', region: 'Where on the land it may go',
};
const HOUSE_ONLY = new Set<keyof DesignBrief>(['bathrooms', 'ensuite', 'allEnsuite', 'kitchen', 'study', 'guestWc', 'store', 'bq']);

/** Everything known about the project, each with where it came from. */
export function projectFacts(p: ProjectRecord, plot: Plot | null, brief: DesignBrief, design: Design | null): ProjectFact[] {
  const out: ProjectFact[] = [];
  const f = (id: string, label: string, value: string, status: FactStatus, by: Author, stage: StageKey) => out.push({ id, label, value, status, by, stage });
  const { location: l, occupants: o, budget } = p;
  const loc = [l.city, l.state, l.country].filter(Boolean).join(', ');
  f('location', 'Location', loc || 'Not given: a hot, humid West African climate is assumed', l.city || l.state ? 'confirmed' : 'assumed', l.city ? 'you' : 'engine', 'understand');
  const plotKnown = plot && !p.preferences.plotUnknown;
  f('plot', 'Plot', p.preferences.plotUnknown ? 'Example plot used for the concept; actual dimensions are unknown' : plot ? `${plot.widthM} × ${plot.depthM} m (${Math.round(plot.widthM * plot.depthM)} m²)` : 'Not given', plotKnown ? 'confirmed' : 'assumed', plotKnown ? 'you' : 'engine', 'understand');
  f('occupants', 'Household', `${occupantCount(p)} people (${o.adults} adults, ${o.children} children${o.elders ? `, ${o.elders} elders` : ''}${o.staff ? `, ${o.staff} staff` : ''})`, p.decisions.some((d) => d.topic === 'occupants' && d.status === 'confirmed') ? 'confirmed' : 'assumed', 'you', 'understand');
  f('budget', 'Budget', budget.amountMinor === null ? 'Not given yet' : `${Math.round(budget.amountMinor / 100).toLocaleString('en')}${budget.includesLand ? ' including land' : ''}`, budget.amountMinor === null ? 'assumed' : 'confirmed', 'you', 'understand');
  const info = BUILDING_TYPES[brief.type] ?? BUILDING_TYPES.bungalow;
  const house = isHouse(brief.type);
  for (const k of Object.keys(BRIEF_LABELS) as (keyof DesignBrief)[]) {
    if ((!house && HOUSE_ONLY.has(k)) || (k === 'units' && !info.units) || (k === 'bedrooms' && !info.bedrooms) || ((k === 'site' || k === 'counts' || k === 'garden') && !brief[k])) continue;
    const v = brief[k];
    const value = k === 'type' ? info.label
      : k === 'units' ? `${v} ${info.units!.short}`
      : k === 'bedrooms' ? `${v}${info.bedrooms && info.bedrooms.label !== 'Bedrooms' ? ` (${info.bedrooms.label.toLowerCase()})` : ''}`
      : k === 'features' ? (brief.features.length ? brief.features.map((x) => FEATURES[x].label).join(', ') : 'None')
      : k === 'site' ? `${brief.site!.w} × ${brief.site!.d} m, ${brief.site!.y} m back from the street and ${brief.site!.x} m from the left`
      : k === 'counts' ? Object.entries(brief.counts!).map(([r, n]) => `${n} × ${HOME_ROOMS[r as HomeRoomKey].label.toLowerCase()}`).join(', ')
      : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);
    const src = p.briefSource[k];
    f(`brief-${k}`, BRIEF_LABELS[k], value, src ? 'confirmed' : 'assumed', src ?? 'engine', k.startsWith('roof') || k === 'style' ? 'concept' : 'understand');
  }
  f('setbacks', 'Setbacks and coverage limit', 'Proposed market values until the local planning office confirms them', 'needs_verification', 'engine', 'constraints');
  f('soil', 'Soil and foundations', 'Unknown: needs a soil investigation', 'needs_verification', 'engine', 'constraints');
  if (design) f('design', 'Design', `${design.name}, ${design.metrics.grossFloorM2} m² gross floor, ${design.metrics.coveragePct}% site coverage${design.edits ? `, ${design.edits} of your edits` : ''}`, 'estimated', 'engine', 'concept');
  out.push(...p.notes);
  return out;
}

export interface StageStatus { key: StageKey; done: boolean; next: string }

export function stageProgress(p: ProjectRecord, plot: Plot | null, design: Design | null, plans: { budget?: BudgetPlan | null }): StageStatus[] {
  const confirmed = (t: string) => p.decisions.some((d) => d.topic === t && d.status === 'confirmed');
  const located = !!(p.location.city || p.location.state);
  const stages: StageStatus[] = [
    { key: 'understand', done: !!plot && Object.keys(p.briefSource).length > 0, next: !plot ? 'Give the plot size.' : 'Describe the home you want.' },
    { key: 'constraints', done: located && p.budget.amountMinor !== null, next: !located ? 'Say where the plot is.' : 'Set a budget.' },
    { key: 'concept', done: !!design && confirmed('layout'), next: 'Choose a design and confirm it.' },
    { key: 'systems', done: confirmed('cooling') && confirmed('water') && confirmed('solar'), next: 'Confirm cooling, water and power.' },
    { key: 'estimate', done: !!plans.budget && p.budget.amountMinor !== null, next: 'Review the budget and materials.' },
  ];
  // Refining is only finished once every earlier stage is, with nothing left open.
  const settled = p.questions.every((q) => q.resolved) && !p.decisions.some((d) => d.status === 'proposed');
  stages.push({ key: 'refine', done: settled && stages.every((x) => x.done), next: settled ? 'Finish the earlier stages first.' : 'Settle open questions and proposals.' });
  return stages;
}

export interface ProjectIssue { level: 'info' | 'warn' | 'conflict'; text: string; stage: StageKey }

/** Coordination checks across the systems, the design and the budget. */
export function projectChecks(p: ProjectRecord, design: Design | null, plans: { cooling?: ReturnType<typeof coolingPlan> | null; water?: WaterPlan | null; energy?: EnergyPlan | null; budget?: BudgetPlan | null; coordination?: CoordinationCheck[] | null }): ProjectIssue[] {
  const out: ProjectIssue[] = [];
  const add = (level: ProjectIssue['level'], text: string, stage: StageKey) => out.push({ level, text, stage });
  if (!p.location.city && !p.location.state) add('info', 'Location not given: climate, prices and rules are assumed for a hot, humid West African city.', 'constraints');
  if (design) for (const c of design.checks.filter((x) => x.status !== 'pass')) add(c.status === 'fail' ? 'conflict' : 'warn', `${c.label}: ${c.detail}`, 'concept');
  const solar = plans.energy?.result.solar;
  if (solar && plans.cooling && plans.cooling.result.inputKw > solar.inverterKw && p.systems.solar.cover === 'all') add('conflict', `The air conditioners draw ${plans.cooling.result.inputKw} kW together, more than the ${solar.inverterKw} kW inverter: limit which run together or take ACs off solar.`, 'systems');
  if (solar && design && solar.panels * 2.6 > design.metrics.footprintM2 * 0.6) add('warn', `${solar.panels} panels need about ${Math.round(solar.panels * 2.6)} m² of roof; check the roof faces that get sun, or mount some on a carport.`, 'systems');
  if (solar && design?.roof.kind === 'butterfly') add('info', 'A butterfly roof suits panels on the outer slopes only; plan their tilt and the valley gutter together.', 'systems');
  const w = plans.water?.result;
  if (w && w.storageL > 3000 && design?.roof.kind !== 'flat') add('info', `${w.storageL} L of storage needs an engineered tank stand or a ground tank with a booster pump.`, 'systems');
  // What the engineering concept needs the person or the architect to act on (the rest stays in its own list).
  for (const c of plans.coordination?.filter((x) => x.level === 'action') ?? []) add('warn', `${c.topic}: ${c.text}`, 'systems');
  const b = plans.budget?.result;
  if (b && b.gapMinor !== null && b.gapMinor > 0) add('conflict', `The estimate is over budget by about ${Math.round(b.gapMinor / 100).toLocaleString('en')}; see the options to close the gap.`, 'estimate');
  if (p.budget.amountMinor === null) add('info', 'No budget given yet, so the design cannot be checked against what you can spend.', 'understand');
  for (const d of p.decisions.filter((x) => x.status === 'proposed')) add('info', `Waiting for you: ${d.topic} → ${d.choice}`, 'refine');
  return out;
}

const verify = (item: string, professional: string, why: string) => ({ item, professional, why });

/** What a qualified professional must verify before building, and why. */
export function verificationRegister(p: ProjectRecord, design: Design | null): { item: string; professional: string; why: string }[] {
  const out = [
    verify('Structure: columns, beams, slabs and reinforcement', 'Structural engineer', 'Concept designs are not structural calculations.'),
    verify('Foundations and soil', 'Geotechnical engineer (soil test)', 'Foundation type and depth depend on the soil.'),
    verify('Stamped drawings and the building permit', 'Registered architect', 'Permits need drawings from a registered professional.'),
    verify('Setbacks, coverage and approvals', 'Local planning office', 'Rule values here are proposed, not confirmed for your area.'),
    verify('Electrical installation and protection', 'Licensed electrician / electrical engineer', 'Cable sizes, protection and earthing must meet the wiring regulations.'),
    verify('Plumbing, drainage and septic tank', 'Plumbing or public health engineer', 'Pipe sizes, falls and septic sizing depend on the site.'),
  ];
  if (p.systems.solar.enabled) out.push(verify('Solar, battery and inverter', 'Qualified solar installer', 'DC protection, battery safety and ventilation must be designed for your equipment.'));
  if (p.systems.airConditioning) out.push(verify('Air-conditioning sizes', 'HVAC engineer or installer', 'Loads here are rules of thumb.'));
  if (p.systems.borehole) out.push(verify('Borehole depth, yield and water quality', 'Licensed driller and water lab', 'Depth and treatment depend on the ground water.'));
  if (design && design.storeys > 1) out.push(verify('Stair and fire escape', 'Architect and fire officer', 'Escape routes for upper floors must be checked.'));
  return out;
}

/**
 * How many people the water plan sizes for: the household for houses; otherwise residents or an equivalent from
 * the design's rooms (a worker or pupil uses far less water than a resident).
 */
export function buildingOccupants(design: Design, p: ProjectRecord): number {
  if (isHouse(design.brief.type)) return occupantCount(p);
  const n = (k: string) => design.rooms.filter((r) => r.kind === k).length;
  const { bedrooms: beds, units } = design.brief;
  const gfa = design.metrics.grossFloorM2;
  const per: Record<string, number> = {
    terrace: n('living-kitchen') * (beds + 1),
    apartments: n('flat') * (beds + 1),
    'mixed-use': n('flat') * (beds + 1) + Math.round((n('shop') * 3 + n('open-office') * 9) * 0.4),
    shops: Math.round(n('shop') * 3 * 0.4),
    office: Math.round((gfa / 10) * 0.4),
    warehouse: Math.round((gfa / 40) * 0.4),
    hotel: Math.round(n('guest-room') * 2 * 1.2) + 4,
    'event-hall': Math.round(units * 0.1),
    school: Math.round(n('classroom') * 35 * 0.25),
    clinic: Math.round(gfa / 10 * 0.6),
    worship: Math.round(units * 0.1),
  };
  return Math.max(2, per[design.brief.type] ?? Math.round(gfa / 30));
}

/**
 * Cooling, water, energy and budget for a design and project, the same in the browser and on the server. `o` holds
 * what-if overrides (occupants, airConditioning, kitchenAc, borehole, hotWater, storageDays, solar, solarCover,
 * autonomyDays, budget in whole currency units, finish, furniture) that leave the project unchanged.
 */
export function planProject(design: Design, p: ProjectRecord, cfg: PlanningConfig = DEFAULT_PLANNING_CONFIG, o: Record<string, unknown> = {}) {
  const { systems: sys, budget: b } = p;
  const bool = (k: string, d: boolean) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : d);
  const num = (k: string, d: number) => (o[k] != null && Number.isFinite(Number(o[k])) ? Number(o[k]) : d);
  const cooling = coolingPlan(design, { airConditioning: bool('airConditioning', sys.airConditioning), kitchenAc: bool('kitchenAc', sys.kitchenAc) }, cfg);
  const water = waterPlan(design, { occupants: num('occupants', buildingOccupants(design, p)), borehole: bool('borehole', sys.borehole), hotWater: bool('hotWater', sys.hotWater), storageDays: num('storageDays', cfg.water.storageDays) }, cfg);
  const solar = { enabled: bool('solar', sys.solar.enabled), cover: oneOf(COVERS, o.solarCover, sys.solar.cover), autonomyDays: num('autonomyDays', sys.solar.autonomyDays) };
  const loads = sys.loads ?? defaultLoads(design, cooling, water);
  const energy = energyPlan(loads, solar, cfg);
  const budget = budgetPlan(design, {
    budgetMinor: o.budget !== undefined ? Math.round(num('budget', 0) * 100) : b.amountMinor,
    landIncluded: b.includesLand, landCostMinor: b.landCostMinor, finish: oneOf(FINISHES, o.finish, b.finish), externalWorks: b.externalWorks, furniture: bool('furniture', b.furniture),
  }, { cooling: cooling.result.acUnits ? cooling : null, water, energy: solar.enabled ? energy : null }, cfg);
  return { cooling, water, energy, budget, loads };
}
export type ProjectPlans = ReturnType<typeof planProject>;
