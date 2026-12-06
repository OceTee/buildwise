/** The idea behind a design (the engine's concept, or the AI architect's), and the digest an AI architect reads. */

import type { BuildingType } from '../building';
import { r1, round } from '../num';
import { typeOf } from './brief';
import { key } from './geometry';
import { ROOF_COLOURS, ROOF_FINISHES, ROOF_OPTIONS, STYLE_COLOUR, type Design, type DesignBrief } from './types';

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
