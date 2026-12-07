/**
 * Designs composed by an AI designer as blocks and rooms on the plot, turned into a full design by the engine's own
 * pipeline with a list of what is wrong. Deterministic: the browser rebuilds the same design from the saved layout.
 */
import { planningAnalysis } from './adjacency';
import { BUILDING_TYPES, isHouse } from './building';
import {
  DEFAULT_DESIGN_CONFIG, MATERIALS, ROOF_OPTIONS, assembleFromRooms, normaliseBrief, siteLimits,
  type ArchElement, type Block, type BlockFinish, type Design, type DesignBrief, type DesignConcept, type DesignConfig, type DesignPlanning, type ElementKind, type Glazing,
  type MaterialKey, type Plot, type RoofKind, type Room, type RoomKind,
} from './design';
import { failing, r2 } from './num';
import { lap } from './geom';
import { HOME_ROOMS, askedRooms } from './home-rooms';
import { reliefFor } from './institutional';

export interface AiLayoutBlock { id: string; name: string; x: number; y: number; w: number; d: number; storeys: number; outbuilding?: boolean }
export interface AiLayoutRoom { block: string; storey: number; kind: RoomKind; name: string; x: number; y: number; w: number; d: number; glazing?: Glazing }
export interface AiLayoutElement { kind: ElementKind; storey: number; x: number; y: number; w: number; d: number; heightM?: number; material?: MaterialKey; label?: string }
export interface AiLayout {
  /** The plan behind the geometry, written first. */
  planning?: DesignPlanning;
  name: string;
  idea: string;
  roof?: RoofKind;
  concept?: Omit<DesignConcept, 'source' | 'designId'>;
  blocks: AiLayoutBlock[];
  rooms: AiLayoutRoom[];
  elements?: AiLayoutElement[];
  finishes?: BlockFinish[];
}

export const ELEMENT_KINDS: ElementKind[] = ['porch', 'veranda', 'balcony', 'canopy', 'pergola', 'screen', 'feature-wall', 'planter'];
export const MATERIAL_KEYS = Object.keys(MATERIALS) as MaterialKey[];
const GLAZING: Glazing[] = ['standard', 'large', 'full-height'];

export const AI_ROOM_KINDS: RoomKind[] = [
  'living', 'dining', 'kitchen', 'living-kitchen', 'lounge', 'master', 'bedroom', 'study', 'bathroom', 'ensuite', 'wc', 'store', 'stair', 'corridor',
  'gym', 'gaming', 'cinema', 'laundry', 'prayer', 'lobby', 'lift', 'toilets', 'plant', 'office', 'open-office', 'meeting',
  'shop', 'flat', 'guest-room', 'restaurant', 'hall', 'stage', 'classroom', 'library', 'lab', 'consult', 'ward', 'warehouse', 'loading',
];

// 1 cm: cleans an AI's float noise without moving engine or Studio geometry (already on the centimetre) past a building line.
const snap = (n: number, step = 0.01) => Math.round(Number(n) / step) * step;
const isMaterial = (m: unknown): m is MaterialKey => MATERIAL_KEYS.includes(m as MaterialKey);
const within = (r: { x: number; y: number; w: number; d: number }, b: { x: number; y: number; w: number; d: number }) =>
  r.x >= b.x - 0.01 && r.y >= b.y - 0.01 && r.x + r.w <= b.x + b.w + 0.01 && r.y + r.d <= b.y + b.d + 0.01;
// Within 25 cm of a block edge means on it.
const onEdge = (v: number, e: number) => (Math.abs(v - e) <= 0.25 ? e : v);
const listOf = <T>(v: T[] | undefined) => (Array.isArray(v) ? v : []);
const cut = (v: unknown, n: number) => String(v).slice(0, n);

/** Tidies a layout: snapped coordinates, rooms nudged onto block edges, upper floors repeated in tall buildings. */
export function normaliseLayout(layout: AiLayout, briefIn: Partial<DesignBrief>): AiLayout {
  const brief = normaliseBrief(briefIn);
  const blocks = layout.blocks.map((b) => ({
    ...b, id: cut(b.id, 12), name: cut(b.name, 40),
    x: r2(snap(b.x)), y: r2(snap(b.y)), w: r2(snap(b.x + b.w) - snap(b.x)), d: r2(snap(b.y + b.d) - snap(b.y)), storeys: Math.max(1, Math.min(10, Math.round(b.storeys))),
  }));
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const rooms = layout.rooms
    .filter((r) => byId.has(String(r.block)) && AI_ROOM_KINDS.includes(r.kind))
    .map((r) => {
      const b = byId.get(String(r.block))!;
      const x = onEdge(snap(r.x), b.x), y = onEdge(snap(r.y), b.y), x2 = onEdge(snap(r.x + r.w), b.x + b.w), y2 = onEdge(snap(r.y + r.d), b.y + b.d);
      return { block: b.id, storey: Math.max(0, Math.round(r.storey)), kind: r.kind, name: cut(r.name, 40), x: r2(x), y: r2(y), w: r2(x2 - x), d: r2(y2 - y), ...(r.glazing && GLAZING.includes(r.glazing) ? { glazing: r.glazing } : {}) };
    })
    .filter((r) => r.w > 0.2 && r.d > 0.2);
  const elements = listOf(layout.elements)
    .filter((e) => e && ELEMENT_KINDS.includes(e.kind))
    .map((e) => ({
      kind: e.kind, storey: Math.max(0, Math.round(e.storey ?? 0)), x: r2(snap(e.x)), y: r2(snap(e.y)), w: r2(Math.max(0.1, snap(e.w))), d: r2(Math.max(0.1, snap(e.d))),
      ...(e.heightM ? { heightM: r2(Math.max(0.3, Math.min(40, e.heightM))) } : {}),
      ...(isMaterial(e.material) ? { material: e.material } : {}),
      ...(e.label ? { label: cut(e.label, 40) } : {}),
    }))
    .slice(0, 120);
  // Tall buildings: the AI draws the ground floor and one typical upper floor; the rest (and its balconies) repeat it.
  const top = Math.max(0, ...rooms.map((r) => r.storey));
  if (brief.storeys >= 4 && top >= 1 && top < brief.storeys - 1) {
    const typical = rooms.filter((r) => r.storey === 1), balconies = elements.filter((e) => e.storey === 1 && e.kind === 'balcony');
    for (let s = top + 1; s < brief.storeys; s++) rooms.push(...typical.map((r) => ({ ...r, storey: s, name: r.name.replace(/\b1(\d{2})\b/, `${s}$1`).replace(/(Flat|Ward|Shop|Classroom|Office suite) 1/, `$1 ${s}`) })));
    for (const b of blocks) if (typical.some((r) => r.block === b.id)) b.storeys = brief.storeys;
    for (let s = top + 1; s < brief.storeys; s++) elements.push(...balconies.map((e) => ({ ...e, storey: s })));
  }
  const finishes = listOf(layout.finishes)
    .filter((f) => f && byId.has(String(f.block)) && isMaterial(f.walls))
    .map((f) => ({ block: String(f.block), walls: f.walls, ...(isMaterial(f.base) ? { base: f.base } : {}), ...(isMaterial(f.accent) ? { accent: f.accent } : {}) }));
  const p = layout.planning;
  // Long answers are cut at the last full sentence, never mid-word.
  const clip = (v: unknown, n: number) => {
    const t = String(v ?? '').trim();
    if (t.length <= n) return t;
    const cut = t.slice(0, n); const end = cut.lastIndexOf('. ');
    return end > n * 0.5 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
  };
  const planning: DesignPlanning | undefined = p && typeof p === 'object' ? {
    zones: clip(p.zones, 900), arrival: clip(p.arrival, 700), relationships: listOf(p.relationships).map((x) => clip(x, 240)).slice(0, 8), flow: clip(p.flow, 900),
  } : undefined;
  return { ...(planning ? { planning } : {}), name: cut(layout.name, 60), idea: cut(layout.idea, 300), ...(layout.roof && Object.hasOwn(ROOF_OPTIONS, layout.roof) ? { roof: layout.roof } : {}), ...(layout.concept ? { concept: layout.concept } : {}), blocks, rooms, elements, finishes };
}

/** Area of a block's floor not covered by rooms, and area covered twice, from a 0.1 m raster. */
function coverage(b: AiLayoutBlock, rooms: AiLayoutRoom[]): { gapM2: number; overlapM2: number; gapAt: [number, number] | null } {
  const step = 0.1;
  const nx = Math.max(1, Math.round(b.w / step)); const ny = Math.max(1, Math.round(b.d / step));
  if (nx * ny > 400_000) return { gapM2: 0, overlapM2: 0, gapAt: null };
  const grid = new Uint8Array(nx * ny);
  // Edges to the millimetre first, so two rooms sharing an edge always land on the same raster line.
  const cell = (v: number) => Math.round(Math.round(v * 1000) / (step * 1000));
  for (const r of rooms) {
    const x0 = Math.max(0, cell(r.x - b.x)); const x1 = Math.min(nx, cell(r.x + r.w - b.x));
    const y0 = Math.max(0, cell(r.y - b.y)); const y1 = Math.min(ny, cell(r.y + r.d - b.y));
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) grid[j * nx + i] = Math.min(255, grid[j * nx + i]! + 1);
  }
  let gaps = 0; let over = 0; let gapAt: [number, number] | null = null;
  for (let k = 0; k < grid.length; k++) {
    if (grid[k] === 0) { gaps++; if (!gapAt) gapAt = [r2(b.x + (k % nx) * step), r2(b.y + Math.floor(k / nx) * step)]; }
    else if (grid[k]! > 1) over++;
  }
  return { gapM2: r2(gaps * step * step), overlapM2: r2(over * step * step), gapAt };
}

/** Features that need a room of the same kind. */
const NEEDS_ROOM: ReadonlySet<string> = new Set(['gym', 'gaming', 'cinema', 'laundry', 'prayer', 'restaurant', 'library', 'lab']);

/** The same building as a full BuildWise design, plus everything an architect would have to fix. */
export function designFromLayout(plot: Plot, briefIn: Partial<DesignBrief>, raw: AiLayout, id: string, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): { design: Design | null; problems: string[]; layout: AiLayout } {
  const layout = normaliseLayout(raw, briefIn);
  const brief = normaliseBrief({ ...briefIn, ...(layout.roof ? { roof: layout.roof } : {}) });
  const problems: string[] = [];
  const { envelope, forecourtY } = siteLimits(plot, brief, cfg);
  if (!layout.blocks.length || !layout.rooms.length) return { design: null, problems: ['The layout has no blocks or no rooms.'], layout };
  const els = layout.elements ?? [];
  for (const b of layout.blocks) {
    problems.push(...failing([
      [!within(b, envelope), `Block ${b.id} (${b.x}, ${b.y}, ${b.w} × ${b.d} m) is outside the buildable area x ${envelope.x}–${r2(envelope.x + envelope.w)}, y ${envelope.y}–${r2(envelope.y + envelope.d)}.`],
      [!b.outbuilding && !!brief.parking && b.y < forecourtY - 0.01, `Block ${b.id} starts at y ${b.y}; keep y ≥ ${forecourtY} so the parking in front fits.`],
    ]));
    for (let s = 0; s < b.storeys; s++) {
      const here = layout.rooms.filter((r) => r.block === b.id && r.storey === s);
      if (!here.length) { problems.push(`Block ${b.id} floor ${s} has no rooms: every floor of a block must be filled.`); continue; }
      const out = here.filter((r) => r.x < b.x - 0.01 || r.y < b.y - 0.01 || r.x + r.w > b.x + b.w + 0.01 || r.y + r.d > b.y + b.d + 0.01);
      // A loggia (a balcony inside the block on an upper floor, under the block's roof) counts as covered.
      const loggia = s === 0 ? [] : els.filter((e) => e.kind === 'balcony' && e.storey === s && within(e, b));
      const c = coverage(b, [...here, ...loggia.map((e) => ({ ...here[0]!, x: e.x, y: e.y, w: e.w, d: e.d }))]);
      problems.push(...failing([
        [!!out.length, `On block ${b.id} floor ${s}, these rooms stick out of the block: ${out.map((r) => r.name).join(', ')}.`],
        [c.gapM2 > 0.5, `Block ${b.id} floor ${s}: ${c.gapM2} m² is not covered by any room (first gap near x ${c.gapAt?.[0]}, y ${c.gapAt?.[1]}). Rooms and corridors must tile the block exactly.`],
        [c.overlapM2 > 0.3, `Block ${b.id} floor ${s}: rooms overlap by ${c.overlapM2} m².`],
      ]));
    }
    const above = layout.rooms.filter((r) => r.block === b.id && r.storey >= b.storeys);
    if (above.length) problems.push(`Block ${b.id} has ${b.storeys} storey(s) but rooms on floor ${above[0]!.storey}.`);
  }
  for (let i = 0; i < layout.blocks.length; i++) for (let j = i + 1; j < layout.blocks.length; j++) {
    const a = layout.blocks[i]!; const c = layout.blocks[j]!;
    if (lap(a.x, a.x + a.w, c.x, c.x + c.w) > 0.05 && lap(a.y, a.y + a.d, c.y, c.y + c.d) > 0.05) problems.push(`Blocks ${a.id} and ${c.id} overlap; blocks may touch but not overlap.`);
  }
  const count = (k: RoomKind[]) => layout.rooms.filter((r) => k.includes(r.kind)).length;
  const storeys = Math.max(0, ...layout.blocks.filter((b) => !b.outbuilding).map((b) => b.storeys));
  if (storeys !== brief.storeys) problems.push(`The main building has ${storeys} storey(s); the brief asks for ${brief.storeys}.`);
  if (isHouse(brief.type)) {
    const asked = askedRooms(brief);
    for (const kind of new Set(asked.map((x) => HOME_ROOMS[x.key].kind))) {
      const want = asked.filter((x) => HOME_ROOMS[x.key].kind === kind).map((x) => x.name.toLowerCase());
      if (count([kind]) < want.length) problems.push(`The brief asks for ${want.length === 1 ? `a ${want[0]}` : want.join(', ')}.`);
    }
    const beds = count(['master', 'bedroom']), ensuites = count(['ensuite']), baths = count(['bathroom']);
    problems.push(...failing([
      [brief.bq && !layout.blocks.some((b) => b.outbuilding), 'The brief asks for separate staff quarters.'],
      [beds < brief.bedrooms, `Only ${beds} bedrooms; the brief asks for ${brief.bedrooms} (one master).`],
      [brief.ensuite && !ensuites, 'The master bedroom needs its own ensuite (kind "ensuite", entered from the master bedroom).'],
      [brief.allEnsuite && ensuites < beds, 'Every bedroom needs its own ensuite (kind "ensuite", entered from that bedroom).'],
      // A bedroom's own bathroom stands in for a shared one.
      [baths + Math.max(0, ensuites - 1) < brief.bathrooms, `Only ${baths} shared bathroom(s); the brief asks for ${brief.bathrooms} besides the ensuite.`],
    ]));
  }
  const uk = ({ apartments: 'flat', hotel: 'guest-room', school: 'classroom', shops: 'shop' } as Partial<Record<string, RoomKind>>)[brief.type];
  if (uk && BUILDING_TYPES[brief.type].units?.perFloor) {
    const want = Math.max(1, Math.round(brief.units * Math.max(1, brief.storeys - (brief.type === 'hotel' ? 0.5 : 0)) * 0.8));
    if (count([uk]) < want) problems.push(`Only ${count([uk])} ${uk}s in the whole building; the brief asks for about ${brief.units} per floor.`);
  }
  for (const f of brief.features) if (NEEDS_ROOM.has(f) && !count([f as RoomKind])) problems.push(`The brief asks for a ${f} room.`);

  const blocks: Block[] = layout.blocks.map(({ id, name, outbuilding, storeys, x, y, w, d }) => ({ id, name, kind: outbuilding ? 'outbuilding' : 'house', storeys, x, y, w, d, ridge: w >= d ? 'x' : 'y' }));
  if (!blocks.some((b) => b.kind === 'house')) return { design: null, problems: [...problems, 'There is no main building (every block is marked as an outbuilding).'], layout };
  const rooms: Room[] = layout.rooms.map(({ kind, name, storey, block, x, y, w, d, glazing }, i) => ({ id: `r${i + 1}`, kind, name, storey, block, x, y, w, d, ...(glazing ? { glazing } : {}) }));
  const offPlot = els.filter((e) => e.x < -0.01 || e.y < -0.01 || e.x + e.w > plot.widthM + 0.01 || e.y + e.d > plot.depthM + 0.01);
  if (offPlot.length) problems.push(`These elements are off the plot: ${offPlot.map((e) => e.label ?? e.kind).join(', ')}.`);
  const elements: ArchElement[] = els.map((e, i) => ({ id: `e${i + 1}`, ...e }));
  const design = assembleFromRooms(plot, brief, blocks, rooms, { id, name: layout.name, blurb: layout.idea, elements, finishes: layout.finishes?.length ? layout.finishes : undefined }, cfg);
  // Long plain walls get bays of cladding and louvres, as the engine's own do.
  design.elements = [...design.elements, ...reliefFor(design, design.finishes[0]?.accent ?? 'timber').map((e, i) => ({ id: `bay${i + 1}`, ...e }))];
  // Failing checks, and the planning mistakes an architect would never sign off (a toilet beside the kitchen).
  for (const c of design.checks.filter((x) => x.status === 'fail' || (x.code === 'hygiene' && x.status !== 'pass'))) problems.push(`${c.label}: ${c.detail}`);
  // Rooms that work against each other (a kitchen or a cinema against a bedroom), beyond the hygiene rule above.
  for (const r of planningAnalysis(rooms).bad.filter((x) => x.score <= -2 && x.score > -4).slice(0, 4)) problems.push(`Planning: ${r.a} shares a wall with ${r.b}; ${r.why}. Rearrange so they are apart.`);
  if (layout.planning) design.planning = layout.planning;
  if (layout.concept) design.concept = { ...layout.concept, designId: id, source: 'ai' };
  return { design, problems, layout };
}

/** The JSON schema the AI designer answers in (Gemini / OpenAPI-style subset: types, enum, min/max, required). */
export function aiLayoutSchema(maxOptions = 2) {
  const num = { type: 'number' }, str = { type: 'string' }, floor = { type: 'integer', minimum: 0, maximum: 9 }, en = (e: string[]) => ({ type: 'string', enum: e }), mat = en(MATERIAL_KEYS);
  const obj = (properties: object, required: string[]) => ({ type: 'object', properties, required });
  return obj({
    options: {
      type: 'array', minItems: 1, maxItems: maxOptions,
      items: obj({
        planning: {
          type: 'object',
          description: 'Write this FIRST, before any geometry: the plan the geometry must follow.',
          properties: {
            zones: { ...str, description: 'Public, private and service zones: where each sits on the plot and why (sun, street, garden, noise).' },
            arrival: { ...str, description: 'The arrival sequence: street, gate, parking, porch, entrance hall, first view inside.' },
            relationships: { type: 'array', items: str, minItems: 3, maxItems: 8, description: 'The key room relationships you designed for, each "A beside B because ..." or "A away from B because ...".' },
            flow: { ...str, description: 'How a day flows through it: shopping in to the kitchen, guests to the living room and guest WC without passing bedrooms, family to bedrooms.' },
          },
          required: ['zones', 'arrival', 'relationships', 'flow'],
        },
        name: { ...str, description: 'Short name of the layout idea, e.g. "Courtyard plan".' },
        idea: { ...str, description: 'One sentence on the layout idea.' },
        roof: en(Object.keys(ROOF_OPTIONS)),
        concept: obj({
          title: { ...str, description: 'An evocative name for the design, under 6 words, no personal names.' },
          story: { ...str, description: 'Two or three sentences, second person, on living in or using it.' },
          moves: { type: 'array', items: str, minItems: 2, maxItems: 4 },
          palette: obj({ walls: str, accents: str, roof: str }, ['walls', 'accents', 'roof']),
        }, ['title', 'story', 'moves', 'palette']),
        blocks: {
          type: 'array', minItems: 1, maxItems: 6,
          items: obj({ id: str, name: str, x: num, y: num, w: num, d: num, storeys: { type: 'integer', minimum: 1, maximum: 10 }, outbuilding: { type: 'boolean' } }, ['id', 'name', 'x', 'y', 'w', 'd', 'storeys']),
        },
        rooms: {
          type: 'array', minItems: 1,
          items: obj({ block: str, storey: floor, kind: en(AI_ROOM_KINDS), name: str, x: num, y: num, w: num, d: num, glazing: en(GLAZING) }, ['block', 'storey', 'kind', 'name', 'x', 'y', 'w', 'd']),
        },
        elements: {
          type: 'array', maxItems: 60,
          items: obj({ kind: en(ELEMENT_KINDS), storey: floor, x: num, y: num, w: num, d: num, heightM: num, material: mat, label: str }, ['kind', 'storey', 'x', 'y', 'w', 'd']),
        },
        finishes: { type: 'array', items: obj({ block: str, walls: mat, base: mat, accent: mat }, ['block', 'walls']) },
      }, ['planning', 'name', 'idea', 'roof', 'concept', 'blocks', 'rooms', 'elements', 'finishes']),
    },
  }, ['options']);
}

/** Everything the designer needs to know about the site and the brief, as compact numbers (no personal data). */
export function designerBrief(plot: Plot, briefIn: Partial<DesignBrief>, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG) {
  const brief = normaliseBrief(briefIn), info = BUILDING_TYPES[brief.type], house = isHouse(brief.type);
  const { envelope, forecourtY } = siteLimits(plot, brief, cfg);
  return {
    buildingType: info.label,
    storeys: brief.storeys,
    ...(info.units ? { size: `${brief.units} ${info.units.short}` } : {}),
    ...(info.bedrooms ? { bedrooms: `${brief.bedrooms}${info.bedrooms.label === 'Bedrooms' ? '' : ` (${info.bedrooms.label.toLowerCase()})`}` } : {}),
    features: brief.features,
    style: brief.style,
    roofPreference: brief.roof,
    plot: { widthM: plot.widthM, depthM: plot.depthM, streetSide: 'y = 0 (the front boundary); x runs along the street from the left boundary' },
    buildableArea: { x: envelope.x, y: envelope.y, w: r2(envelope.w), d: r2(envelope.d), note: 'every block must sit inside this rectangle (the setbacks)' },
    keepClearForParkingUntilY: brief.parking ? forecourtY : envelope.y,
    parkingSpaces: brief.parking,
    maxSiteCoveragePct: cfg.maxCoveragePct,
    maxFootprintM2: r2((plot.widthM * plot.depthM * cfg.maxCoveragePct) / 100),
    storeyHeightM: house ? cfg.storeyHeightM : info.storeyHeightM,
    ...(house ? { houseOptions: { sharedBathrooms: brief.bathrooms, masterEnsuite: brief.ensuite, everyBedroomEnsuite: brief.allEnsuite, kitchen: brief.kitchenWalls ? 'behind its own walls' : brief.kitchen === 'open' ? 'one room with living and dining' : 'its own room sharing a wall of 1.2 m or more with the dining or living room (that wall is left out), its store beside it (no wall between)', wardrobes: 'every bedroom: its own wardrobe', study: brief.study, guestWc: brief.guestWc, store: brief.store, boysQuarters: brief.bq } } : {}),
  };
}

/** Any design (BuildWise's, an AI's or one edited by hand) as an editable layout for the Design Studio. */
export function layoutFromDesign(d: Design): AiLayout {
  const c = d.concept;
  return {
    ...(d.planning ? { planning: d.planning } : {}),
    name: d.name,
    idea: d.blurb,
    roof: d.roof.kind,
    ...(c ? { concept: { title: c.title, story: c.story, moves: c.moves, palette: c.palette } } : {}),
    blocks: d.blocks.map(({ id, name, x, y, w, d, storeys, kind }) => ({ id, name, x, y, w, d, storeys, ...(kind === 'outbuilding' ? { outbuilding: true } : {}) })),
    rooms: d.rooms.map(({ block, storey, kind, name, x, y, w, d, glazing }) => ({ block, storey, kind, name, x, y, w, d, ...(glazing ? { glazing } : {}) })),
    elements: d.elements.map(({ id: _id, ...e }) => e),
    finishes: d.finishes,
  };
}
