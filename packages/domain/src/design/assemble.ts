/** Everything after the rooms are placed: every plan, the editor and AI layouts all end here. */

import { bval } from '../buildability';
import { isHouse } from '../building';
import { courtsOf } from '../courts';
import { gardenRooms, roomCount } from '../home-rooms';
import { areaOf, plural, r1, r2, r3, sumOf } from '../num';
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
const room = (kind: RoomKind, name: string, block: string, x: number, y: number, w: number, d: number): Placed => ({ kind, name, storey: 0, block, x, y, w, d });

/** A boys' quarters at a back corner of the buildable area, kept clear of the house; null when it does not fit. */
function outbuildingFor(plot: Plot, cfg: DesignConfig, envelope: Rect, house: Block[]): Outbuilding | null {
  const o = cfg.outbuilding;
  const W = r3(o.roomW + o.showerW); const D = o.roomD;
  if (((sumOf(house, areaOf) + W * D) / (plot.widthM * plot.depthM)) * 100 > cfg.maxCoveragePct) return null;
  const y = r3(envelope.y + envelope.d - D);
  for (const x of [r3(envelope.x + envelope.w - W), envelope.x]) {
    const r: Rect = { x, y, w: W, d: D };
    if (y < envelope.y - 1e-6 || x < envelope.x - 1e-6 || !house.every((b) => clearance(b, r) >= o.gapM - 1e-6)) continue;
    const block: Block = { id: 'bq', name: "Boys' quarters", kind: 'outbuilding', storeys: 1, ...r, ridge: 'x' };
    // The shower sits on the outer side, so the room's door and window face into the plot.
    const showerFirst = x === envelope.x;
    return {
      block,
      rooms: [
        room('bedroom', "Boys' quarters room", block.id, showerFirst ? r3(x + o.showerW) : x, y, o.roomW, D),
        room('bathroom', "Boys' quarters shower and WC", block.id, showerFirst ? x : r3(x + o.roomW), y, o.showerW, D),
      ],
    };
  }
  return null;
}

/** The rooms that stand across the garden, in one row along the back of the land; null when the row does not fit. */
function gardenBuilding(plot: Plot, brief: DesignBrief, cfg: DesignConfig, envelope: Rect, others: Block[]): Outbuilding | null {
  const xs = gardenRooms(brief).slice(0, brief.garden).map((x) => homeItem(cfg, x.key, x.name));
  if (!xs.length) return null;
  const D = 4.2; const wide = xs.map((i) => r2(Math.max(i.minDim, i.target / D))); const wet = xs.length > 1 ? 1.5 : 0;
  const W = r3(sumOf(wide, (w) => w) + wet); const y = r3(envelope.y + envelope.d - D);
  if (W > envelope.w + 1e-6 || ((sumOf(others, areaOf) + W * D) / (plot.widthM * plot.depthM)) * 100 > cfg.maxCoveragePct) return null;
  for (const x0 of [envelope.x, r3(envelope.x + envelope.w - W), r3(envelope.x + (envelope.w - W) / 2)]) {
    const r: Rect = { x: x0, y, w: W, d: D };
    if (!others.every((b) => clearance(b, r) >= (b.kind === 'outbuilding' ? 1 : cfg.outbuilding.gapM) - 1e-6)) continue;
    const block: Block = { id: 'garden', name: 'Garden building', kind: 'outbuilding', storeys: 1, ...r, ridge: 'x' };
    let x = x0;
    const rooms = xs.map((i, k) => {
      const p = room(i.kind, i.name, block.id, x, y, wide[k]!, D);
      x = r3(x + wide[k]!);
      return p;
    });
    if (wet) rooms.push(room('bathroom', 'Garden shower and WC', block.id, x, y, r3(x0 + W - x), D));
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

/** Adds the outbuildings, centres the house on a chosen site, names the rooms, then `assemble`. */
export function finish(
  plot: Plot, brief: DesignBrief, cfg: DesignConfig, envelopeIn: Rect,
  meta: { key: string; name: string; blurb: string; typology: Design['typology']; shape?: Shape }, houseBlocksIn: Block[], placedIn: Placed[],
): Design {
  let envelope = envelopeIn, houseBlocks = houseBlocksIn, placed = placedIn;
  if (brief.site) {
    // Centred on the ground the person chose (a bent house was placed there by its own maker).
    const box = bbox(houseBlocks); const z = siteFrame(plot, brief, cfg).envelope;
    const bent = bends(meta.shape);
    // How far to move a box at `at`, `len` long, to the middle of the ground from `lo`, `size` long (kept on it).
    const centre = (lo: number, size: number, at: number, len: number) => r2(Math.max(lo - at, Math.min(lo + size - at - len, lo + size / 2 - at - len / 2)));
    const dx = bent ? 0 : centre(z.x, z.w, box.x, box.w), dy = bent ? 0 : centre(z.y, z.d, box.y, box.d);
    if (dx || dy) {
      const move = <T extends Rect>(r: T): T => ({ ...r, x: r3(r.x + dx), y: r3(r.y + dy) });
      houseBlocks = houseBlocks.map(move); placed = placed.map(move);
      if (meta.shape?.kind === 'split') {
        const steps = meta.shape.steps;
        meta = { ...meta, shape: { ...meta.shape, steps: { ...steps, x: r3(steps.x + dx), y: r3(steps.y + dy) } } };
      }
    }
    envelope = buildingLines(plot, cfg);
  }
  const blocks = [...houseBlocks];
  const all = [...placed];
  // What the house stands on: its blocks, or for a bent house the rectangles it covers on the ground.
  const standing = () => (bends(meta.shape) ? groundRects({ blocks: houseBlocks, shape: meta.shape }).map((r) => ({ ...houseBlocks[0]!, ...r })) : houseBlocks);
  const bq = brief.bq && outbuildingFor(plot, cfg, envelope, standing());
  if (bq) { blocks.push(bq.block); all.push(...bq.rooms); }
  const g = brief.garden && gardenBuilding(plot, brief, cfg, envelope, [...blocks.filter((b) => b.kind === 'outbuilding'), ...standing()]);
  if (g) { blocks.push(g.block); all.push(...g.rooms); }
  const rooms: Room[] = (isHouse(brief.type) ? nameStudies(all, brief) : all).map((r, i) => ({ id: `r${i + 1}`, ...r }));
  const storeys = Math.max(...houseBlocks.map((b) => b.storeys));
  const id = isHouse(brief.type)
    ? `${meta.key}-${storeys}s-${brief.bedrooms}b${blocks.some((b) => b.id === 'bq') ? '-bq' : ''}${brief.garden ? `-gp${brief.garden}` : ''}`
    : `${brief.type}-${meta.key}-${storeys}s-${brief.units}u`;
  return assemble(plot, brief, cfg, envelope, blocks, rooms,
    { id, name: meta.name, blurb: meta.blurb, typology: meta.typology, edits: 0, ...(meta.shape && { shape: meta.shape }) });
}

/** A car space on the open ground nearest the street, clear of every building and of the other cars. */
function parkingSpot(plot: Plot, cfg: DesignConfig, blocks: Block[], taken: Rect[]): Rect | null {
  const { widthM: w, depthM: d } = cfg.parking; const main = bbox(blocks.filter((b) => b.kind === 'house'));
  let best: { r: Rect; s: number } | null = null;
  for (let y = 0.3; y + d <= plot.depthM - 0.3; y += 0.25) for (let x = 0.3; x + w <= plot.widthM - 0.3; x += 0.25) {
    const r = { x: r2(x), y: r2(y), w, d };
    if (blocks.some((b) => clearance(r, b) < 0.3) || taken.some((t) => clearance(r, t) < 0.29)) continue;
    // Near the street, beside the house rather than across its front door, and a car drives straight in.
    if (blocks.some((b) => x < b.x + b.w + 0.2 && x + w > b.x - 0.2 && b.y < y)) continue;
    const s = -y * 2 - Math.abs(x - main.x) * 0.2 - (taken.length ? Math.abs(x - taken[0]!.x) * 0.3 : 0);
    if (!best || s > best.s + 1e-9) best = { r, s };
  }
  return best?.r ?? null;
}

/** Everything that follows from the rooms: parking, walls, openings, metrics, roof, architecture, checks, review. */
export function assemble(plot: Plot, brief: DesignBrief, cfg: DesignConfig, envelope: Rect, blocks: Block[], roomsIn: Room[], meta: {
  id: string; name: string; blurb: string; typology: Design['typology']; edits: number; grown?: number; shape?: Shape;
  elements?: ArchElement[]; finishes?: BlockFinish[];
}): Design {
  // Engine designs get architecture from the style: glazing before the windows, porches and the rest after.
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
  // Houses park in front; larger buildings in one row across the frontage. More cars, or another position, go to parking.ts.
  const pos = brief.parkingPosition ?? 'auto';
  const generated = brief.parking > 2 || (pos !== 'auto' && pos !== 'front');
  if (generated) {
    const avoid = onGround.map((r) => ({ x: r.x, y: r.y, w: r.w, d: r.d }));
    const back = Math.max(...onGround.map((r) => r.y + r.d));
    const right = footprint.x + footprint.w + 0.3;
    const areas = {
      front: { x: 0.3, y: 0.3, w: plot.widthM - 0.6, d: r2(footprint.y - 0.5) },
      left: { x: 0.3, y: 0.3, w: r2(footprint.x - 0.6), d: plot.depthM - 0.6 },
      right: { x: r2(right), y: 0.3, w: r2(plot.widthM - 0.3 - right), d: plot.depthM - 0.6 },
      back: { x: 0.3, y: r2(back + 0.3), w: plot.widthM - 0.6, d: r2(plot.depthM - 0.3 - (back + 0.3)) },
    };
    // Behind the building only with a driveway past it.
    const canBack = Math.max(areas.left.w, areas.right.w) >= bval('parking', 'drivewayWidthM') + 0.3;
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
    const px = (house ? footprint.x : 0.3) + i * (widthM + 0.3);
    if (px + widthM <= plot.widthM - 0.3) parking.push({ x: r2(px), y: r2(Math.max(0.3, footprint.y - depthM - 0.3)), w: widthM, d: depthM });
  }

  const walls = wallsFor(rooms, storeys, cfg, brief);
  const openings = trueOpenings(openingsFor(rooms, cfg, walls, brief), meta.shape, walls);
  const blockM2 = (b: Block) => (b.kind === 'house' ? trueArea(meta.shape, b) : b.w * b.d);
  const metrics = {
    footprintM2: r1(sumOf(houseBlocks, blockM2)),
    grossFloorM2: r1(sumOf(blocks, (b) => blockM2(b) * b.storeys)),
    coveragePct: r1((sumOf(blocks, blockM2) / (plot.widthM * plot.depthM)) * 100),
    plotM2: r1(plot.widthM * plot.depthM),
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
  const what = house ? `${beds}-bedroom ${storeys === 1 ? 'bungalow' : `${storeyWord(storeys)}-storey house`}` : describeBuilding(brief, rooms, storeys);
  const adjusted = meta.edits ? ` Adjusted by you (${plural(meta.edits, 'change')}).` : '';
  const design: Design = {
    id: meta.id,
    name: meta.name,
    summary: `${what}, ${metrics.grossFloorM2} m². ${meta.blurb}${extra}${adjusted}`,
    typology: meta.typology, blurb: meta.blurb, edits: meta.edits, ...(meta.grown && { grown: meta.grown }), ...(meta.shape && { shape: meta.shape }),
    plot, brief, envelope, footprint, blocks, parking, storeys, storeyHeightM: house ? cfg.storeyHeightM : typeOf(brief).storeyHeightM, slabM: cfg.slabM,
    rooms, walls, openings, roof, metrics, checks: [], review: { score: 0, highlights: [], considerations: [], source: 'engine' },
    elements: [], finishes: [],
    ...(parkingAisles.length && { parkingAisles }), ...(parkingAccessible && { parkingAccessible }),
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
      id: 'carport', kind: 'canopy', storey: 0, x: r2(b.x - 0.2), y: r2(b.y - 0.2), w: r2(b.w + 0.4), d: r2(b.d + 0.4), label: 'Carport', heightM: 2.6,
    }];
  }
  design.checks = checkDesign(design, cfg);
  design.review = reviewDesign(design, cfg);
  return design;
}

/** A design from blocks and rooms composed elsewhere (an AI architect). */
export function assembleFromRooms(
  plot: Plot, briefIn: Partial<DesignBrief>, blocks: Block[], rooms: Room[],
  meta: { id: string; name: string; blurb: string; elements?: ArchElement[]; finishes?: BlockFinish[] }, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG,
): Design {
  return assemble(plot, normaliseBrief(briefIn), cfg, buildingLines(plot, cfg), blocks.map((b) => ({ ...b, ...roundRect(b) })),
    rooms.map((r) => ({ ...r, ...roundRect(r) })), { ...meta, typology: 'ai', edits: 0, elements: meta.elements ?? [], finishes: meta.finishes });
}

const WORDS = ['', 'single', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** "three" for 3, "12" past ten: for "three-storey". */
export const storeyWord = (n: number) => WORDS[n] ?? String(n);

/** One line on what a non-house building holds: "4-storey block of 16 flats (2-bed)". */
export function describeBuilding(brief: DesignBrief, rooms: Pick<Room, 'kind'>[], storeys: number): string {
  const info = typeOf(brief);
  const count = (k: RoomKind, one: string) => plural(rooms.filter((r) => r.kind === k).length, one);
  const tall = storeys === 1 ? 'single-storey' : `${storeyWord(storeys)}-storey`;
  const Tall = tall[0]!.toUpperCase() + tall.slice(1);
  switch (brief.type) {
    case 'terrace': return `Terrace of ${count('living-kitchen', 'house')}, ${tall}, ${brief.bedrooms} bedrooms each`;
    case 'apartments': return `${Tall} block of ${count('flat', 'flat')} (${brief.bedrooms}-bed)`;
    case 'shops': return `${Tall} plaza with ${count('shop', 'shop')}`;
    case 'office': return `${Tall} office building with ${count('open-office', 'office suite')}`;
    case 'mixed-use': {
      const above = rooms.some((r) => r.kind === 'flat') ? count('flat', 'flat') : count('open-office', 'office suite');
      return `${Tall} mixed-use building: ${count('shop', 'shop')} below, ${above} above`;
    }
    case 'warehouse': return `${Tall} warehouse with about ${brief.units} m² of storage`;
    case 'hotel': return `${Tall} hotel with ${count('guest-room', 'guest room')}`;
    case 'event-hall': return `Event centre seating ${brief.units}`;
    case 'school': return `${Tall} school with ${count('classroom', 'classroom')}`;
    case 'clinic':
      return `${Tall} clinic with ${count('consult', 'consulting room')}${rooms.some((r) => r.kind === 'ward') ? ` and ${count('ward', 'ward')}` : ''}`;
    case 'worship': return `${info.label} seating ${brief.units}`;
    default: return info.label;
  }
}

/** Recomputes a design after its blocks or rooms changed (the editor); `edits` is how many of the person's changes it carries. */
export function rebuildDesign(
  d: Design, blocks: Block[], rooms: Room[], edits: number, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG, grown = 1, shape?: Shape,
): Design {
  const fixed = blocks.map((b) => ({ ...b, ...roundRect(b), ridge: (b.w >= b.d ? 'x' : 'y') as Block['ridge'] }));
  const bent = shape ?? d.shape;
  return assemble(d.plot, d.brief, cfg, d.envelope, fixed, rooms.map((r) => ({ ...r, ...roundRect(r) })), {
    id: d.id, name: d.name, blurb: d.blurb, typology: d.typology, edits, ...(grown > 1 && { grown }), ...(bent && { shape: bent }),
    ...(d.typology === 'ai' && { elements: d.elements, finishes: d.finishes }),
  });
}
