/** The bill of materials: quantities worked out from the design's geometry, each with how it was measured. */

import { bval } from '../buildability';
import { cladAreas } from '../finishes';
import { round } from '../num';
import { bends, bentArea, blockArea, roomArea, shapeOf, trueArea, trueLength, truePerimeter, trueWidth } from '../shape';
import { onRect } from './geometry';
import { isVerticalPlane, planeArea, roofParts, roofPitchDeg } from './roofs';
import { openingHeadBands } from './solids';
import {
  DEFAULT_DESIGN_CONFIG, HABITABLE, MATERIALS, ROOF_FINISHES, ROOF_OPTIONS, WET, type Design, type DesignConfig, type ElementKind, type MaterialKey,
  type Opening, type Rect, type Room, type Wall,
} from './types';

export interface MaterialLine {
  key: string;
  section: 'substructure' | 'frame' | 'walls' | 'roof' | 'openings' | 'finishes' | 'services' | 'external';
  name: string;
  unit: string;
  quantity: number;
  basis: string;
  /**
   * How to find it in the marketplace: a category when one exists, search words, the size of one unit when the unit
   * is a package (a 50 kg bag), and category attributes a listing must not contradict (a 6 inch block, sharp sand).
   */
  shop: { category?: string; q: string; pack?: { value: number; unit: string }; attrs?: Record<string, string> };
  provisional?: boolean;
}

export function billOfMaterials(d: Design, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): MaterialLine[] {
  const m = cfg.materials;
  const H = d.storeyHeightM;
  // Every block counts: the house wings and any outbuilding.
  // A round or triangular house is measured as it stands, not as its straight plan.
  const fpArea = d.blocks.reduce((s, b) => s + blockArea(d, b), 0);
  const allFloors = d.blocks.reduce((s, b) => s + blockArea(d, b) * b.storeys, 0);
  const lines: MaterialLine[] = [];
  const add = (l: MaterialLine) => { if (l.quantity > 0) lines.push(l); };

  // Wall lengths and net areas per type (openings deducted).
  const outs = bends(d.shape) ? d.blocks.filter((b) => b.kind === 'outbuilding') : [];
  const wallLen = (w: Wall) => trueLength(outs.some((b) => onRect(b, w)) && !d.blocks.some((b) => b.kind === 'house' && onRect(b, w)) ? undefined : d.shape, w);
  const len = (pred: (w: Wall) => boolean) => d.walls.filter(pred).reduce((s, w) => s + wallLen(w), 0);
  // How much longer each opening is than drawn, on a bent wall.
  const blockOf = (o: Opening) => d.rooms.find((r) => r.id === o.roomId)?.block ?? '';
  const stretch = new Map(d.openings.map((o) => [o, bends(d.shape) ? trueLength(shapeOf(d, blockOf(o)), o) / Math.max(1e-6, o.to - o.from) : 1]));
  const openingArea = (o: Opening) => openingHeadBands(o).reduce((area, band) => area + (band.to - band.from) * (band.head - o.sillM), 0);
  const openArea = (external: boolean) => d.openings.filter((o) => o.external === external).reduce((s, o) => s + openingArea(o) * stretch.get(o)!, 0);
  const extLen = len((w) => w.external); const intLen = len((w) => !w.external);
  const groundLen = len((w) => w.storey === 0);
  const extArea = extLen * H - openArea(true);
  const intArea = intLen * H - openArea(false);
  const topExtLen = len((w) => w.external && d.blocks.some((b) => onRect(b, w) && w.storey === b.storeys - 1));
  const parapetArea = d.roof.kind === 'flat' || d.roof.kind === 'hidden' ? topExtLen * d.roof.parapetM : 0;
  // The roof as built: sloped planes take the covering; upright faces (gable ends, infill under shed and butterfly
  // roofs) are built in blockwork like the walls.
  const roofPlanesAll = roofParts(d).flatMap((q) => q.planes.map((plane) => ({
    plane, m2: bends(shapeOf(d, q.blockId)) ? bentArea(d.shape, plane) : planeArea(plane),
  })));
  const roofArea = roofPlanesAll.filter((p) => !isVerticalPlane(p.plane)).reduce((sum, p) => sum + p.m2, 0);
  const gableArea = roofPlanesAll.filter((p) => isVerticalPlane(p.plane)).reduce((sum, p) => sum + p.m2, 0);
  const perM2 = 1 / (m.block.faceLengthM * m.block.faceHeightM);
  const waste = 1 + m.block.wastePct / 100;
  const foundationArea = groundLen * m.foundation.coursesBelowDpc * m.block.faceHeightM;

  const blocksExt = Math.ceil((extArea + parapetArea + gableArea + foundationArea) * perM2 * waste);
  const blocksInt = Math.ceil(intArea * perM2 * waste);

  // Concrete volumes (1:2:4 unless configured otherwise).
  const vFoundation = groundLen * m.foundation.widthM * m.foundation.depthM;
  const vGroundSlab = fpArea * d.slabM;
  const vUpperSlabs = (allFloors - fpArea) * d.slabM + (d.roof.kind === 'flat' ? fpArea * d.slabM : 0);
  const allWallLen = len(() => true);
  const vRingBeams = allWallLen * m.ringBeamM * m.ringBeamM;
  const perimeter = len((w) => w.external && w.storey === 0);
  const columns = Math.ceil(perimeter / m.columnSpacingM) + (d.storeys > 1 ? Math.ceil(intLen / d.storeys / (m.columnSpacingM * 2)) : 0);
  const vColumns = columns * m.ringBeamM * m.ringBeamM * H * d.storeys;
  const lintelLen = d.openings.reduce((s, o) => s + (o.to - o.from) * stretch.get(o)! + 0.3, 0);
  const vLintels = lintelLen * m.ringBeamM * m.ringBeamM;
  const stairs = d.storeys - 1;
  const vStair = stairs * cfg.stair.widthM * Math.hypot(cfg.stair.minRunM, H) * 0.2;
  const vConcrete = vFoundation + vGroundSlab + vUpperSlabs + vRingBeams + vColumns + vLintels + vStair;

  const [c, s, g] = m.concreteMix; const parts = c + s + g;
  const dryC = vConcrete * m.dryFactor.concrete;
  const cementConcreteM3 = (dryC * c) / parts;
  const sandConcreteM3 = (dryC * s) / parts;
  const graniteM3 = (dryC * g) / parts;

  const mortarM3 = (blocksExt * m.mortarM3PerBlock.external + blocksInt * m.mortarM3PerBlock.internal);
  const dryMortar = mortarM3 * m.dryFactor.mortar;
  const cementMortarM3 = dryMortar / (1 + m.mortarMix);
  const sandMortarM3 = dryMortar - cementMortarM3;

  // Plaster: both faces of internal walls, inside face of external walls; render outside.
  const plasterArea = intArea * 2 + extArea * 2 + (parapetArea + gableArea) * 2;
  const plasterM3 = plasterArea * m.plasterM * m.dryFactor.mortar;
  const cementPlasterM3 = plasterM3 / (1 + m.plasterMix);
  const sandPlasterM3 = plasterM3 - cementPlasterM3;

  const bags = (m3: number) => Math.ceil((m3 * m.cementKgPerM3) / m.bagKg);
  const tonnes = (m3: number, t: number) => round(Math.ceil(m3 * t * 2) / 2, 1);

  add({
    key: 'excavation', section: 'substructure', name: 'Trench excavation', unit: 'm³',
    quantity: round(groundLen * m.foundation.widthM * m.foundation.excavationM, 1),
    basis: `${round(groundLen, 1)} m of ground-floor walls × ${m.foundation.widthM} m × ${m.foundation.excavationM} m deep`,
    shop: { category: 'plant-hire', q: 'excavator' }, provisional: true,
  });
  add({
    key: 'hardcore', section: 'substructure', name: 'Laterite filling (hardcore)', unit: 'm³', quantity: round(fpArea * m.hardcoreM, 1),
    basis: `${round(fpArea, 1)} m² floor × ${m.hardcoreM} m`, shop: { q: 'laterite filling' },
  });
  add({
    key: 'dpm', section: 'substructure', name: 'Damp-proof membrane', unit: 'm²', quantity: Math.ceil(fpArea * 1.1),
    basis: 'Ground floor area + 10% laps', shop: { q: 'damp proof membrane' },
  });
  add({
    key: 'brc-mesh', section: 'substructure', name: 'BRC mesh (A142) for ground slab', unit: 'm²', quantity: Math.ceil(fpArea * 1.1),
    basis: 'Ground floor area + 10% laps', shop: { category: 'reinforcement', q: 'BRC mesh' },
  });

  add({
    key: 'cement', section: 'walls', name: 'Cement (50 kg bags)', unit: 'bag',
    quantity: bags(cementConcreteM3) + bags(cementMortarM3) + bags(cementPlasterM3),
    basis: `Concrete ${round(vConcrete, 1)} m³ at ${c}:${s}:${g}, block mortar 1:${m.mortarMix}, plaster and render 1:${m.plasterMix}`,
    shop: { category: 'cement', q: 'cement', pack: { value: 50, unit: 'kg' } },
  });
  add({
    key: 'blocks-9in', section: 'walls', name: `Sandcrete blocks, ${m.block.external}`, unit: 'piece', quantity: blocksExt,
    basis: `${round(extArea + parapetArea + gableArea, 1)} m² of outside walls${gableArea ? ' (with gable and roof infill walls)' : ''} `
      + `plus ${round(foundationArea, 1)} m² below ground, ${round(perM2, 2)} blocks/m² + ${m.block.wastePct}% waste`,
    shop: { category: 'blocks', q: '9 inch block', attrs: { size: '9in' } },
  });
  add({
    key: 'blocks-6in', section: 'walls', name: `Sandcrete blocks, ${m.block.internal}`, unit: 'piece', quantity: blocksInt,
    basis: `${round(intArea, 1)} m² of internal walls, ${round(perM2, 2)} blocks/m² + ${m.block.wastePct}% waste`,
    shop: { category: 'blocks', q: '6 inch block', attrs: { size: '6in' } },
  });
  add({
    key: 'sharp-sand', section: 'walls', name: 'Sharp sand', unit: 'tonne', quantity: tonnes(sandConcreteM3 + sandMortarM3, m.sandTPerM3),
    basis: 'Concrete and block-laying mortar', shop: { category: 'sand-granite', q: 'sharp sand', attrs: { material: 'sharp-sand' } },
  });
  add({
    key: 'plaster-sand', section: 'finishes', name: 'Plaster sand', unit: 'tonne', quantity: tonnes(sandPlasterM3, m.sandTPerM3),
    basis: `${round(plasterArea, 0)} m² of plaster and render, ${m.plasterM * 1000} mm`,
    shop: { category: 'sand-granite', q: 'plaster sand', attrs: { material: 'plaster-sand' } },
  });
  add({
    key: 'granite', section: 'frame', name: 'Granite chippings ¾"', unit: 'tonne', quantity: tonnes(graniteM3, m.graniteTPerM3),
    basis: `Concrete ${round(vConcrete, 1)} m³ (foundations, slabs, columns, beams, lintels${stairs ? ', stair' : ''})`,
    shop: { category: 'sand-granite', q: 'granite', attrs: { material: 'granite-3-4' } },
  });

  // Reinforcement: columns, ring beams and lintels (4 × Y12 with R8 links at 200 mm), slabs and stairs by weight.
  const y12Len = (columns * H * d.storeys + allWallLen + lintelLen) * 4;
  const linkCount = (columns * H * d.storeys + allWallLen + lintelLen) / 0.2;
  const r8Len = linkCount * 0.8;
  const slabKg = vUpperSlabs * m.rebarKgPerM3.slab + vStair * m.rebarKgPerM3.stair;
  const bw = 1 + m.bar.wastePct / 100;
  add({
    key: 'rebar-y12', section: 'frame', name: 'Reinforcement bars, 12 mm', unit: 'piece',
    quantity: Math.ceil(((y12Len + slabKg / m.bar.y12KgPerM) * bw) / m.bar.lengthM),
    basis: `${columns} columns, ${round(allWallLen, 0)} m of ring beams, lintels`
      + `${slabKg ? ` and ${round(slabKg, 0)} kg for slabs and stairs` : ''}; ${m.bar.lengthM} m lengths`,
    shop: { category: 'reinforcement', q: '12mm' },
  });
  add({
    key: 'rebar-r8', section: 'frame', name: 'Reinforcement bars, 8 mm (links)', unit: 'piece', quantity: Math.ceil((r8Len * bw) / m.bar.lengthM),
    basis: `Links at 200 mm in columns, beams and lintels; ${m.bar.lengthM} m lengths`, shop: { category: 'reinforcement', q: '8mm' },
  });
  add({
    key: 'binding-wire', section: 'frame', name: 'Binding wire', unit: 'roll',
    quantity: Math.max(1, Math.ceil((y12Len * m.bar.y12KgPerM) / 1000 / 0.5)), basis: 'About one 20 kg roll per 500 kg of bars',
    shop: { category: 'reinforcement', q: 'binding wire' },
  });

  // Roof.
  const o = d.roof.overhangM;
  const kind = d.roof.kind;
  const roofLabel = ROOF_OPTIONS[kind].label;
  if (kind === 'flat') {
    add({
      key: 'waterproofing', section: 'roof', name: 'Roof waterproofing membrane', unit: 'm²', quantity: Math.ceil(fpArea * 1.15),
      basis: 'Roof slab + 15% upstands and laps', shop: { q: 'waterproofing membrane' },
    });
  } else {
    const fin = ROOF_FINISHES[d.roof.finish];
    const pitch = Math.round(roofPitchDeg(d.roof));
    const area = roofArea * 1.08;
    add({
      key: d.roof.finish === 'aluminium' ? 'roofing-sheets' : `roofing-${d.roof.finish}`, section: 'roof', name: fin.name, unit: fin.unit,
      quantity: fin.unit === 'piece' ? Math.ceil(area / fin.m2PerPiece!) : Math.ceil(area),
      basis: `${roofLabel} roof at ${pitch}°, ${round(roofArea, 1)} m² of slopes${d.blocks.length > 1 ? ` over ${d.blocks.length} blocks` : ''}`
        + `${kind === 'hidden' ? ', behind the parapets' : `, ${o} m overhang`}, + 8% laps`
        + `${fin.m2PerPiece ? `; about ${round(1 / fin.m2PerPiece, 1)} per m²` : ''}`,
      shop: fin.shop,
    });
    // Rafters at fixed spacing, purlins or battens to suit the covering, a wall plate on every outside wall.
    const rafters = Math.ceil((roofArea / m.timber.rafterSpacingM / m.timber.pieceLengthM) * 1.1);
    const battens = Math.ceil((roofArea / fin.battenM / m.timber.pieceLengthM) * 1.1);
    add({
      key: 'timber-2x4', section: 'roof', name: 'Timber 2" × 4" (rafters, wall plate)', unit: 'piece',
      quantity: rafters + Math.ceil(perimeter / m.timber.pieceLengthM),
      basis: `Rafters at ${m.timber.rafterSpacingM} m over ${round(roofArea, 0)} m² of roof, plus the wall plate; ${m.timber.pieceLengthM} m lengths`,
      shop: { q: '2x4 timber' },
    });
    add({
      key: 'timber-2x3', section: 'roof', name: fin.battenM < 0.5 ? 'Timber battens 2" × 2" (for tiles)' : 'Timber 2" × 3" (purlins)', unit: 'piece',
      quantity: battens,
      basis: `${fin.battenM < 0.5 ? 'Battens' : 'Purlins'} at ${fin.battenM} m to suit ${fin.label.toLowerCase()}; ${m.timber.pieceLengthM} m lengths`,
      shop: { q: fin.battenM < 0.5 ? '2x2 timber' : '2x3 timber' },
    });
    const along = d.blocks.reduce((sum, b) => sum + (b.ridge === 'x' ? trueWidth(shapeOf(d, b.id), b) : b.d), 0);
    if (kind === 'hidden') {
      add({
        key: 'box-gutter', section: 'roof', name: 'Box gutter and downpipes (behind the parapets)', unit: 'm', quantity: Math.ceil(topExtLen),
        basis: 'Along the inside of every parapet; outlets sized by the plumber', shop: { q: 'gutter' }, provisional: true,
      });
    } else {
      add({
        key: 'fascia', section: 'roof', name: 'Fascia board', unit: 'm',
        quantity: Math.ceil(d.blocks.reduce((sum, b) => sum + truePerimeter(shapeOf(d, b.id), b) + 8 * o, 0)), basis: 'Roof edge',
        shop: { q: 'fascia board' },
      });
    }
    if (kind === 'butterfly') add({
      key: 'valley-gutter', section: 'roof', name: 'Valley gutter and outlets (butterfly roof)', unit: 'm',
      quantity: Math.ceil(along + 2 * o * d.blocks.length), basis: 'Along the central valley of each block', shop: { q: 'gutter' }, provisional: true,
    });
    if (kind !== 'shed' && kind !== 'butterfly') {
      const hips = kind === 'gable' ? 1 : 1.8;
      add({
        key: 'ridge-capping', section: 'roof', name: kind === 'gable' ? 'Ridge capping' : 'Ridge and hip capping', unit: 'm',
        quantity: Math.ceil(along * hips), basis: kind === 'gable' ? 'Along each ridge' : 'Along each ridge and hip',
        shop: { category: 'roofing', q: 'ridge cap' },
      });
    }
  }

  // Openings.
  const extDoors = d.openings.filter((x) => x.kind === 'door' && x.external);
  const intDoors = d.openings.filter((x) => x.kind === 'door' && !x.external && !x.passage);
  const doubleDoors = d.openings.filter((x) => x.kind === 'door' && !x.external && x.passage === 'double');
  const windows = d.openings.filter((x) => x.kind === 'window');
  add({
    key: 'door-security', section: 'openings', name: 'Steel security doors (external)', unit: 'piece', quantity: extDoors.length,
    basis: extDoors.map((x) => x.label).join(', '), shop: { q: 'security door' },
  });
  add({
    key: 'door-flush', section: 'openings', name: 'Flush doors with frames (internal)', unit: 'piece', quantity: intDoors.length,
    basis: `${intDoors.length} internal doors`, shop: { q: 'flush door' },
  });
  add({
    key: 'door-double', section: 'openings', name: 'Double interior door sets', unit: 'set', quantity: doubleDoors.length,
    basis: `${doubleDoors.length} paired-leaf openings`, shop: { q: 'double interior door' },
  });
  add({
    key: 'windows', section: 'openings', name: 'Aluminium casement windows', unit: 'm²',
    quantity: round(windows.reduce((sum, x) => sum + (x.to - x.from) * stretch.get(x)! * (x.headM - x.sillM), 0), 1),
    basis: `${windows.length} windows`, shop: { q: 'aluminium window' },
  });

  // Finishes.
  const rooms = d.rooms.filter((r) => r.kind !== 'stair');
  const floorArea = rooms.reduce((sum, r) => sum + roomArea(d, r), 0);
  const wet = d.rooms.filter((r) => WET.has(r.kind) || r.kind === 'kitchen');
  const wallTile = wet.reduce((sum, r) => sum + truePerimeter(shapeOf(d, r.block), r) * m.tile.wetWallHeightM, 0) * (1 - 0.1);
  add({
    key: 'floor-tiles', section: 'finishes', name: 'Floor tiles', unit: 'm²', quantity: Math.ceil(floorArea * (1 + m.tile.wastePct / 100)),
    basis: `${round(floorArea, 1)} m² of floors + ${m.tile.wastePct}%`, shop: { q: 'floor tiles' },
  });
  add({
    key: 'wall-tiles', section: 'finishes', name: 'Wall tiles (bathrooms and kitchen)', unit: 'm²',
    quantity: Math.ceil(wallTile * (1 + m.tile.wastePct / 100)), basis: `${m.tile.wetWallHeightM} m high in wet rooms and the kitchen`,
    shop: { q: 'wall tiles' },
  });
  add({
    key: 'tile-adhesive', section: 'finishes', name: 'Tile adhesive (20 kg bags)', unit: 'bag',
    quantity: Math.ceil((floorArea + wallTile) / m.tile.adhesiveM2PerBag), basis: `About ${m.tile.adhesiveM2PerBag} m² per bag`,
    shop: { q: 'tile adhesive' },
  });
  add({
    key: 'ceiling', section: 'finishes', name: 'PVC ceiling panels', unit: 'm²', quantity: Math.ceil(allFloors * 1.05),
    basis: 'Ceilings on every floor + 5%', shop: { q: 'pvc ceiling' },
  });
  const paintInt = ((intArea * 2 + extArea) * m.paint.coats) / m.paint.m2PerLitre.internal;
  const cladding = cladAreas(d); const cladM2 = cladding.reduce((s, x) => s + x.m2, 0);
  const paintable = Math.max(0, extArea + parapetArea - cladM2);
  const paintExt = (paintable * m.paint.coats) / m.paint.m2PerLitre.external;
  add({
    key: 'paint-emulsion', section: 'finishes', name: `Emulsion paint (${m.paint.bucketLitres} L buckets)`, unit: 'bucket',
    quantity: Math.ceil(paintInt / m.paint.bucketLitres), basis: `${round(intArea * 2 + extArea, 0)} m² inside, ${m.paint.coats} coats`,
    shop: { q: 'emulsion paint' },
  });
  add({
    key: 'paint-exterior', section: 'finishes', name: `Exterior textured paint (${m.paint.bucketLitres} L buckets)`, unit: 'bucket',
    quantity: Math.ceil(paintExt / m.paint.bucketLitres),
    basis: `${round(paintable, 0)} m² outside${cladM2 ? ` (${round(cladM2, 0)} m² of cladding left out)` : ''}, ${m.paint.coats} coats`,
    shop: { q: 'exterior paint' },
  });
  const CLAD: Partial<Record<MaterialKey, string>> = {
    stone: 'stone cladding', brick: 'facing brick', timber: 'timber cladding', 'metal-dark': 'aluminium cladding', 'tile-terracotta': 'terracotta tiles',
  };
  for (const x of cladding) if (CLAD[x.material]) add({
    key: `clad-${x.material}`, section: 'finishes', name: MATERIALS[x.material].label, unit: 'm²', quantity: Math.ceil(x.m2 * 1.08),
    basis: `${round(x.m2, 1)} m² of outside wall + 8% cutting`, shop: { q: CLAD[x.material]! }, provisional: true,
  });

  // Services: provisional counts per room, to be confirmed by the electrician and plumber.
  const habitable = d.rooms.filter((r) => HABITABLE.has(r.kind));
  const wetRooms = d.rooms.filter((r) => WET.has(r.kind));
  // Electrical points and cable from the MEP values in config/buildability.json (brief 5.10): all unverified, so every
  // line is an estimate until an MEP engineer signs the numbers off.
  const mepNote = ' (estimate: MEP values not yet checked by an engineer)';
  const lightM2 = bval('mep', 'lightM2PerPoint');
  const lightPts = d.rooms.filter((r) => r.kind !== 'store').reduce((sum, r) => sum + Math.max(1, Math.ceil(roomArea(d, r) / lightM2)), 0);
  const socketsOf = (r: Room) => (r.kind === 'bedroom' || r.kind === 'master' ? bval('mep', 'socketsPerBedroom')
    : r.kind === 'living' || r.kind === 'living-kitchen' ? bval('mep', 'socketsPerLivingRoom')
      : r.kind === 'kitchen' ? bval('mep', 'socketsPerKitchen')
        : ['study', 'lounge', 'laundry', 'dining', 'gym', 'gaming', 'cinema'].includes(r.kind) || habitable.includes(r) ? bval('mep', 'socketsPerOtherRoom') : 0);
  const socketPts = d.rooms.reduce((sum, r) => sum + socketsOf(r), 0);
  const perPoint = bval('mep', 'cableMPerPoint');
  add({
    key: 'light-points', section: 'services', name: 'Light points (fittings, switches)', unit: 'point', quantity: lightPts,
    basis: `One per ${lightM2} m² of room, at least one per room${mepNote}`, shop: { q: 'light fitting' }, provisional: true,
  });
  add({
    key: 'sockets', section: 'services', name: 'Socket outlets', unit: 'point', quantity: socketPts,
    basis: `${bval('mep', 'socketsPerBedroom')} per bedroom, ${bval('mep', 'socketsPerLivingRoom')} in the living room, `
      + `${bval('mep', 'socketsPerKitchen')} in the kitchen, ${bval('mep', 'socketsPerOtherRoom')} in other rooms${mepNote}`,
    shop: { q: 'socket' }, provisional: true,
  });
  add({
    key: 'cable', section: 'services', name: 'Electrical cable, 2.5 mm² (100 m coils)', unit: 'coil',
    quantity: Math.max(2, Math.ceil((socketPts * perPoint) / 100)), basis: `About ${perPoint} m per socket point${mepNote}`,
    shop: { q: '2.5mm cable' }, provisional: true,
  });
  add({
    key: 'cable-lights', section: 'services', name: 'Electrical cable, 1.5 mm² (100 m coils)', unit: 'coil',
    quantity: Math.max(1, Math.ceil((lightPts * perPoint) / 100)), basis: `About ${perPoint} m per light point${mepNote}`, shop: { q: '1.5mm cable' },
    provisional: true,
  });
  // Public toilet rooms hold about one WC per 4 m²; flats and hotel rooms have their own bathrooms (and flats a kitchen).
  const flatsN = d.rooms.filter((r) => r.kind === 'flat').length;
  const ownBaths = flatsN * (1 + Math.floor(d.brief.bedrooms / 2)) + d.rooms.filter((r) => r.kind === 'guest-room').length;
  const wcs = wetRooms.reduce((n, r) => n + (r.kind === 'toilets' ? Math.max(2, Math.round((r.w * r.d) / 4)) : 1), 0) + ownBaths;
  const ownNote = ownBaths ? `; ${ownBaths} in flats and guest rooms` : '';
  add({
    key: 'wc-sets', section: 'services', name: 'WC sets', unit: 'piece', quantity: wcs,
    basis: `${wetRooms.length > 8 ? `${wetRooms.length} toilet and bathroom rooms` : wetRooms.map((r) => r.name).join(', ')}${ownNote}`,
    shop: { q: 'wc set' },
  });
  add({ key: 'basins', section: 'services', name: 'Wash-hand basins', unit: 'piece', quantity: wcs, basis: 'One per WC', shop: { q: 'wash hand basin' } });
  add({
    key: 'showers', section: 'services', name: 'Shower sets', unit: 'piece',
    quantity: wetRooms.filter((r) => r.kind !== 'wc' && r.kind !== 'toilets').length + ownBaths, basis: 'One per bathroom and ensuite',
    shop: { q: 'shower' },
  });
  add({
    key: 'kitchen-sink', section: 'services', name: 'Kitchen sink', unit: 'piece',
    quantity: Math.max(1, flatsN + d.rooms.filter((r) => r.kind === 'kitchen' || r.kind === 'living-kitchen').length),
    basis: flatsN ? 'One per flat and kitchen' : 'One', shop: { q: 'kitchen sink' },
  });
  const kitchens = Math.max(1, d.rooms.filter((r) => r.kind === 'kitchen' || r.kind === 'living-kitchen' || r.kind === 'laundry').length);
  const pipeM = Math.round(wetRooms.length * bval('mep', 'pipeMPerWetRoom') + kitchens * bval('mep', 'pipeMPerKitchen'));
  add({
    key: 'pipes', section: 'services', name: 'PVC pipes and fittings (supply and waste)', unit: 'm', quantity: pipeM,
    basis: `${bval('mep', 'pipeMPerWetRoom')} m per toilet or bathroom, ${bval('mep', 'pipeMPerKitchen')} m per kitchen or laundry; `
      + `sized by the plumber${mepNote}`,
    shop: { q: 'pvc pipe' }, provisional: true,
  });
  add({ key: 'water-tank', section: 'services', name: 'Water storage tank (2,000 L)', unit: 'piece', quantity: 1, basis: 'One', shop: { q: 'water tank' } });
  add({
    key: 'septic', section: 'services', name: 'Septic tank and soakaway', unit: 'lot', quantity: 1,
    basis: 'Sized by the engineer for the number of users', shop: { category: 'trades', q: 'septic tank' }, provisional: true,
  });

  // Porches, balconies, canopies, pergolas, screens and cladding (provisional: sized by the architect and engineer).
  const els = d.elements ?? [];
  const sum = (k: ElementKind[]) => els.filter((e) => k.includes(e.kind)).reduce((s2, e) => s2 + trueArea(d.shape, e), 0);
  const long = (e: Rect) => (bends(d.shape) && e.w >= e.d ? trueWidth(d.shape, e) : Math.max(e.w, e.d));
  const n = (k: ElementKind) => els.filter((e) => e.kind === k).length;
  const balconyM2 = sum(['balcony']);
  if (balconyM2) {
    add({
      key: 'balcony-slabs', section: 'frame', name: 'Balcony slabs (reinforced concrete, 200 mm)', unit: 'm³', quantity: round(balconyM2 * 0.2, 2),
      basis: `${n('balcony')} balcony slab(s), ${round(balconyM2, 1)} m² × 0.2 m`, shop: { category: 'cement', q: 'ready mix concrete' },
      provisional: true,
    });
    const rail = els.filter((e) => e.kind === 'balcony').reduce((s2, e) => s2 + long(e) + 2 * Math.min(e.w, e.d), 0);
    add({
      key: 'balcony-railing', section: 'finishes', name: 'Balcony railing (glass or steel)', unit: 'm', quantity: Math.ceil(rail),
      basis: 'Open sides of each balcony', shop: { q: 'balcony railing' }, provisional: true,
    });
  }
  const roofed = sum(['porch', 'veranda']);
  if (roofed) {
    add({
      key: 'porch-roof', section: 'roof', name: 'Porch and veranda roofs (slab or light roof)', unit: 'm²', quantity: Math.ceil(roofed),
      basis: `${n('porch') + n('veranda')} roofed outdoor area(s)`, shop: { category: 'roofing', q: 'roofing sheet' }, provisional: true,
    });
    const posts = els.filter((e) => e.kind === 'porch' || e.kind === 'veranda').reduce((c, e) => c + 2 + Math.max(0, Math.floor(long(e) / 3)), 0);
    add({
      key: 'porch-columns', section: 'frame', name: 'Porch and veranda columns', unit: 'piece', quantity: posts,
      basis: 'Two outer columns plus one every 3 m', shop: { q: 'column' }, provisional: true,
    });
  }
  if (n('canopy')) add({
    key: 'canopies', section: 'roof', name: 'Entrance canopies', unit: 'm²', quantity: Math.ceil(sum(['canopy'])),
    basis: `${n('canopy')} canopy(ies)`, shop: { q: 'canopy' }, provisional: true,
  });
  if (n('pergola')) add({
    key: 'pergolas', section: 'external', name: 'Pergolas (timber or steel)', unit: 'm²', quantity: Math.ceil(sum(['pergola'])),
    basis: `${n('pergola')} pergola(s)`, shop: { category: 'timber', q: 'pergola' }, provisional: true,
  });
  const faceM2 = (k: ElementKind) => els.filter((e) => e.kind === k).reduce((s2, e) => s2 + long(e) * (e.heightM ?? d.storeyHeightM), 0);
  if (n('screen')) add({
    key: 'screens', section: 'finishes', name: 'Louvre screens', unit: 'm²', quantity: Math.ceil(faceM2('screen')),
    basis: `${n('screen')} screen(s), face area`, shop: { q: 'louvre' }, provisional: true,
  });
  if (n('feature-wall')) add({
    key: 'cladding', section: 'finishes', name: 'Feature wall cladding (stone, timber or brick)', unit: 'm²',
    quantity: Math.ceil(faceM2('feature-wall')), basis: `${n('feature-wall')} feature wall(s), face area`, shop: { q: 'wall cladding' },
    provisional: true,
  });
  return lines;
}
