/** The bill of materials: quantities worked out from the design's geometry, each with how it was measured. */

import { bval } from '../buildability';
import { cladAreas } from '../finishes';
import { r1, r2, sumOf } from '../num';
import { bends, bentArea, blockArea, roomArea, shapeOf, trueArea, trueLength, truePerimeter, trueWidth } from '../shape';
import { onRect } from './geometry';
import { isVerticalPlane, planeArea, roofParts, roofPitchDeg } from './roofs';
import { openingHeadBands } from './solids';
import {
  DEFAULT_DESIGN_CONFIG, HABITABLE, MATERIALS, ROOF_FINISHES, ROOF_OPTIONS, WET, type Design, type DesignConfig, type ElementKind, type MaterialKey,
  type Rect, type RoomKind, type Wall,
} from './types';

export interface MaterialLine {
  key: string;
  section: 'substructure' | 'frame' | 'walls' | 'roof' | 'openings' | 'finishes' | 'services' | 'external';
  name: string;
  unit: string;
  quantity: number;
  basis: string;
  /** Marketplace search: category, words, pack size (a 50 kg bag), attributes a listing must not contradict (a 6 inch block). */
  shop: { category?: string; q: string; pack?: { value: number; unit: string }; attrs?: Record<string, string> };
  provisional?: boolean;
}

const CLAD: Partial<Record<MaterialKey, string>> = {
  stone: 'stone cladding', brick: 'facing brick', timber: 'timber cladding', 'metal-dark': 'aluminium cladding', 'tile-terracotta': 'terracotta tiles',
};
const SOCKETS: Partial<Record<RoomKind, string>> = {
  bedroom: 'socketsPerBedroom', master: 'socketsPerBedroom', living: 'socketsPerLivingRoom', 'living-kitchen': 'socketsPerLivingRoom',
  kitchen: 'socketsPerKitchen',
};

export function billOfMaterials(d: Design, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): MaterialLine[] {
  const m = cfg.materials;
  const H = d.storeyHeightM;
  // Every block counts, and a round or triangular house is measured as it stands.
  const fpArea = sumOf(d.blocks, (b) => blockArea(d, b));
  const allFloors = sumOf(d.blocks, (b) => blockArea(d, b) * b.storeys);
  const lines: MaterialLine[] = [];
  // A bare string is the search words; lines with nothing to buy are left out.
  const add = (
    key: string, section: MaterialLine['section'], name: string, unit: string, quantity: number, basis: string, shop: string | MaterialLine['shop'],
    provisional?: true,
  ) => {
    if (quantity > 0) {
      lines.push({ key, section, name, unit, quantity, basis, shop: typeof shop === 'string' ? { q: shop } : shop, ...(provisional && { provisional }) });
    }
  };

  // Wall lengths and net areas per type (openings deducted).
  const outs = bends(d.shape) ? d.blocks.filter((b) => b.kind === 'outbuilding') : [];
  const wallLen = (w: Wall) => trueLength(outs.some((b) => onRect(b, w)) && !d.blocks.some((b) => b.kind === 'house' && onRect(b, w)) ? undefined : d.shape, w);
  const len = (pred: (w: Wall) => boolean) => sumOf(d.walls.filter(pred), wallLen);
  // How much longer each opening is on a bent wall.
  const stretch = new Map(d.openings.map((o) => [o, bends(d.shape)
    ? trueLength(shapeOf(d, d.rooms.find((r) => r.id === o.roomId)?.block ?? ''), o) / Math.max(1e-6, o.to - o.from) : 1]));
  const openArea = (external: boolean) => sumOf(d.openings.filter((o) => o.external === external),
    (o) => sumOf(openingHeadBands(o), (band) => (band.to - band.from) * (band.head - o.sillM)) * stretch.get(o)!);
  const intLen = len((w) => !w.external);
  const groundLen = len((w) => w.storey === 0);
  const extArea = len((w) => w.external) * H - openArea(true);
  const intArea = intLen * H - openArea(false);
  const topExtLen = len((w) => w.external && d.blocks.some((b) => onRect(b, w) && w.storey === b.storeys - 1));
  const parapetArea = d.roof.kind === 'flat' || d.roof.kind === 'hidden' ? topExtLen * d.roof.parapetM : 0;
  // Sloped planes take the covering; upright faces (gable ends, infill under shed and butterfly roofs) are blockwork.
  const roofPlanesAll = roofParts(d).flatMap((q) => q.planes.map((plane) => ({
    plane, m2: bends(shapeOf(d, q.blockId)) ? bentArea(d.shape, plane) : planeArea(plane),
  })));
  const roofM2 = (upright: boolean) => sumOf(roofPlanesAll.filter((p) => isVerticalPlane(p.plane) === upright), (p) => p.m2);
  const roofArea = roofM2(false);
  const gableArea = roofM2(true);
  const perM2 = 1 / (m.block.faceLengthM * m.block.faceHeightM);
  const waste = 1 + m.block.wastePct / 100;
  const foundationArea = groundLen * m.foundation.coursesBelowDpc * m.block.faceHeightM;
  const blocksExt = Math.ceil((extArea + parapetArea + gableArea + foundationArea) * perM2 * waste);
  const blocksInt = Math.ceil(intArea * perM2 * waste);

  // Concrete volumes (1:2:4 unless configured otherwise).
  const vUpperSlabs = (allFloors - fpArea) * d.slabM + (d.roof.kind === 'flat' ? fpArea * d.slabM : 0);
  const allWallLen = len(() => true);
  const perimeter = len((w) => w.external && w.storey === 0);
  const columns = Math.ceil(perimeter / m.columnSpacingM) + (d.storeys > 1 ? Math.ceil(intLen / d.storeys / (m.columnSpacingM * 2)) : 0);
  const lintelLen = d.openings.reduce((sum, o) => sum + (o.to - o.from) * stretch.get(o)! + 0.3, 0);
  const stairs = d.storeys - 1;
  const vStair = stairs * cfg.stair.widthM * Math.hypot(cfg.stair.minRunM, H) * 0.2;
  const vConcrete = groundLen * m.foundation.widthM * m.foundation.depthM + fpArea * d.slabM + vUpperSlabs + allWallLen * m.ringBeamM * m.ringBeamM
    + columns * m.ringBeamM * m.ringBeamM * H * d.storeys + lintelLen * m.ringBeamM * m.ringBeamM + vStair;

  const [c, s, g] = m.concreteMix; const parts = c + s + g;
  const dryC = vConcrete * m.dryFactor.concrete;
  const part = (x: number) => (dryC * x) / parts;
  const dryMortar = (blocksExt * m.mortarM3PerBlock.external + blocksInt * m.mortarM3PerBlock.internal) * m.dryFactor.mortar;
  const cementMortarM3 = dryMortar / (1 + m.mortarMix);
  // Plaster: both faces of internal walls, inside face of external walls; render outside.
  const plasterArea = intArea * 2 + extArea * 2 + (parapetArea + gableArea) * 2;
  const plasterM3 = plasterArea * m.plasterM * m.dryFactor.mortar;
  const cementPlasterM3 = plasterM3 / (1 + m.plasterMix);

  const bags = (m3: number) => Math.ceil((m3 * m.cementKgPerM3) / m.bagKg);
  const tonnes = (m3: number, t: number) => r1(Math.ceil(m3 * t * 2) / 2);

  add('excavation', 'substructure', 'Trench excavation', 'm³', r1(groundLen * m.foundation.widthM * m.foundation.excavationM),
    `${r1(groundLen)} m of ground-floor walls × ${m.foundation.widthM} m × ${m.foundation.excavationM} m deep`,
    { category: 'plant-hire', q: 'excavator' }, true);
  add('hardcore', 'substructure', 'Laterite filling (hardcore)', 'm³', r1(fpArea * m.hardcoreM), `${r1(fpArea)} m² floor × ${m.hardcoreM} m`,
    'laterite filling');
  add('dpm', 'substructure', 'Damp-proof membrane', 'm²', Math.ceil(fpArea * 1.1), 'Ground floor area + 10% laps', 'damp proof membrane');
  add('brc-mesh', 'substructure', 'BRC mesh (A142) for ground slab', 'm²', Math.ceil(fpArea * 1.1), 'Ground floor area + 10% laps',
    { category: 'reinforcement', q: 'BRC mesh' });

  add('cement', 'walls', 'Cement (50 kg bags)', 'bag', bags(part(c)) + bags(cementMortarM3) + bags(cementPlasterM3),
    `Concrete ${r1(vConcrete)} m³ at ${c}:${s}:${g}, block mortar 1:${m.mortarMix}, plaster and render 1:${m.plasterMix}`,
    { category: 'cement', q: 'cement', pack: { value: 50, unit: 'kg' } });
  add('blocks-9in', 'walls', `Sandcrete blocks, ${m.block.external}`, 'piece', blocksExt,
    `${r1(extArea + parapetArea + gableArea)} m² of outside walls${gableArea ? ' (with gable and roof infill walls)' : ''} `
      + `plus ${r1(foundationArea)} m² below ground, ${r2(perM2)} blocks/m² + ${m.block.wastePct}% waste`,
    { category: 'blocks', q: '9 inch block', attrs: { size: '9in' } });
  add('blocks-6in', 'walls', `Sandcrete blocks, ${m.block.internal}`, 'piece', blocksInt,
    `${r1(intArea)} m² of internal walls, ${r2(perM2)} blocks/m² + ${m.block.wastePct}% waste`,
    { category: 'blocks', q: '6 inch block', attrs: { size: '6in' } });
  add('sharp-sand', 'walls', 'Sharp sand', 'tonne', tonnes(part(s) + (dryMortar - cementMortarM3), m.sandTPerM3), 'Concrete and block-laying mortar',
    { category: 'sand-granite', q: 'sharp sand', attrs: { material: 'sharp-sand' } });
  add('plaster-sand', 'finishes', 'Plaster sand', 'tonne', tonnes(plasterM3 - cementPlasterM3, m.sandTPerM3),
    `${Math.round(plasterArea)} m² of plaster and render, ${m.plasterM * 1000} mm`,
    { category: 'sand-granite', q: 'plaster sand', attrs: { material: 'plaster-sand' } });
  add('granite', 'frame', 'Granite chippings ¾"', 'tonne', tonnes(part(g), m.graniteTPerM3),
    `Concrete ${r1(vConcrete)} m³ (foundations, slabs, columns, beams, lintels${stairs ? ', stair' : ''})`,
    { category: 'sand-granite', q: 'granite', attrs: { material: 'granite-3-4' } });

  // Reinforcement: columns, ring beams and lintels (4 × Y12 with R8 links at 200 mm), slabs and stairs by weight.
  const frameLen = columns * H * d.storeys + allWallLen + lintelLen;
  const y12Len = frameLen * 4;
  const slabKg = vUpperSlabs * m.rebarKgPerM3.slab + vStair * m.rebarKgPerM3.stair;
  const bw = 1 + m.bar.wastePct / 100;
  add('rebar-y12', 'frame', 'Reinforcement bars, 12 mm', 'piece', Math.ceil(((y12Len + slabKg / m.bar.y12KgPerM) * bw) / m.bar.lengthM),
    `${columns} columns, ${Math.round(allWallLen)} m of ring beams, lintels${slabKg ? ` and ${Math.round(slabKg)} kg for slabs and stairs` : ''}`
      + `; ${m.bar.lengthM} m lengths`,
    { category: 'reinforcement', q: '12mm' });
  add('rebar-r8', 'frame', 'Reinforcement bars, 8 mm (links)', 'piece', Math.ceil(((frameLen / 0.2) * 0.8 * bw) / m.bar.lengthM),
    `Links at 200 mm in columns, beams and lintels; ${m.bar.lengthM} m lengths`, { category: 'reinforcement', q: '8mm' });
  add('binding-wire', 'frame', 'Binding wire', 'roll', Math.max(1, Math.ceil((y12Len * m.bar.y12KgPerM) / 1000 / 0.5)),
    'About one 20 kg roll per 500 kg of bars', { category: 'reinforcement', q: 'binding wire' });

  const o = d.roof.overhangM;
  const kind = d.roof.kind;
  if (kind === 'flat') {
    add('waterproofing', 'roof', 'Roof waterproofing membrane', 'm²', Math.ceil(fpArea * 1.15), 'Roof slab + 15% upstands and laps', 'waterproofing membrane');
  } else {
    const fin = ROOF_FINISHES[d.roof.finish];
    const area = roofArea * 1.08;
    add(d.roof.finish === 'aluminium' ? 'roofing-sheets' : `roofing-${d.roof.finish}`, 'roof', fin.name, fin.unit,
      fin.unit === 'piece' ? Math.ceil(area / fin.m2PerPiece!) : Math.ceil(area),
      `${ROOF_OPTIONS[kind].label} roof at ${Math.round(roofPitchDeg(d.roof))}°, ${r1(roofArea)} m² of slopes`
        + `${d.blocks.length > 1 ? ` over ${d.blocks.length} blocks` : ''}`
        + `${kind === 'hidden' ? ', behind the parapets' : `, ${o} m overhang`}, + 8% laps`
        + `${fin.m2PerPiece ? `; about ${r1(1 / fin.m2PerPiece)} per m²` : ''}`,
      fin.shop);
    // Rafters at fixed spacing, purlins or battens to suit the covering, a wall plate on every outside wall.
    const tiles = fin.battenM < 0.5;
    add('timber-2x4', 'roof', 'Timber 2" × 4" (rafters, wall plate)', 'piece',
      Math.ceil((roofArea / m.timber.rafterSpacingM / m.timber.pieceLengthM) * 1.1) + Math.ceil(perimeter / m.timber.pieceLengthM),
      `Rafters at ${m.timber.rafterSpacingM} m over ${Math.round(roofArea)} m² of roof, plus the wall plate; ${m.timber.pieceLengthM} m lengths`,
      '2x4 timber');
    add('timber-2x3', 'roof', tiles ? 'Timber battens 2" × 2" (for tiles)' : 'Timber 2" × 3" (purlins)', 'piece',
      Math.ceil((roofArea / fin.battenM / m.timber.pieceLengthM) * 1.1),
      `${tiles ? 'Battens' : 'Purlins'} at ${fin.battenM} m to suit ${fin.label.toLowerCase()}; ${m.timber.pieceLengthM} m lengths`,
      tiles ? '2x2 timber' : '2x3 timber');
    const along = sumOf(d.blocks, (b) => (b.ridge === 'x' ? trueWidth(shapeOf(d, b.id), b) : b.d));
    if (kind === 'hidden') {
      add('box-gutter', 'roof', 'Box gutter and downpipes (behind the parapets)', 'm', Math.ceil(topExtLen),
        'Along the inside of every parapet; outlets sized by the plumber', 'gutter', true);
    } else {
      add('fascia', 'roof', 'Fascia board', 'm', Math.ceil(d.blocks.reduce((sum, b) => sum + truePerimeter(shapeOf(d, b.id), b) + 8 * o, 0)), 'Roof edge',
        'fascia board');
    }
    if (kind === 'butterfly') {
      add('valley-gutter', 'roof', 'Valley gutter and outlets (butterfly roof)', 'm', Math.ceil(along + 2 * o * d.blocks.length),
        'Along the central valley of each block', 'gutter', true);
    }
    if (kind !== 'shed' && kind !== 'butterfly') {
      const gable = kind === 'gable';
      add('ridge-capping', 'roof', gable ? 'Ridge capping' : 'Ridge and hip capping', 'm', Math.ceil(along * (gable ? 1 : 1.8)),
        gable ? 'Along each ridge' : 'Along each ridge and hip', { category: 'roofing', q: 'ridge cap' });
    }
  }

  const doors = d.openings.filter((x) => x.kind === 'door');
  const extDoors = doors.filter((x) => x.external);
  const intDoors = doors.filter((x) => !x.external && !x.passage).length;
  const doubleDoors = doors.filter((x) => !x.external && x.passage === 'double').length;
  const windows = d.openings.filter((x) => x.kind === 'window');
  add('door-security', 'openings', 'Steel security doors (external)', 'piece', extDoors.length, extDoors.map((x) => x.label).join(', '), 'security door');
  add('door-flush', 'openings', 'Flush doors with frames (internal)', 'piece', intDoors, `${intDoors} internal doors`, 'flush door');
  add('door-double', 'openings', 'Double interior door sets', 'set', doubleDoors, `${doubleDoors} paired-leaf openings`, 'double interior door');
  add('windows', 'openings', 'Aluminium casement windows', 'm²', r1(sumOf(windows, (x) => (x.to - x.from) * stretch.get(x)! * (x.headM - x.sillM))),
    `${windows.length} windows`, 'aluminium window');

  const floorArea = sumOf(d.rooms.filter((r) => r.kind !== 'stair'), (r) => roomArea(d, r));
  const wallTile = sumOf(d.rooms.filter((r) => WET.has(r.kind) || r.kind === 'kitchen'),
    (r) => truePerimeter(shapeOf(d, r.block), r) * m.tile.wetWallHeightM) * (1 - 0.1);
  const tileWaste = 1 + m.tile.wastePct / 100;
  add('floor-tiles', 'finishes', 'Floor tiles', 'm²', Math.ceil(floorArea * tileWaste), `${r1(floorArea)} m² of floors + ${m.tile.wastePct}%`, 'floor tiles');
  add('wall-tiles', 'finishes', 'Wall tiles (bathrooms and kitchen)', 'm²', Math.ceil(wallTile * tileWaste),
    `${m.tile.wetWallHeightM} m high in wet rooms and the kitchen`, 'wall tiles');
  add('tile-adhesive', 'finishes', 'Tile adhesive (20 kg bags)', 'bag', Math.ceil((floorArea + wallTile) / m.tile.adhesiveM2PerBag),
    `About ${m.tile.adhesiveM2PerBag} m² per bag`, 'tile adhesive');
  add('ceiling', 'finishes', 'PVC ceiling panels', 'm²', Math.ceil(allFloors * 1.05), 'Ceilings on every floor + 5%', 'pvc ceiling');
  const cladding = cladAreas(d); const cladM2 = sumOf(cladding, (x) => x.m2);
  const paintable = Math.max(0, extArea + parapetArea - cladM2);
  add('paint-emulsion', 'finishes', `Emulsion paint (${m.paint.bucketLitres} L buckets)`, 'bucket',
    Math.ceil((((intArea * 2 + extArea) * m.paint.coats) / m.paint.m2PerLitre.internal) / m.paint.bucketLitres),
    `${Math.round(intArea * 2 + extArea)} m² inside, ${m.paint.coats} coats`, 'emulsion paint');
  add('paint-exterior', 'finishes', `Exterior textured paint (${m.paint.bucketLitres} L buckets)`, 'bucket',
    Math.ceil(((paintable * m.paint.coats) / m.paint.m2PerLitre.external) / m.paint.bucketLitres),
    `${Math.round(paintable)} m² outside${cladM2 ? ` (${Math.round(cladM2)} m² of cladding left out)` : ''}, ${m.paint.coats} coats`, 'exterior paint');
  for (const x of cladding) {
    if (CLAD[x.material]) {
      add(`clad-${x.material}`, 'finishes', MATERIALS[x.material].label, 'm²', Math.ceil(x.m2 * 1.08), `${r1(x.m2)} m² of outside wall + 8% cutting`,
        CLAD[x.material]!, true);
    }
  }

  // Services: provisional counts per room, from the MEP values in config/buildability.json (brief 5.10), all unverified.
  const mep = (k: string) => bval('mep', k);
  const count = (...k: RoomKind[]) => d.rooms.filter((r) => k.includes(r.kind)).length;
  const wetRooms = d.rooms.filter((r) => WET.has(r.kind));
  const mepNote = ' (estimate: MEP values not yet checked by an engineer)';
  const lightM2 = mep('lightM2PerPoint');
  const lightPts = sumOf(d.rooms.filter((r) => r.kind !== 'store'), (r) => Math.max(1, Math.ceil(roomArea(d, r) / lightM2)));
  const socketPts = sumOf(d.rooms, (r) => {
    const k = SOCKETS[r.kind] ?? (r.kind === 'laundry' || r.kind === 'cinema' || HABITABLE.has(r.kind) ? 'socketsPerOtherRoom' : null);
    return k ? mep(k) : 0;
  });
  const perPoint = mep('cableMPerPoint');
  add('light-points', 'services', 'Light points (fittings, switches)', 'point', lightPts, `One per ${lightM2} m² of room, at least one per room${mepNote}`,
    'light fitting', true);
  add('sockets', 'services', 'Socket outlets', 'point', socketPts,
    `${mep('socketsPerBedroom')} per bedroom, ${mep('socketsPerLivingRoom')} in the living room, `
      + `${mep('socketsPerKitchen')} in the kitchen, ${mep('socketsPerOtherRoom')} in other rooms${mepNote}`, 'socket', true);
  add('cable', 'services', 'Electrical cable, 2.5 mm² (100 m coils)', 'coil', Math.max(2, Math.ceil((socketPts * perPoint) / 100)),
    `About ${perPoint} m per socket point${mepNote}`, '2.5mm cable', true);
  add('cable-lights', 'services', 'Electrical cable, 1.5 mm² (100 m coils)', 'coil', Math.max(1, Math.ceil((lightPts * perPoint) / 100)),
    `About ${perPoint} m per light point${mepNote}`, '1.5mm cable', true);
  // Public toilet rooms hold about one WC per 4 m²; flats and hotel rooms have their own bathrooms (and flats a kitchen).
  const flatsN = count('flat');
  const ownBaths = flatsN * (1 + Math.floor(d.brief.bedrooms / 2)) + count('guest-room');
  const wcs = sumOf(wetRooms, (r) => (r.kind === 'toilets' ? Math.max(2, Math.round((r.w * r.d) / 4)) : 1)) + ownBaths;
  add('wc-sets', 'services', 'WC sets', 'piece', wcs,
    `${wetRooms.length > 8 ? `${wetRooms.length} toilet and bathroom rooms` : wetRooms.map((r) => r.name).join(', ')}`
      + `${ownBaths ? `; ${ownBaths} in flats and guest rooms` : ''}`,
    'wc set');
  add('basins', 'services', 'Wash-hand basins', 'piece', wcs, 'One per WC', 'wash hand basin');
  add('showers', 'services', 'Shower sets', 'piece', wetRooms.filter((r) => r.kind !== 'wc' && r.kind !== 'toilets').length + ownBaths,
    'One per bathroom and ensuite', 'shower');
  add('kitchen-sink', 'services', 'Kitchen sink', 'piece', Math.max(1, flatsN + count('kitchen', 'living-kitchen')),
    flatsN ? 'One per flat and kitchen' : 'One', 'kitchen sink');
  add('pipes', 'services', 'PVC pipes and fittings (supply and waste)', 'm',
    Math.round(wetRooms.length * mep('pipeMPerWetRoom') + Math.max(1, count('kitchen', 'living-kitchen', 'laundry')) * mep('pipeMPerKitchen')),
    `${mep('pipeMPerWetRoom')} m per toilet or bathroom, ${mep('pipeMPerKitchen')} m per kitchen or laundry; sized by the plumber${mepNote}`, 'pvc pipe', true);
  add('water-tank', 'services', 'Water storage tank (2,000 L)', 'piece', 1, 'One', 'water tank');
  add('septic', 'services', 'Septic tank and soakaway', 'lot', 1, 'Sized by the engineer for the number of users',
    { category: 'trades', q: 'septic tank' }, true);

  // Porches, balconies, canopies, pergolas, screens and cladding (provisional: sized by the architect and engineer).
  const of = (...k: ElementKind[]) => (d.elements ?? []).filter((e) => k.includes(e.kind));
  const sum = (...k: ElementKind[]) => sumOf(of(...k), (e) => trueArea(d.shape, e));
  const long = (e: Rect) => (bends(d.shape) && e.w >= e.d ? trueWidth(d.shape, e) : Math.max(e.w, e.d));
  const faceM2 = (k: ElementKind) => sumOf(of(k), (e) => long(e) * (e.heightM ?? d.storeyHeightM));
  const balconyM2 = sum('balcony');
  if (balconyM2) {
    add('balcony-slabs', 'frame', 'Balcony slabs (reinforced concrete, 200 mm)', 'm³', r2(balconyM2 * 0.2),
      `${of('balcony').length} balcony slab(s), ${r1(balconyM2)} m² × 0.2 m`, { category: 'cement', q: 'ready mix concrete' }, true);
    add('balcony-railing', 'finishes', 'Balcony railing (glass or steel)', 'm',
      Math.ceil(of('balcony').reduce((s2, e) => s2 + long(e) + 2 * Math.min(e.w, e.d), 0)),
      'Open sides of each balcony', 'balcony railing', true);
  }
  const roofed = sum('porch', 'veranda');
  if (roofed) {
    add('porch-roof', 'roof', 'Porch and veranda roofs (slab or light roof)', 'm²', Math.ceil(roofed),
      `${of('porch', 'veranda').length} roofed outdoor area(s)`, { category: 'roofing', q: 'roofing sheet' }, true);
    add('porch-columns', 'frame', 'Porch and veranda columns', 'piece', sumOf(of('porch', 'veranda'), (e) => 2 + Math.max(0, Math.floor(long(e) / 3))),
      'Two outer columns plus one every 3 m', 'column', true);
  }
  add('canopies', 'roof', 'Entrance canopies', 'm²', Math.ceil(sum('canopy')), `${of('canopy').length} canopy(ies)`, 'canopy', true);
  add('pergolas', 'external', 'Pergolas (timber or steel)', 'm²', Math.ceil(sum('pergola')), `${of('pergola').length} pergola(s)`,
    { category: 'timber', q: 'pergola' }, true);
  add('screens', 'finishes', 'Louvre screens', 'm²', Math.ceil(faceM2('screen')), `${of('screen').length} screen(s), face area`, 'louvre', true);
  add('cladding', 'finishes', 'Feature wall cladding (stone, timber or brick)', 'm²', Math.ceil(faceM2('feature-wall')),
    `${of('feature-wall').length} feature wall(s), face area`, 'wall cladding', true);
  return lines;
}
