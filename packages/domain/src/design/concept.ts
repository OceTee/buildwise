/** The idea behind a design (the engine's concept, or the AI architect's), and the digest an AI architect reads. */

import type { BuildingType } from '../building';
import { areaOf, r1, sumOf } from '../num';
import { typeOf } from './brief';
import { windowWalls } from './geometry';
import { ROOF_COLOURS, ROOF_FINISHES, ROOF_OPTIONS, STYLE_COLOUR, type Design, type DesignBrief } from './types';

/** An AI architect's order (best first) and notes per design; geometry is never its to change. */
export interface AiArchitectReview {
  overview: string;
  order: string[];
  reviews: Record<string, { score: number; highlights: string[]; considerations: string[] }>;
  concept?: Omit<DesignConcept, 'source'>;
}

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
  'mixed-use': 'Court', warehouse: 'Logistics Hub', hotel: 'Hotel', 'event-hall': 'Event Centre', school: 'Academy', clinic: 'Medical Centre',
  worship: 'Sanctuary',
};
const STYLE_WORD: Record<DesignBrief['style'], string> = { modern: 'Modern', classic: 'Classic', tropical: 'Tropical' };
const PALETTES: Record<DesignBrief['style'], { walls: string; accents: string }> = {
  modern: { walls: 'Off-white render with charcoal bands at each floor', accents: 'Dark aluminium window frames, timber-look cladding by the entrance' },
  classic: { walls: 'Warm cream render on a stone-clad plinth', accents: 'White window surrounds and cornices, dark hardwood doors' },
  tropical: { walls: 'White render under deep, shading eaves', accents: 'Hardwood louvres, terracotta tiles and planted verandas' },
};

/** The engine's concept (an AI architect's replaces it). */
export function conceptFor(d: Design): DesignConcept {
  const b = d.brief;
  const finish = ROOF_FINISHES[b.roofFinish].label.toLowerCase();
  const hue = ROOF_COLOURS[b.roofColour === 'auto' ? STYLE_COLOUR[b.style] : b.roofColour].label.toLowerCase();
  const roof = d.roof.kind === 'flat' || d.roof.kind === 'hidden'
    ? `${d.roof.kind === 'flat' ? 'Flat roof' : 'Roof hidden behind a parapet'}, ${finish} in ${hue}`
    : `${ROOF_OPTIONS[d.roof.kind].label} roof in ${hue} ${finish}`;
  const tall = d.storeys > 1 && !d.summary.includes('storey') ? ` on ${d.storeys} floors` : '';
  return {
    designId: d.id,
    title: `The ${STYLE_WORD[b.style]} ${CONCEPT_NOUN[b.type] ?? 'Building'}`,
    story: `${d.summary.split('. ')[0]}${tall}. ${d.blurb} ${d.review.highlights[0] ?? ''}`.trim(),
    moves: d.review.highlights.slice(1, 4),
    palette: { ...PALETTES[b.style], roof },
    source: 'engine',
  };
}

/** A compact, numbers-only description of a design for an AI architect to read (no personal data). */
export function designDigest(d: Design) {
  // Tall buildings repeat their upper floors: the ground and first floor are enough to judge, with a count per floor.
  const tall = d.storeys > 2;
  const gross = sumOf(d.rooms, areaOf);
  const floorName = (s: number) => (s === 0 ? 'ground' : s === 1 ? 'first' : `floor ${s}`);
  return {
    id: d.id,
    name: d.name,
    buildingType: typeOf(d.brief).label,
    summary: d.summary,
    layout: d.typology,
    ...(tall ? {
      upperFloorsRepeatFirstFloor: d.storeys - 2,
      roomsPerFloor: Array.from({ length: d.storeys }, (_, s) => d.rooms.filter((r) => r.storey === s && r.kind !== 'corridor').length),
    } : {}),
    storeys: d.storeys,
    grossFloorM2: d.metrics.grossFloorM2,
    coveragePct: d.metrics.coveragePct,
    roof: d.roof.kind,
    blocks: d.blocks.map((b) => ({ name: b.name, w: r1(b.w), d: r1(b.d), storeys: b.storeys })),
    circulationPct: gross ? Math.round((sumOf(d.rooms.filter((r) => r.kind === 'corridor'), areaOf) / gross) * 100) : 0,
    rooms: d.rooms.filter((r) => (!tall || r.storey <= 1) && r.kind !== 'corridor').map((r) => ({
      name: r.name,
      floor: d.blocks.find((b) => b.id === r.block)?.kind === 'outbuilding' ? 'outbuilding' : floorName(r.storey),
      size: `${r1(r.w)} x ${r1(r.d)} m`,
      areaM2: r1(r.w * r.d),
      windowWalls: windowWalls(d.openings, r.id),
      outsideDoor: d.openings.some((o) => o.roomId === r.id && o.kind === 'door' && o.external),
      metresFromStreet: r1(r.y), // the front boundary is y = 0
    })),
    checksToNote: d.checks.filter((c) => c.status !== 'pass').map((c) => `${c.label}: ${c.detail}`),
    engineNotes: { score: d.review.score, highlights: d.review.highlights, considerations: d.review.considerations },
  };
}

/**
 * Applies an AI architect's review: its notes replace the engine's for the designs it reviewed, and its order ranks
 * them. Unknown ids are ignored; a design it left out keeps the engine's notes, after the ranked ones.
 */
export function applyAiReview(designs: Design[], ai: AiArchitectReview): Design[] {
  const byId = new Map(designs.map((d) => [d.id, d]));
  const clean = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean).slice(0, 5);
  const rank = new Map(ai.order.filter((id) => byId.has(id)).map((id, i) => [id, i]));
  const c = ai.concept;
  return designs.map((d) => {
    const r = ai.reviews[d.id];
    const out = !r || !r.highlights.length ? d : {
      ...d,
      review: {
        score: Math.max(0, Math.min(100, Math.round(r.score))), highlights: clean(r.highlights), considerations: clean(r.considerations), source: 'ai' as const,
      },
    };
    return c && d.id === c.designId ? { ...out, concept: { ...c, moves: clean(c.moves).slice(0, 4), source: 'ai' as const } } : out;
  }).sort((p, q) => (rank.get(p.id) ?? 1e9) - (rank.get(q.id) ?? 1e9));
}
