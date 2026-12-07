/**
 * Everything after the rooms are placed: outbuildings, parking, walls, openings, metrics, roof, architecture, checks
 * and the review. Every plan, the editor and AI layouts all end here.
 */

import { bval } from '../buildability';
import { isHouse } from '../building';
import { courtsOf } from '../courts';
import { gardenRooms, roomCount } from '../home-rooms';
import { plural, round } from '../num';
import { layoutParking, type ParkingLayout } from '../parking';
import { bends, groundBox, groundRects, trueArea, type Shape } from '../shape';
import { architecturePlan, defaultArchitecture, defaultFinishes } from './architecture';
import { normaliseBrief, typeOf } from './brief';
import { checkDesign } from './checks';
import { bbox, clearance, roundRect } from './geometry';
import { openingsFor, trueOpenings } from './openings';
import { homeItem } from './programme';
import { reviewDesign } from './review';
import { buildingLines, siteFrame } from './site';
import {
  DEFAULT_DESIGN_CONFIG, roofHex, type ArchElement, type Block, type BlockFinish, type Design, type DesignBrief, type DesignConfig, type Placed,
  type Plot, type Rect, type Roof, type Room, type RoomKind,
} from './types';
import { wallsFor } from './walls';

type Outbuilding = { block: Block; rooms: Placed[] };

/** A boys' quarters at a back corner of the buildable area, kept clear of the house; null when it does not fit. */
function outbuildingFor(plot: Plot, cfg: DesignConfig, envelope: Rect, house: Block[]): Outbuilding | null {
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
function gardenBuilding(plot: Plot, brief: DesignBrief, cfg: DesignConfig, envelope: Rect, others: Block[]): Outbuilding | null {
  const xs = gardenRooms(brief).slice(0, brief.garden).map((x) => homeItem(cfg, x.key, x.name));
  if (!xs.length) return null;
  const D = 4.2; const wide = xs.map((i) => round(Math.max(i.minDim, i.target / D), 2)); const wet = xs.length > 1 ? 1.5 : 0;
  const W = round(wide.reduce((s, w) => s + w, 0) + wet, 3); const y = round(envelope.y + envelope.d - D, 3);
  const covered = ((others.reduce((s, b) => s + b.w * b.d, 0) + W * D) / (plot.widthM * plot.depthM)) * 100;
  if (W > envelope.w + 1e-6 || covered > cfg.maxCoveragePct) return null;
  for (const x0 of [envelope.x, round(envelope.x + envelope.w - W, 3), round(envelope.x + (envelope.w - W) / 2, 3)]) {
    const r: Rect = { x: x0, y, w: W, d: D };
    if (!others.every((b) => clearance(b, r) >= (b.kind === 'outbuilding' ? 1 : cfg.outbuilding.gapM) - 1e-6)) continue;
    const block: Block = { id: 'garden', name: 'Garden building', kind: 'outbuilding', storeys: 1, ...r, ridge: 'x' };
    let x = x0;
    const rooms: Placed[] = xs.map((i, k) => {
      const p: Placed = { kind: i.kind, name: i.name, storey: 0, block: block.id, x, y, w: wide[k]!, d: D };
      x = round(x + wide[k]!, 3);
      return p;
    });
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

/** Everything after the rooms are placed: outbuilding, parking, walls, openings, metrics, checks and the review. */
export function finish(
  plot: Plot, brief: DesignBrief, cfg: DesignConfig, envelopeIn: Rect,
  meta: { key: string; name: string; blurb: string; typology: Design['typology']; shape?: Shape }, houseBlocksIn: Block[], placedIn: Placed[],
): Design {
  let envelope = envelopeIn, houseBlocks = houseBlocksIn, placed = placedIn;
  if (brief.site) {
    // Centred on the ground the person chose.
    const box = bbox(houseBlocks); const z = siteFrame(plot, brief, cfg).envelope;
    const bent = bends(meta.shape); // a bent house was placed on the chosen ground by its own maker
    // How far to move a box starting at `at`, `len` long, to the middle of the ground from `lo`, `size` long (kept on it).
    const centre = (lo: number, size: number, at: number, len: number) =>
      round(Math.max(lo - at, Math.min(lo + size - at - len, lo + size / 2 - at - len / 2)), 2);
    const dx = bent ? 0 : centre(z.x, z.w, box.x, box.w), dy = bent ? 0 : centre(z.y, z.d, box.y, box.d);
    if (dx || dy) {
      const move = <T extends Rect>(r: T): T => ({ ...r, x: round(r.x + dx, 3), y: round(r.y + dy, 3) });
      houseBlocks = houseBlocks.map(move); placed = placed.map(move);
    }
    envelope = buildingLines(plot, cfg);
    if (meta.shape?.kind === 'split' && (dx || dy)) {
      const steps = meta.shape.steps;
      meta = { ...meta, shape: { ...meta.shape, steps: { ...steps, x: round(steps.x + dx, 3), y: round(steps.y + dy, 3) } } };
    }
  }
  const blocks = [...houseBlocks];
  const all = [...placed];
  // What the house stands on: its blocks, or for a bent house the rectangles it covers on the ground.
  const standing = () => (bends(meta.shape)
    ? groundRects({ blocks: houseBlocks, shape: meta.shape }).map((r) => ({ ...houseBlocks[0]!, ...r }))
    : houseBlocks);
  if (brief.bq) {
    const bq = outbuildingFor(plot, cfg, envelope, standing());
    if (bq) { blocks.push(bq.block); all.push(...bq.rooms); }
  }
  if (brief.garden) {
    const g = gardenBuilding(plot, brief, cfg, envelope, [...blocks.filter((b) => b.kind === 'outbuilding'), ...standing()]);
    if (g) { blocks.push(g.block); all.push(...g.rooms); }
  }
  const rooms: Room[] = (isHouse(brief.type) ? nameStudies(all, brief) : all).map((r, i) => ({ id: `r${i + 1}`, ...r }));
  const storeys = Math.max(...houseBlocks.map((b) => b.storeys));
  const bq = blocks.some((b) => b.id === 'bq');
  const id = isHouse(brief.type)
    ? `${meta.key}-${storeys}s-${brief.bedrooms}b${bq ? '-bq' : ''}${brief.garden ? `-gp${brief.garden}` : ''}`
    : `${brief.type}-${meta.key}-${storeys}s-${brief.units}u`;
  return assemble(plot, brief, cfg, envelope, blocks, rooms,
    { id, name: meta.name, blurb: meta.blurb, typology: meta.typology, edits: 0, ...(meta.shape ? { shape: meta.shape } : {}) });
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
export function assemble(plot: Plot, brief: DesignBrief, cfg: DesignConfig, envelope: Rect, blocks: Block[], roomsIn: Room[], meta: {
  id: string; name: string; blurb: string; typology: Design['typology']; edits: number; grown?: number; shape?: Shape;
  elements?: ArchElement[]; finishes?: BlockFinish[];
}): Design {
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
      right: {
        x: round(footprint.x + footprint.w + 0.3, 2), y: 0.3, w: round(plot.widthM - 0.3 - (footprint.x + footprint.w + 0.3), 2), d: plot.depthM - 0.6,
      },
      back: { x: 0.3, y: round(back + 0.3, 2), w: plot.widthM - 0.6, d: round(plot.depthM - 0.3 - (back + 0.3), 2) },
    };
    // Behind the building only with a driveway past it.
    const drive = bval('parking', 'drivewayWidthM') + 0.3;
    const canBack = Math.max(areas.left.w, areas.right.w) >= drive;
    const order: (keyof typeof areas)[] = pos === 'front' || pos === 'under' ? ['front']
      : pos === 'side' ? (areas.left.w >= areas.right.w ? ['left', 'right'] : ['right', 'left'])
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
      const spot = parkingSpot(plot, cfg, bends(meta.shape) ? onGround.map((r) => ({ ...blocks[0]!, ...r })) : blocks, parking);
      if (spot) parking.push(spot);
      continue;
    }
    const { widthM, depthM } = cfg.parking;
    const px = startX + i * (widthM + 0.3);
    if (px + widthM <= plot.widthM - 0.3) parking.push({ x: round(px, 2), y: round(Math.max(0.3, footprint.y - depthM - 0.3), 2), w: widthM, d: depthM });
  }

  const walls = wallsFor(rooms, storeys, cfg, brief);
  const openings = trueOpenings(openingsFor(rooms, cfg, walls, brief), meta.shape, walls);
  const blockM2 = (b: Block) => (b.kind === 'house' ? trueArea(meta.shape, b) : b.w * b.d);
  const area = (bs: Block[]) => bs.reduce((s, b) => s + blockM2(b), 0);
  const footprintM2 = round(area(houseBlocks), 1);
  const metrics = {
    footprintM2,
    grossFloorM2: round(blocks.reduce((s, b) => s + blockM2(b) * b.storeys, 0), 1),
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
  const form = storeys === 1 ? 'bungalow' : storeys === 2 ? 'two-storey house' : `${storeyWord(storeys)}-storey house`;
  const what = house ? `${beds}-bedroom ${form}` : describeBuilding(brief, rooms, storeys);
  const adjusted = meta.edits ? ` Adjusted by you (${meta.edits} change${meta.edits > 1 ? 's' : ''}).` : '';
  const design: Design = {
    id: meta.id,
    name: meta.name,
    summary: `${what}, ${metrics.grossFloorM2} m². ${meta.blurb}${extra}${adjusted}`,
    typology: meta.typology, blurb: meta.blurb, edits: meta.edits, ...(meta.grown ? { grown: meta.grown } : {}), ...(meta.shape ? { shape: meta.shape } : {}),
    plot, brief, envelope, footprint, blocks, parking, storeys, storeyHeightM: house ? cfg.storeyHeightM : typeOf(brief).storeyHeightM, slabM: cfg.slabM,
    rooms, walls, openings, roof, metrics, checks: [], review: { score: 0, highlights: [], considerations: [], source: 'engine' },
    elements: [], finishes: [],
    ...(parkingAisles.length ? { parkingAisles } : {}), ...(parkingAccessible ? { parkingAccessible } : {}),
  };
  if (own) {
    design.elements = meta.elements!; design.finishes = meta.finishes ?? defaultFinishes(blocks, brief);
  } else {
    const a = defaultArchitecture(design, plan!); const closed = courtsOf(blocks).filter((c) => c.enclosed);
    // A courtyard stays open to the sky: no pergola or veranda is laid over it.
    const overCourt = (e: ArchElement) => ['pergola', 'veranda', 'porch', 'canopy'].includes(e.kind)
      && closed.some((c) => Math.min(e.x + e.w, c.x + c.w) - Math.max(e.x, c.x) > 0.05 && Math.min(e.y + e.d, c.y + c.d) - Math.max(e.y, c.y) > 0.05);
    design.elements = a.elements.filter((e) => !overCourt(e)); design.finishes = a.finishes;
  }
  // A carport: a canopy over the cars in front.
  if (pos === 'under' && parking.length) {
    const b = bbox(parking);
    design.elements = [...design.elements, {
      id: 'carport', kind: 'canopy', storey: 0, x: round(b.x - 0.2, 2), y: round(b.y - 0.2, 2), w: round(b.w + 0.4, 2), d: round(b.d + 0.4, 2),
      label: 'Carport', heightM: 2.6,
    }];
  }
  design.checks = checkDesign(design, cfg);
  design.review = reviewDesign(design, cfg);
  return design;
}

/** Builds a design from blocks and rooms composed elsewhere (an AI architect): walls, doors, windows, checks, review. */
export function assembleFromRooms(
  plot: Plot, briefIn: Partial<DesignBrief>, blocks: Block[], rooms: Room[],
  meta: { id: string; name: string; blurb: string; elements?: ArchElement[]; finishes?: BlockFinish[] }, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG,
): Design {
  const brief = normaliseBrief(briefIn);
  const envelope = buildingLines(plot, cfg);
  return assemble(plot, brief, cfg, envelope, blocks.map((b) => ({ ...b, ...roundRect(b) })), rooms.map((r) => ({ ...r, ...roundRect(r) })),
    { ...meta, typology: 'ai', edits: 0, elements: meta.elements ?? [], finishes: meta.finishes });
}

const WORDS = ['', 'single', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** "three" for 3, "12" past ten: for "three-storey". */
export const storeyWord = (n: number) => WORDS[n] ?? String(n);

/** One line on what a non-house building holds: "4-storey block of 16 flats (2-bed)". */
export function describeBuilding(brief: DesignBrief, rooms: Pick<Room, 'kind'>[], storeys: number): string {
  const info = typeOf(brief);
  const count = (k: RoomKind) => rooms.filter((r) => r.kind === k).length;
  const tall = storeys === 1 ? 'single-storey' : `${storeyWord(storeys)}-storey`;
  const Tall = tall[0]!.toUpperCase() + tall.slice(1);
  switch (brief.type) {
    case 'terrace': return `Terrace of ${plural(count('living-kitchen'), 'house')}, ${tall}, ${brief.bedrooms} bedrooms each`;
    case 'apartments': return `${Tall} block of ${plural(count('flat'), 'flat')} (${brief.bedrooms}-bed)`;
    case 'shops': return `${Tall} plaza with ${plural(count('shop'), 'shop')}`;
    case 'office': return `${Tall} office building with ${plural(count('open-office'), 'office suite')}`;
    case 'mixed-use': {
      const above = count('flat') ? plural(count('flat'), 'flat') : plural(count('open-office'), 'office suite');
      return `${Tall} mixed-use building: ${plural(count('shop'), 'shop')} below, ${above} above`;
    }
    case 'warehouse': return `${Tall} warehouse with about ${brief.units} m² of storage`;
    case 'hotel': return `${Tall} hotel with ${plural(count('guest-room'), 'guest room')}`;
    case 'event-hall': return `Event centre seating ${brief.units}`;
    case 'school': return `${Tall} school with ${plural(count('classroom'), 'classroom')}`;
    case 'clinic': return `${Tall} clinic with ${plural(count('consult'), 'consulting room')}${count('ward') ? ` and ${plural(count('ward'), 'ward')}` : ''}`;
    case 'worship': return `${info.label} seating ${brief.units}`;
    default: return info.label;
  }
}

/**
 * Recomputes a design after its blocks or rooms changed (the editor): walls, doors, windows, parking, metrics,
 * roof, checks and review all follow from the rooms. `edits` is how many of the person's changes it carries.
 */
export function rebuildDesign(
  d: Design, blocks: Block[], rooms: Room[], edits: number, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG, grown = 1, shape?: Shape,
): Design {
  const fixed = blocks.map((b) => ({ ...b, ...roundRect(b), ridge: (b.w >= b.d ? 'x' : 'y') as Block['ridge'] }));
  const keep = d.typology === 'ai' ? { elements: d.elements, finishes: d.finishes } : {};
  const bent = shape ?? d.shape;
  return assemble(d.plot, d.brief, cfg, d.envelope, fixed, rooms.map((r) => ({ ...r, ...roundRect(r) })), {
    id: d.id, name: d.name, blurb: d.blurb, typology: d.typology, edits, ...(grown > 1 ? { grown } : {}), ...(bent ? { shape: bent } : {}), ...keep,
  });
}
