'use client';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { bends, gardenSteps, liftAt, liftOfBlock, liftOfElement, splitSteps, toPlan, MATERIALS, PORCH_DROP_M, isVerticalPlane, risingStairs, roofForm, roofParts, roofSurface, solidsFor, stairRail, stairRun, stairWell, type ArchElement, type BlockFinish, type Design, type MaterialKey, type Plot } from '@bw/domain';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { FurnishedFloor } from '../FurnishedFloor';
import { BoxBuilder, hash2, bentGeometry, warpOf } from './geometry';
import { clipTo, glassMaterial, patterned, roofMaterial, type Pattern } from './materials';
import { Plants, type Plant as Planted } from './plants';
import { isWarming, keepBusy } from './director';
import { PALETTE, toScene, typeOfBrief, useReducedMotion, type View } from './shared';

// ---------------------------------------------------------------- the building

/** Each storey rises in turn, then the roof settles on top. Transform-only, and instant under reduced motion and for stills. */
function useBuildUp(instant = false) {
  const refs = useRef<(THREE.Group | null)[]>([]);
  const start = useRef<number | null>(null);
  const reduce = useReducedMotion();
  const finished = useRef(false);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => { invalidate(); }, [invalidate]);
  useFrame(({ clock, gl }) => {
    if (finished.current || isWarming(gl)) return;
    if (start.current === null) start.current = clock.elapsedTime;
    const t = clock.elapsedTime - start.current;
    const last = refs.current.length * 0.55 + 0.75;
    if (reduce || instant || t > last) finished.current = true; else { keepBusy(gl); invalidate(); }
    refs.current.forEach((g, i) => {
      if (!g) return;
      const p = finished.current ? 1 : Math.min(1, Math.max(0, (t - i * 0.55) / 0.7));
      const e = 1 - (1 - p) ** 3;
      g.scale.y = Math.max(0.0001, e);
      g.visible = p > 0;
    });
  });
  return refs;
}


export interface Look {
  wall: string; wallInt: string; slab: string; plinth: string; band: string; bandProud: number; coping: string;
  frame: string; frameMetal: number; frameRough: number; door: string; sill: string; glass: string; spandrel: string;
  /** Office, hotel, shops, mixed use: full-height glazing reads continuous, with metal frames and dark spandrels. */
  commercial: boolean;
}

const STYLE_LOOK: Record<'modern' | 'classic' | 'tropical', Look> = {
  modern: {
    wall: '#f1eee8', wallInt: '#f7f5f0', slab: '#d8d4cc', plinth: '#3c3f43', band: '#e1ddd5', bandProud: 0.03, coping: '#33363a',
    frame: '#26292c', frameMetal: 0.45, frameRough: 0.45, door: '#30353a', sill: '#d4d0c8', glass: '#a9bcc6', spandrel: '#2c3840', commercial: false,
  },
  classic: {
    wall: '#eedfc1', wallInt: '#f7f1e4', slab: '#dbd2c0', plinth: '#a5977f', band: '#f6eedd', bandProud: 0.06, coping: '#f3ead7',
    frame: '#f5f2ea', frameMetal: 0, frameRough: 0.55, door: '#5a3920', sill: '#e7dbc2', glass: '#b0c0c6', spandrel: '#3a3f42', commercial: false,
  },
  tropical: {
    wall: '#f7f5ef', wallInt: '#faf8f3', slab: '#dcd7cd', plinth: '#857c6e', band: '#9a6a42', bandProud: 0.04, coping: '#e8e3d9',
    frame: '#8a5a36', frameMetal: 0, frameRough: 0.6, door: '#74482a', sill: '#9a6a42', glass: '#a8c0c2', spandrel: '#33403f', commercial: false,
  },
};

const COMMERCIAL = new Set(['office', 'hotel', 'mixed-use', 'shops']);

export function lookFor(design: Design): Look {
  const style = (['modern', 'classic', 'tropical'] as const).find((s) => s === design.brief.style) ?? 'modern';
  const base = STYLE_LOOK[style];
  const type = typeOfBrief(design) ?? '';
  if (COMMERCIAL.has(type)) {
    return { ...base, plinth: '#3f4348', band: '#d3d4d2', bandProud: 0.04, coping: '#555a61', frame: '#4a5057', frameMetal: 0.75, frameRough: 0.32, door: '#4a5057', glass: '#8fb0c2', commercial: true };
  }
  if (type === 'warehouse') return { ...base, wall: '#dfe2e4', plinth: '#55595e', band: '#c9cdd1', frame: '#4a5057', frameMetal: 0.7, frameRough: 0.35, door: '#5c6670' };
  return base;
}

export interface Part { mat: string; geo: THREE.BufferGeometry; cast: boolean; receive: boolean; /** Overhead (porch roofs, canopies, pergola tops): hidden on that storey's floor plan. */ over: boolean }
interface Plant { s: number; x: number; y: number; z: number; r: number; seed: number }


/** How each facade material reads: roughness, metalness, and its pattern as cladding and as solid members. */
const SURFACE: Record<MaterialKey, { rough: number; metal: number; clad: Pattern; solid: Pattern }> = {
  'render-white': { rough: 0.92, metal: 0, clad: 'render', solid: 'render' },
  'render-cream': { rough: 0.92, metal: 0, clad: 'render', solid: 'render' },
  'render-sand': { rough: 0.93, metal: 0, clad: 'render', solid: 'render' },
  'render-grey': { rough: 0.9, metal: 0, clad: 'render', solid: 'render' },
  'render-charcoal': { rough: 0.86, metal: 0, clad: 'render', solid: 'render' },
  stone: { rough: 0.88, metal: 0, clad: 'stone', solid: 'render' },
  brick: { rough: 0.9, metal: 0, clad: 'brick', solid: 'brick' },
  timber: { rough: 0.62, metal: 0, clad: 'boards', solid: 'grain' },
  concrete: { rough: 0.84, metal: 0, clad: 'concrete', solid: 'concrete' },
  'metal-dark': { rough: 0.36, metal: 0.65, clad: 'none', solid: 'none' },
  'tile-terracotta': { rough: 0.55, metal: 0, clad: 'tile', solid: 'tile' },
};
const MATERIAL_KEYS = Object.keys(MATERIALS) as MaterialKey[];
const isMaterial = (k: unknown): k is MaterialKey => typeof k === 'string' && Object.hasOwn(MATERIALS, k);

/** Model-mode tint of a material: half way to the plain wall colour, so features read without breaking the model look. */
const modelTint = (k: MaterialKey, wall: string) => '#' + new THREE.Color(MATERIALS[k].hex).lerp(new THREE.Color(wall), 0.45).getHexString();

const finishOf = (d: Design, blockId: string | undefined): BlockFinish | undefined => (d.finishes ?? []).find((f) => f.block === blockId);
/** The style's frames win over a timber accent on a modern house (dark slim frames); otherwise frames take the accent. */
const frameAccent = (d: Design, f: BlockFinish | undefined): MaterialKey | undefined =>
  f?.accent && isMaterial(f.accent) && !(f.accent === 'timber' && d.brief.style === 'modern') && !f.accent.startsWith('render-c') ? f.accent : undefined;

export function makeMaterials(photo: boolean, dark: boolean, look: Look, design: Design): Record<string, THREE.Material> {
  if (!photo) {
    const c = dark ? PALETTE.dark : PALETTE.light;
    const out: Record<string, THREE.Material> = {
      slab: new THREE.MeshStandardMaterial({ color: c.slab, roughness: 0.9 }),
      wallExt: new THREE.MeshStandardMaterial({ color: c.wallExt, roughness: 0.9 }),
      wallInt: new THREE.MeshStandardMaterial({ color: c.wallInt, roughness: 0.9 }),
      door: new THREE.MeshStandardMaterial({ color: c.door, roughness: 0.7 }),
      glass: new THREE.MeshPhysicalMaterial({ color: c.glass, transparent: true, opacity: 0.45, roughness: 0.1, metalness: 0.1 }),
      elem: new THREE.MeshStandardMaterial({ color: c.slab, roughness: 0.85 }),
      elemLight: new THREE.MeshStandardMaterial({ color: c.wallExt, roughness: 0.9 }),
      post: new THREE.MeshStandardMaterial({ color: dark ? '#a8a29e' : '#9c958c', roughness: 0.8 }),
      rail: new THREE.MeshPhysicalMaterial({ color: c.glass, transparent: true, opacity: 0.35, roughness: 0.1, metalness: 0.1, depthWrite: false }),
      soil: new THREE.MeshStandardMaterial({ color: dark ? '#4a3a2c' : '#7a5c42', roughness: 1 }),
      green: new THREE.MeshStandardMaterial({ color: dark ? '#4c7a3c' : '#86ad6c', roughness: 0.95 }),
    };
    for (const k of MATERIAL_KEYS) out[`mm:${k}`] = new THREE.MeshStandardMaterial({ color: modelTint(k, c.wallExt), roughness: 0.85 });
    return out;
  }
  const std = (color: string, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const out: Record<string, THREE.Material> = {
    wall: patterned(look.wall, 0.9, 0, 'render'),
    wallInt: patterned(look.wallInt, 0.95, 0, 'none'),
    slab: std(look.slab, 0.9),
    deck: patterned('#a9a59c', 0.95, 0, 'concrete'),
    ceiling: std('#f6f4ef', 0.95),
    ceilingLit: new THREE.MeshStandardMaterial({ color: '#fff3df', emissive: '#ffb46a', emissiveIntensity: 1.1, roughness: 0.95 }),
    clear: glassMaterial(look.glass, 1.5, 0.14),
    frost: new THREE.MeshStandardMaterial({ color: '#dfe7e8', roughness: 0.6, transparent: true, opacity: 0.9, emissive: '#ffc98c', emissiveIntensity: dark ? 0.45 : 0 }),
    curtain: patterned('#efe8db', 0.95, 0, 'cloth'), curtain2: patterned('#e2d9c8', 0.95, 0, 'cloth'),
    stairTread: patterned('#9a6a42', 0.5, 0, 'grain'), stairBase: std('#e9e4da', 0.9),
    plinth: std(look.plinth, 0.8),
    band: std(look.band, 0.85),
    coping: std(look.coping, 0.7, look.commercial ? 0.4 : 0),
    frame: std(look.frame, look.frameRough, look.frameMetal),
    door: std(look.door, 0.55),
    sill: std(look.sill, 0.7),
    porchTop: patterned('#b4afa5', 0.95, 0, 'concrete'),
    metal: std('#2a2d30', 0.35, 0.8),
    trim: std('#efeae0', 0.6),
    sillIn: std('#e2dcd0', 0.35),
    stone: patterned('#b9b1a4', 0.9, 0, 'concrete'),
    eave: std('#efece6', 0.8),
    spandrel: std(look.spandrel, 0.18, 0.5),
    // Lighter glass: less mirror-like, with a faint sky tint, so glass walls read as glass rather than dark slate.
    glass: new THREE.MeshStandardMaterial({ color: new THREE.Color(look.glass).multiplyScalar(0.55), metalness: 0.55, roughness: 0.04 }),
    glassLit: new THREE.MeshStandardMaterial({ color: '#ffe0ad', emissive: '#ffb563', emissiveIntensity: 1.5, roughness: 0.4 }),
    // Balustrade glass: clear, slightly green-grey, catching the sky.
    rail: glassMaterial('#c4d6d6', 1.2, 0.14),
    paving: patterned('#cfc7b8', 0.82, 0, 'pavers'),
    soil: std('#4a3829', 1),
    downlight: new THREE.MeshStandardMaterial({ color: '#fff4dc', emissive: '#ffd9a0', emissiveIntensity: dark ? 2.2 : 0.4, roughness: 0.4 }),
  };
  // At dusk the lamps are on: the rooms glow from inside.
  if (dark) { const w = out.wallInt as THREE.MeshStandardMaterial; w.emissive.set('#ffa65c'); w.emissiveIntensity = 0.34; for (const k of ['curtain', 'curtain2']) { const c = out[k] as THREE.MeshStandardMaterial; c.emissive.set('#ff9c52'); c.emissiveIntensity = 0.4; } }
  for (const k of MATERIAL_KEYS) {
    const f = SURFACE[k]; const hex = MATERIALS[k].hex;
    out[`m:${k}`] = patterned(hex, f.rough, f.metal, f.clad);
    out[`m:${k}:solid`] = patterned(hex, f.rough, f.metal, f.solid);
  }
  for (const f of design.finishes ?? []) {
    if (isMaterial(f.walls)) out[`wall:${f.block}`] = out[`m:${f.walls}`]!;
    if (isMaterial(f.base)) out[`plinth:${f.block}`] = out[`m:${f.base}`]!;
    const fa = frameAccent(design, f);
    if (fa) out[`frame:${f.block}`] = fa === 'metal-dark' ? std(MATERIALS[fa].hex, 0.34, 0.7) : out[`m:${fa}:solid`]!;
  }
  return out;
}

/** True when the plan point lies inside a block that has the given storey. */
const insideBlock = (d: Design, x: number, y: number, storey: number) =>
  d.blocks.find((b) => storey < b.storeys && x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.d);

/** The block whose outline a wall (or other piece) on this storey sits on, within a small tolerance. */
const blockOn = (d: Design, x: number, y: number, storey: number) =>
  d.blocks.find((b) => storey < b.storeys && x >= b.x - 0.2 && x <= b.x + b.w + 0.2 && y >= b.y - 0.2 && y <= b.y + b.d + 0.2);

/** Which side of a wall line is outdoors: +1 toward larger plan coordinates, -1 toward smaller. */
function outward(d: Design, dir: 'h' | 'v', line: number, mid: number, storey: number): 1 | -1 {
  const probe = (off: number) => (dir === 'h' ? insideBlock(d, mid, line + off, storey) : insideBlock(d, line + off, mid, storey));
  return probe(0.35) && !probe(-0.35) ? -1 : 1;
}

/** Splits [from, to] round the holes, keeping the pieces. */
function runs(from: number, to: number, holes: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  let cur = from;
  for (const [a, b] of [...holes].sort((p, q) => p[0] - q[0])) {
    if (a > cur + 1e-3) out.push([cur, Math.min(a, to)]);
    cur = Math.max(cur, b);
  }
  if (to > cur + 1e-3) out.push([cur, to]);
  return out;
}

// ---------------------------------------------------------------- architectural elements

interface Sides { front: boolean; rear: boolean; left: boolean; right: boolean }

/** Which sides of an element's rectangle stand against the building on its storey (the rest are open). */
function attachedSides(d: Design, e: ArchElement): Sides {
  const s = Math.max(0, e.storey);
  const inside = (x: number, y: number) => d.blocks.some((b) => s < b.storeys && x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.d);
  const mx = e.x + e.w / 2, my = e.y + e.d / 2, p = 0.12;
  return { front: inside(mx, e.y - p), rear: inside(mx, e.y + e.d + p), left: inside(e.x - p, my), right: inside(e.x + e.w + p, my) };
}

/** Column (or post) positions: open outer corners, and every `spacing` metres or less along each open side. */
function postsFor(e: ArchElement, att: Sides, inset: number, spacing: number): [number, number][] {
  const x0 = e.x + inset, x1 = e.x + e.w - inset, y0 = e.y + inset, y1 = e.y + e.d - inset;
  const pts = new Map<string, [number, number]>();
  const put = (x: number, y: number) => pts.set(`${x.toFixed(2)},${y.toFixed(2)}`, [x, y]);
  const corners: [number, number, boolean][] = [[x0, y0, !att.front && !att.left], [x1, y0, !att.front && !att.right], [x1, y1, !att.rear && !att.right], [x0, y1, !att.rear && !att.left]];
  for (const [x, y, ok] of corners) if (ok) put(x, y);
  const edges: [boolean, number, number, number, number][] = [[!att.front, x0, y0, x1, y0], [!att.rear, x0, y1, x1, y1], [!att.left, x0, y0, x0, y1], [!att.right, x1, y0, x1, y1]];
  for (const [open, ax, ay, bx, by] of edges) {
    if (!open) continue;
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / spacing - 1e-6);
    for (let i = 1; i < n; i++) put(ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n);
  }
  return [...pts.values()];
}

/**
 * Every storey's merged geometry, one entry per material. Model mode draws exactly the massing model (walls, slabs,
 * plain openings, simple elements); photo mode swaps in each block's facade materials and adds frames, mullions,
 * sliding glass walls, sills, plinth, bands and copings, and detailed porches, balconies, canopies, pergolas and screens.
 */
/** Lets a test see every box before they are merged (to look for surfaces that share a plane). */
export const probe: { box?: (b: { s: number; mat: string; X: number; Y: number; Z: number; sx: number; sy: number; sz: number }) => void } = {};

export function buildParts(design: Design, plot: Plot, photo: boolean, look: Look, dusk: boolean, cutFloor: number | null, interior = false, leaves = true): { parts: Part[][]; plants: Plant[] } {
  const at = toScene(plot);
  const H = design.storeyHeightM;
  const top = design.storeys;
  const warp = warpOf(design, plot); const W2 = plot.widthM / 2, D2 = plot.depthM / 2;
  const split = design.shape?.kind === 'split' ? design.shape : null;
  /** How far a piece stands up with its wing (split-level houses). */
  const up = (X: number, Z: number) => (split ? liftAt(design, X + W2, D2 - Z) : 0);
  const builders = new Map<string, { s: number; mat: string; cast: boolean; over: boolean; b: BoxBuilder }>();
  const builder = (s: number, mat: string, cast: boolean, over: boolean) => {
    const k = `${s}|${mat}|${cast ? 1 : 0}|${over ? 1 : 0}`;
    let e = builders.get(k);
    if (!e) { e = { s, mat, cast, over, b: new BoxBuilder(warp) }; builders.set(k, e); }
    return e.b;
  };
  let still = false; // pieces placed at their own height
  let hung: number | null = null; // the lift of the element being drawn
  const add = (s: number, mat: string, X: number, Y: number, Z: number, sx: number, sy: number, sz: number, cast = true, over = false) => {
    if (split && !still) Y += hung ?? up(X, Z);
    probe.box?.({ s, mat, X, Y: Y + s * H, Z, sx, sy, sz });
    builder(s, mat, cast, over).add(X, Y, Z, sx, sy, sz);
  };
  /** A box in a wall's own frame: u along the wall, n across it (plan metres), z up from the storey's floor. */
  const place = (s: number, mat: string, dir: 'h' | 'v', u: number, n: number, z: number, su: number, sn: number, sz: number, cast = true) => {
    const [X, Z] = dir === 'h' ? at(u, n) : at(n, u);
    add(s, mat, X, z, Z, dir === 'h' ? su : sn, sz, dir === 'h' ? sn : su, cast);
  };
  /** A box by plan extents and absolute heights, drawn with storey `s`. */
  const box = (s: number, mat: string, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, over = false, cast = true) => {
    const [X, Z] = at((x0 + x1) / 2, (y0 + y1) / 2);
    add(s, mat, X, (z0 + z1) / 2 - s * H, Z, Math.abs(x1 - x0), Math.abs(z1 - z0), Math.abs(y1 - y0), cast, over);
  };
  /** A tall box cut at each floor level, so each piece hides and rises with its own storey. */
  const tall = (mat: string, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => {
    for (let s = Math.max(0, Math.floor(z0 / H + 1e-6)); s <= top; s++) {
      const a = Math.max(z0, s * H); const b = s === top ? z1 : Math.min(z1, (s + 1) * H);
      if (b - a > 1e-3) box(Math.min(s, top), mat, x0, x1, y0, y1, a, b);
      if (b >= z1 - 1e-6) break;
    }
  };
  const rod = (s: number, mat: string, p: [number, number, number], q: [number, number, number], t: number) => {
    const [ax, az] = at(p[0], p[1]); const [bx, bz] = at(q[0], q[1]);
    const l = split ? hung ?? Math.max(up(ax, az), up(bx, bz)) : 0; builder(s, mat, true, true).addSeg(ax, p[2] - s * H + l, az, bx, q[2] - s * H + l, bz, t);
  };
  const plants: Plant[] = [];
  const mainFinish = finishOf(design, design.blocks[0]?.id);
  const has = (k: string, fallback: string) => (photo && k ? k : fallback);
  const wallMat = (blockId: string | undefined) => (finishOf(design, blockId) && isMaterial(finishOf(design, blockId)!.walls) ? `wall:${blockId}` : 'wall');

  const stairs = design.rooms.filter((r) => r.kind === 'stair');
  const wells = (storey: number) => risingStairs(design.rooms).filter((r) => r.storey === storey - 1);
  if (split) {
    // The raised wing stands on a plinth; the gallery up to it has steps from the living level and a landing at the top.
    const g = design.blocks.find((q) => q.id === split.steps.block)!; const L = split.lift, f0 = design.slabM; still = true;
    const plinth = photo ? `plinth:${g.id}` : 'wallExt';
    for (const b of design.blocks.filter((q) => liftOfBlock(split, q.id) > 0)) { const t = 0.13; for (const [x0, x1, y0, y1] of [[b.x - t, b.x + b.w + t, b.y + b.d - t, b.y + b.d + t], [b.x - t, b.x + t, b.y - t, b.y + b.d + t], [b.x + b.w - t, b.x + b.w + t, b.y - t, b.y + b.d + t], ...(b === g ? [] : [[b.x - t, b.x + b.w + t, b.y - t, b.y + t]])] as [number, number, number, number][]) box(0, photo ? `plinth:${b.id}` : 'wallExt', x0, x1, y0, y1, -0.1, L + 0.02); }
    void plinth;
    box(0, 'slab', g.x, g.x + g.w, g.y - 0.12, split.steps.y, -0.1, f0);
    for (const st of splitSteps(design)) { box(0, 'stairBase', st.x, st.x + st.w, st.y, st.y + st.d + 0.001, 0, f0 + st.top - 0.035); box(0, 'stairTread', st.x, st.x + st.w, st.y - 0.015, st.y + st.d, f0 + st.top - 0.035, f0 + st.top); }
    box(0, 'slab', g.x, g.x + g.w, split.steps.y + split.steps.d, g.y + g.d + 0.12, L - 0.05, L + f0);
    // Above the hall the gallery is taller: the wall between them closes the difference, as does each raised wing's against lower rooms.
    box(0, photo ? 'wallInt' : 'wallExt', g.x, g.x + g.w, g.y - 0.11, g.y + 0.11, H - 0.02, H + L);
    rod(0, 'metal', [g.x + 0.16, split.steps.y, 0], [g.x + 0.16, split.steps.y + 0.01, 0], 0.001);
    for (const q of gardenSteps(design)) { box(0, photo ? 'stone' : 'slab', q.x, q.x + q.w, q.y, q.y + q.d, -0.1, q.top); }
    still = false;
  }
  for (const b of solidsFor(design)) {
    const s = b.storey;
    if (split && b.kind === 'slab' && s === 0) { const g = design.blocks.find((q) => q.id === split.steps.block)!; if (Math.abs(b.cx - g.x - g.w / 2) < 0.02 && Math.abs(b.cy - g.y - g.d / 2) < 0.02) continue; }
    if (photo && b.kind === 'slab') {
      const holes = s < top ? wells(s) : [];
      const deck = b.external ? 'deck' : 'slab';
      let pieces = [{ x0: b.cx - b.sx / 2, x1: b.cx + b.sx / 2, y0: b.cy - b.sy / 2, y1: b.cy + b.sy / 2 }];
      for (const h of holes) pieces = pieces.flatMap((q) => {
        const k = stairWell(design.rooms, h, H);
        const a0 = Math.max(q.x0, k.x0), a1 = Math.min(q.x1, k.x1), c0 = Math.max(q.y0, k.y0), c1 = Math.min(q.y1, k.y1);
        if (a1 <= a0 || c1 <= c0) return [q];
        return [{ ...q, x1: a0 }, { ...q, x0: a1 }, { x0: a0, x1: a1, y0: q.y0, y1: c0 }, { x0: a0, x1: a1, y0: c1, y1: q.y1 }].filter((k) => k.x1 - k.x0 > 1e-3 && k.y1 - k.y0 > 1e-3);
      });
      for (const q of pieces) box(s, deck, q.x0, q.x1, q.y0, q.y1, b.cz - b.sz / 2, b.cz + b.sz / 2);
      continue;
    }
    const [X, Z] = at(b.cx, b.cy);
    const blk = b.external || b.kind === 'parapet' ? blockOn(design, b.cx, b.cy, b.kind === 'parapet' ? s - 1 : s) : undefined;
    const mat = !photo
      ? (b.kind === 'slab' ? 'slab' : b.external || b.kind === 'parapet' ? 'wallExt' : 'wallInt')
      : b.kind === 'slab' ? 'slab'
        : b.external || b.kind === 'parapet' ? (look.commercial && (b.kind === 'lintel' || b.kind === 'sill') ? 'spandrel' : wallMat(blk?.id))
          : 'wallInt';
    if (s === cutFloor && b.kind !== 'slab') {
      // Cut at plan-reading height. The architectural solids used by drawings and quantities stay full height.
      const bottom = b.cz - b.sz / 2 - s * H;
      const top = Math.min(b.cz + b.sz / 2 - s * H, (s === 0 ? design.slabM : 0) + 0.95);
      if (top > bottom) add(s, mat, X, (bottom + top) / 2, Z, b.sx, top - bottom, b.sy);
    } else {
      add(s, mat, X, b.cz - s * H, Z, b.sx, b.sz, b.sy);
    }
    if (photo && b.kind === 'parapet') {
      // A coping on every parapet, a little wider than the wall.
      add(s, 'coping', X, b.cz + b.sz / 2 + 0.03 - s * H, Z, b.sx + 0.08, 0.06, b.sy + 0.08);
    }
  }

  // Wall ends meet on their centre lines: fill the outside corner so it is square, not notched.
  if (photo) {
    const ends = new Map<string, { w: (typeof design.walls)[number]; dirs: Set<string>; x: number; y: number }>();
    for (const w of design.walls.filter((k) => k.external)) for (const u of [w.from, w.to]) {
      const [x, y] = w.dir === 'h' ? [u, w.at] : [w.at, u]; const k = `${w.storey}|${x.toFixed(2)}|${y.toFixed(2)}`;
      const e = ends.get(k) ?? { w, dirs: new Set<string>(), x, y }; e.dirs.add(w.dir); ends.set(k, e);
    }
    for (const e of ends.values()) {
      const t = e.w.thickness / 2; const s = e.w.storey; const blk = insideBlock(design, e.x, e.y, s) ?? blockOn(design, e.x, e.y, s);
      const zb = s * H; const zt = s === cutFloor ? zb + (s === 0 ? design.slabM : 0) + 0.95 : zb + H;
      // Quarter by quarter: plaster where it stands in a room, the facade's material outdoors.
      if (e.dirs.size > 1) for (const qx of [-1, 1]) for (const qy of [-1, 1]) {
        const inRoom = interior && !!insideBlock(design, e.x + qx * t * 1.2, e.y + qy * t * 1.2, s);
        box(s, inRoom ? 'wallInt' : wallMat(blk?.id), qx < 0 ? e.x - t : e.x, qx < 0 ? e.x : e.x + t, qy < 0 ? e.y - t : e.y, qy < 0 ? e.y : e.y + t, zb, zt);
      }
    }
  }
  if (photo && interior) {
    for (const w of design.walls) {
      if (!w.external) continue;
      const s = w.storey; const sg = outward(design, w.dir, w.at, (w.from + w.to) / 2, s);
      const inner = w.at - sg * (w.thickness / 2 + 0.005);
      const f0 = s === 0 ? design.slabM : 0; const cut = s === cutFloor ? f0 + 0.95 : H;
      const here = design.openings.filter((o) => o.storey === s && o.dir === w.dir && Math.abs(o.at - w.at) < 1e-6 && o.from >= w.from - 1e-6 && o.to <= w.to + 1e-6).sort((a, b) => a.from - b.from);
      const strip = (a: number, b: number, z0: number, z1: number) => { const t1 = Math.min(z1, cut); if (b - a > 1e-3 && t1 - z0 > 1e-3) place(s, 'wallInt', w.dir, (a + b) / 2, inner, (z0 + t1) / 2, b - a, 0.012, t1 - z0, false); };
      let cur = w.from;
      // Plastered reveals from the inner face to the frame.
      for (const o of here) {
        const ra = Math.min(inner, w.at + sg * 0.04), rb = Math.max(inner, w.at + sg * 0.04); const zt = Math.min(o.headM, cut);
        if (zt > f0 + 0.05) { for (const u of [o.from + 0.005, o.to - 0.005]) place(s, 'wallInt', w.dir, u, (ra + rb) / 2, (Math.max(f0, o.sillM) + zt) / 2, 0.012, rb - ra, zt - Math.max(f0, o.sillM), false); if (o.headM < cut) place(s, 'wallInt', w.dir, (o.from + o.to) / 2, (ra + rb) / 2, o.headM - 0.005, o.to - o.from, rb - ra, 0.012, false); if (o.sillM > f0 && o.sillM < cut) place(s, 'sillIn', w.dir, (o.from + o.to) / 2, (ra + rb) / 2 - sg * 0.02, o.sillM + 0.008, o.to - o.from + 0.04, rb - ra + 0.05, 0.022, false); }
      }
      for (const o of here) { strip(cur, o.from, f0, H); strip(o.from, o.to, f0, o.sillM); strip(o.from, o.to, o.headM, H); cur = o.to; }
      strip(cur, w.to, f0, H);
    }
    // Skirting boards along every wall face in a room.
    for (const w of design.walls) {
      const s = w.storey; const f0 = s === 0 ? design.slabM : 0; const t = w.thickness / 2 + (w.external ? 0.012 : 0);
      const gaps = design.openings.filter((o) => o.storey === s && o.dir === w.dir && Math.abs(o.at - w.at) < 1e-6 && o.sillM < 0.12).map((o): [number, number] => [o.from - 0.04, o.to + 0.04]);
      for (const sd of [-1, 1]) {
        const n = w.at + sd * (t + 0.006);
        for (const [a, b] of runs(w.from + 0.08, w.to - 0.08, gaps)) {
          const m = (a + b) / 2; const [px, py] = w.dir === 'h' ? [m, w.at + sd * 0.3] : [w.at + sd * 0.3, m];
          if (b - a > 0.05 && design.rooms.some((r) => r.storey === s && r.kind !== 'stair' && px > r.x && px < r.x + r.w && py > r.y && py < r.y + r.d)) place(s, 'trim', w.dir, m, n, f0 + 0.05, b - a + 0.14, 0.012, 0.09, false);
        }
      }
    }
    for (const r of design.rooms) {
      const open = r.kind === 'stair' && wells(r.storey + 1).includes(r);
      const wet = r.kind === 'bathroom' || r.kind === 'ensuite' || r.kind === 'wc';
      if (!open) { const zc = (r.storey + 1) * H - (r.storey + 1 < top ? design.slabM : 0) - 0.015; box(r.storey, dusk && !wet ? 'ceilingLit' : 'ceiling', r.x, r.x + r.w, r.y, r.y + r.d, zc - 0.02, zc, true, true); }
      else {
        // The flights as the stair model has them: treads with a nosing, a soffit under them, a balustrade on the open side.
        const run = stairRun(design.rooms, r, H); const z0 = r.storey * H + (r.storey === 0 ? design.slabM : 0); const rise = (r.storey + 1) * H - z0;
        const cutZ = r.storey === cutFloor ? z0 + 1.1 : Infinity;
        const tread = (k: { x: number; y: number; w: number; d: number; up: number }) => {
          const zt = z0 + k.up * rise; if (zt > cutZ) return;
          const e = 0.012; box(r.storey, 'stairBase', k.x + e, k.x + k.w - e, k.y + e, k.y + k.d - e, Math.max(z0, zt - 0.3), zt - 0.035);
          box(r.storey, 'stairTread', k.x + (run.axis === 'x' ? -0.015 : e), k.x + k.w - (run.axis === 'x' ? -0.015 : e), k.y + (run.axis === 'y' ? -0.015 : e), k.y + k.d - (run.axis === 'y' ? -0.015 : e), zt - 0.035, zt);
        };
        run.steps.forEach(tread); if (run.landing) tread(run.landing);
        if (run.kind === 'folded' && r.storey !== cutFloor) {
          // Two sloping handrails with uprights between the flights, and a level rail upstairs.
          const n1 = run.steps.findIndex((k) => k.up > run.landing!.up); const fl = [run.steps.slice(0, n1), run.steps.slice(n1)];
          const inner = (k: { x: number; y: number; w: number; d: number }, first: boolean): [number, number] => (run.axis === 'x' ? [k.x + k.w / 2, first ? k.y + k.d - 0.03 : k.y + 0.03] : [first ? k.x + k.w - 0.03 : k.x + 0.03, k.y + k.d / 2]);
          fl.forEach((f, fi) => {
            if (f.length < 2) return; const lowV = run.axis === 'x' ? f[0]!.y : f[0]!.x; const first = lowV < (run.axis === 'x' ? r.y + r.d / 2 : r.x + r.w / 2) - 0.3; void fi;
            const p = (k: (typeof f)[number], up: number): [number, number, number] => { const [a, b] = inner(k, first); return [a, b, z0 + k.up * rise + up]; };
            rod(r.storey, 'metal', p(f[0]!, 0.9), p(f[f.length - 1]!, 0.9), 0.05);
            for (const k of f) { const a = p(k, 0), b = p(k, 0.9); box(r.storey, 'metal', a[0] - 0.01, a[0] + 0.01, a[1] - 0.01, a[1] + 0.01, a[2], b[2]); }
          });
        }
        const rail = stairRail(design.rooms, r, H);
        if (rail && r.storey + 1 !== cutFloor) {
          const z = (r.storey + 1) * H; const L = Math.hypot(rail.x1 - rail.x0, rail.y1 - rail.y0); const n = Math.max(2, Math.round(L / 0.12));
          rod(r.storey + 1, 'metal', [rail.x0, rail.y0, z + 0.95], [rail.x1, rail.y1, z + 0.95], 0.05);
          for (let k = 0; k <= n; k++) { const x = rail.x0 + ((rail.x1 - rail.x0) * k) / n, y = rail.y0 + ((rail.y1 - rail.y0) * k) / n; box(r.storey + 1, 'metal', x - 0.009, x + 0.009, y - 0.009, y + 0.009, z, z + 0.95); }
        }
      }
    }
  }

  const roomBlock = new Map(design.rooms.map((r) => [r.id, r.block]));
  const roomKind = new Map(design.rooms.map((r) => [r.id, r.kind]));
  for (const o of design.openings) {
    if (o.storey === cutFloor || o.passage === 'open' || o.passage === 'arch') continue;
    // In a walk the leaves hang on real hinges and are drawn there; their frames stay.
    const hung = !leaves && o.kind === 'door';
    const s = o.storey; const len = o.to - o.from; const h = o.headM - o.sillM; const mid = (o.from + o.to) / 2;
    if (o.passage === 'double') {
      const frame = photo ? 'frame' : 'door';
      const trim = 0.04;
      for (const end of [o.from + trim / 2, o.to - trim / 2]) place(s, frame, o.dir, end, o.at, h / 2, trim, 0.1, h);
      place(s, frame, o.dir, mid, o.at, h - trim / 2, len, 0.1, trim);
      if (hung) continue;
      const leaf = len / 2 - trim - 0.012;
      for (const sign of [-1, 1]) {
        const centre = mid + sign * (leaf / 2 + 0.012);
        place(s, 'door', o.dir, centre, o.at, (h - trim) / 2, leaf, 0.045, h - trim, false);
        place(s, frame, o.dir, mid + sign * 0.08, o.at + 0.04, 0.98, 0.025, 0.048, 0.13, false);
      }
      continue;
    }
    if (hung && !o.external) { if (photo) { for (const e of [o.from - 0.02, o.to + 0.02]) place(s, 'trim', o.dir, e, o.at, h / 2, 0.05, 0.19, h, false); place(s, 'trim', o.dir, mid, o.at, h + 0.02, len + 0.09, 0.19, 0.05, false); } continue; }
    if (!photo || !o.external) {
      place(s, o.kind === 'door' ? 'door' : 'glass', o.dir, mid, o.at, o.sillM + h / 2, len, o.kind === 'door' ? 0.05 : 0.02, h, false);
      continue;
    }
    const wall = design.walls.find((w) => w.storey === s && w.dir === o.dir && Math.abs(w.at - o.at) < 1e-6 && o.from >= w.from - 1e-6 && o.to <= w.to + 1e-6);
    const t = wall?.thickness ?? 0.225;
    const sg = outward(design, o.dir, o.at, mid, s);
    const face = o.at + sg * t / 2;
    const window = o.kind === 'window';
    // Floor-to-ceiling glass reads as sliding doors: slim frames, panes about 1.2 m, two tracks. Large windows get wide panes.
    const sliding = window && o.sillM < 0.3;
    const large = window && !sliding && len >= 1.7 && h >= 1.6;
    const blockId = roomBlock.get(o.roomId);
    const frame = finishOf(design, blockId) && frameAccent(design, finishOf(design, blockId)) ? `frame:${blockId}` : 'frame';
    const fw = sliding ? 0.045 : look.commercial ? 0.05 : 0.065; const fd = 0.09;
    const fn = face - sg * (fd / 2 + 0.03); // frames sit 3 cm back from the face
    const gn = face - sg * 0.08; // glass and door leaves inside the frame depth
    const glazed = window || look.commercial || len >= 1.4;
    const inRoom = roomKind.get(o.roomId);
    const frosted = interior && window && (inRoom === 'bathroom' || inRoom === 'ensuite' || inRoom === 'wc');
    const pane0 = frosted ? 'frost' : interior ? 'clear' : 'glass';
    if (interior && window && (inRoom === 'living' || inRoom === 'bedroom' || inRoom === 'master' || inRoom === 'dining' || inRoom === 'lounge' || inRoom === 'living-kitchen')) {
      // Curtains drawn back to each side, just inside the wall.
      const cn = o.at - sg * (t / 2 + 0.09); const cw = Math.min(0.55, len * 0.17); const z1c = o.headM + 0.12; const z0c = sliding ? (s === 0 ? design.slabM : 0) + 0.02 : Math.max((s === 0 ? design.slabM : 0) + 0.02, o.sillM - 0.25);
      for (const e of [o.from + cw / 2 - 0.12, o.to - cw / 2 + 0.12]) for (let k = 0; k < 5; k++) place(s, k % 2 ? 'curtain' : 'curtain2', o.dir, e + ((k - 2) * cw) / 5, cn + (k % 2 ? 0.02 : -0.01), (z0c + z1c) / 2, cw / 5 + 0.01, 0.05, z1c - z0c, true);
      place(s, 'frame', o.dir, mid, cn, z1c + 0.02, len + 0.4, 0.03, 0.03, false);
    }
    place(s, frame, o.dir, o.from + fw / 2, fn, o.sillM + h / 2, fw, fd, h);
    place(s, frame, o.dir, o.to - fw / 2, fn, o.sillM + h / 2, fw, fd, h);
    place(s, frame, o.dir, mid, fn, o.headM - fw / 2, len, fd, fw);
    if (window) place(s, frame, o.dir, mid, fn, o.sillM + (sliding ? 0.02 : fw / 2), len, fd, sliding ? 0.04 : fw);
    const u0 = o.from + fw, u1 = o.to - fw, z0 = o.sillM + (window ? (sliding ? 0.04 : fw) : 0), z1 = o.headM - fw;
    const iw = u1 - u0, ih = z1 - z0;
    if (iw <= 0.05 || ih <= 0.05 || hung) continue;
    if (glazed) {
      const pane = sliding ? 1.2 : large ? 1.5 : look.commercial ? 1.5 : window ? 1.05 : 0.9;
      const panes = Math.max(1, Math.round(iw / pane));
      if (sliding) {
        // Each leaf in its own track, its own slim stiles; the leaves overlap a few centimetres.
        for (let i = 0; i < panes; i++) {
          const a = u0 + (iw * i) / panes; const b = u0 + (iw * (i + 1)) / panes;
          const track = gn + sg * (i % 2 ? -0.025 : 0.02);
          const lit = !interior && dusk && hash2(s * 13.1 + o.from + i, o.at * 7.7 + o.to) < 0.7;
          place(s, lit ? 'glassLit' : pane0, o.dir, (a + b) / 2, track, (z0 + z1) / 2, b - a + 0.04, 0.02, ih, false);
          if (i > 0) place(s, frame, o.dir, a, fn, (z0 + z1) / 2, fw * 1.2, fd * 0.7, ih);
        }
        if (ih >= 2.75) place(s, frame, o.dir, mid, fn, z1 - 0.38, iw, fd * 0.7, fw * 0.8);
      } else {
        const lit = !interior && dusk && window && hash2(s * 13.1 + o.from, o.at * 7.7 + o.to) < 0.62;
        place(s, lit ? 'glassLit' : pane0, o.dir, mid, gn, (z0 + z1) / 2, iw, 0.02, ih, false);
        for (let i = 1; i < panes; i++) place(s, frame, o.dir, u0 + (iw * i) / panes, fn, (z0 + z1) / 2, fw * 0.8, fd * 0.8, ih);
        if (!large && ((window && !look.commercial && ih >= 1.25) || ih >= 2.6)) {
          const zt = z1 - Math.min(0.45, ih * 0.28);
          place(s, frame, o.dir, mid, fn, zt, iw, fd * 0.8, fw * 0.8);
        }
      }
    } else {
      // A panelled leaf with a long handle.
      place(s, 'door', o.dir, mid, gn, (z0 + z1) / 2, iw, 0.05, ih, true);
      for (const [a, b] of [[0.08, 0.36], [0.4, 0.68], [0.72, 0.94]] as const) place(s, 'door', o.dir, mid, gn + sg * 0.032, z0 + ih * (a + b) / 2, iw * 0.7, 0.016, ih * (b - a), false);
      place(s, 'metal', o.dir, o.to - fw - 0.09, gn + sg * 0.07, z0 + 1.05, 0.03, 0.03, 0.55, false);
      place(s, 'stone', o.dir, mid, face + sg * 0.14, 0.06, len + 0.3, 0.4, 0.12, true);
    }
    if (window && !sliding && !look.commercial) {
      // A projecting sill that throws a small shadow line under each window.
      place(s, 'sill', o.dir, mid, face - sg * 0.025, o.sillM - 0.02, len + 0.12, 0.15, 0.06);
    }
  }

  if (photo) {
    const pitched = design.roof.kind !== 'flat' && design.roof.kind !== 'hidden';
    const holes = (s: number, dir: 'h' | 'v', line: number, pred: (o: Design['openings'][number]) => boolean): [number, number][] =>
      design.openings.filter((o) => o.storey === s && o.dir === dir && Math.abs(o.at - line) < 1e-6 && pred(o)).map((o) => [o.from, o.to]);
    for (const w of design.walls) {
      if (!w.external || w.storey === cutFloor) continue;
      const s = w.storey; const t = w.thickness; const mid = (w.from + w.to) / 2;
      const sg = outward(design, w.dir, w.at, mid, s);
      const inner = w.at - sg * t / 2;
      const blk = w.dir === 'h' ? insideBlock(design, mid, w.at - sg * 0.35, s) : insideBlock(design, w.at - sg * 0.35, mid, s);
      const strip = (mat: string, zc: number, sz: number, proud: number, cuts: [number, number][]) => {
        const outer = w.at + sg * (t / 2 + proud);
        for (const [a, b] of runs(w.from, w.to, cuts)) {
          // Wrap the corners: a run that reaches the wall's end runs on to the outside face of the wall it meets.
          const a2 = Math.abs(a - w.from) < 1e-6 ? a - t / 2 - proud : a;
          const b2 = Math.abs(b - w.to) < 1e-6 ? b + t / 2 + proud : b;
          place(s, mat, w.dir, (a2 + b2) / 2, (inner + outer) / 2, zc, b2 - a2, Math.abs(outer - inner), sz);
        }
      };
      const plinth = blk && finishOf(design, blk.id)?.base && isMaterial(finishOf(design, blk.id)!.base) ? `plinth:${blk.id}` : 'plinth';
      if (s === 0) strip(plinth, 0.2, 0.5, 0.025, holes(0, w.dir, w.at, (o) => o.sillM < 0.5));
      else strip('band', -0.03, 0.3, look.bandProud, [...holes(s, w.dir, w.at, (o) => o.sillM < 0.15), ...holes(s - 1, w.dir, w.at, (o) => o.headM > H - 0.2)]);
      if (pitched && blk && s === blk.storeys - 1) strip('band', H - 0.14, 0.28, look.bandProud, holes(s, w.dir, w.at, (o) => o.headM > H - 0.3));
    }
  }

  // ------------------------------------------------ the architecture: porches, balconies, canopies, pergolas...
  const accent: MaterialKey = isMaterial(mainFinish?.accent) ? mainFinish!.accent! : 'timber';
  for (const [i, e] of (design.elements ?? []).entries()) {
    if (!(e.w > 0.01 && e.d > 0.01)) continue;
    hung = split ? liftOfElement(design, e) : null;
    const s = Math.min(Math.max(0, Math.round(e.storey)), top - 1);
    const att = attachedSides(design, e);
    const x0 = e.x, x1 = e.x + e.w, y0 = e.y, y1 = e.y + e.d;
    const z = s * H;
    const key: MaterialKey = isMaterial(e.material) ? e.material : accent;
    const solid = photo ? `m:${key}:solid` : 'post';
    const clad = photo ? `m:${key}` : `mm:${key}`;
    const near = design.blocks.find((b) => s < b.storeys && x1 >= b.x - 0.2 && x0 <= b.x + b.w + 0.2 && y1 >= b.y - 0.2 && y0 <= b.y + b.d + 0.2) ?? design.blocks[0];
    const render = has(wallMat(near?.id), 'elem');
    switch (e.kind) {
      case 'porch': case 'veranda': {
        // A roofed outdoor room: paved floor, slim columns, a thin roof slab at the storey height with a fascia.
        const zt = z + H - PORCH_DROP_M; const rt = 0.18; const ov = 0.15;
        const rx0 = x0 - (att.left ? 0 : ov), rx1 = x1 + (att.right ? 0 : ov), ry0 = y0 - (att.front ? 0 : ov), ry1 = y1 + (att.rear ? 0 : ov);
        box(s, has('paving', 'elemLight'), x0, x1, y0, y1, z, z + 0.12);
        if (photo) {
          // Steps down at the open front edge of a raised porch.
          if (!att.front) box(s, 'paving', x0 + 0.3, x1 - 0.3, y0 - 0.32, y0, z, z + 0.06);
          box(s, render, rx0, rx1, ry0, ry1, zt - rt, zt - 0.012, true);
          box(s, 'porchTop', rx0 + 0.02, rx1 - 0.02, ry0 + 0.02, ry1 - 0.02, zt - 0.012, zt, true, false);
          // Soffit: timber boarding under a timber porch, else a render ceiling with downlights.
          if (key === 'timber') box(s, 'm:timber', rx0 + 0.03, rx1 - 0.03, ry0 + 0.03, ry1 - 0.03, zt - rt - 0.025, zt - rt, true, false);
          const fasc = (a0: number, a1: number, b0: number, b1: number) => box(s, solid, a0, a1, b0, b1, zt - 0.26, zt + 0.03, true);
          if (!att.front) fasc(rx0 - 0.04, rx1 + 0.04, ry0 - 0.05, ry0);
          if (!att.rear) fasc(rx0 - 0.04, rx1 + 0.04, ry1, ry1 + 0.05);
          if (!att.left) fasc(rx0 - 0.05, rx0, ry0, ry1);
          if (!att.right) fasc(rx1, rx1 + 0.05, ry0, ry1);
          // Downlights along the middle of the ceiling, about every 1.6 m.
          const lx = e.w >= e.d; const L = lx ? e.w : e.d; const n = Math.max(1, Math.round(L / 1.6));
          const under = zt - rt - (key === 'timber' ? 0.025 : 0);
          for (let k = 0; k < n; k++) {
            const px = lx ? x0 + (e.w * (k + 0.5)) / n : x0 + e.w / 2; const py = lx ? y0 + e.d / 2 : y0 + (e.d * (k + 0.5)) / n;
            box(s, 'downlight', px - 0.06, px + 0.06, py - 0.06, py + 0.06, under - 0.012, under, true, false);
          }
        } else box(s, 'elem', rx0, rx1, ry0, ry1, zt - rt, zt, true);
        const cw = 0.2;
        for (const [px, py] of postsFor(e, att, 0.22, 3)) {
          box(s, solid, px - cw / 2, px + cw / 2, py - cw / 2, py + cw / 2, z + 0.12, zt - rt);
          if (photo) {
            const baseMat = key === 'timber' ? (isMaterial(finishOf(design, near?.id)?.base) ? `m:${finishOf(design, near?.id)!.base}` : 'm:stone') : solid;
            box(s, baseMat, px - 0.15, px + 0.15, py - 0.15, py + 0.15, z + 0.12, z + 0.5);
            box(s, solid, px - 0.14, px + 0.14, py - 0.14, py + 0.14, zt - rt - 0.08, zt - rt);
          }
        }
        break;
      }
      case 'balcony': {
        // A cantilevered slab at floor level with a glass balustrade on its open sides (metal shoe and handrail).
        const zt = z - 0.03; const rh = 1.1; const i0 = 0.05;
        box(s, render, x0, x1, y0, y1, z - 0.23, zt);
        if (photo) box(s, 'paving', x0 + 0.04, x1 - 0.04, y0 + 0.04, y1 - 0.04, zt, zt + 0.015, false, false);
        const rail = photo ? (key === 'timber' ? 'm:timber:solid' : 'm:metal-dark:solid') : 'elem';
        const lines: [number, number, number, number][] = []; // x0, x1, y0, y1 of each balustrade line
        const ya = att.front ? y0 : y0 + i0; const yb = att.rear ? y1 : y1 - i0;
        if (!att.front) lines.push([x0 + i0, x1 - i0, y0 + i0, y0 + i0]);
        if (!att.rear) lines.push([x0 + i0, x1 - i0, y1 - i0, y1 - i0]);
        if (!att.left) lines.push([x0 + i0, x0 + i0, ya, yb]);
        if (!att.right) lines.push([x1 - i0, x1 - i0, ya, yb]);
        for (const [a0, a1, b0, b1] of lines) {
          const th = (v0: number, v1: number, t: number): [number, number] => (Math.abs(v1 - v0) < 1e-6 ? [v0 - t / 2, v0 + t / 2] : [v0, v1]);
          const [gx0, gx1] = th(a0, a1, 0.016); const [gy0, gy1] = th(b0, b1, 0.016);
          box(s, 'rail', gx0, gx1, gy0, gy1, zt + 0.07, zt + rh - 0.04, false, false);
          const [hx0, hx1] = th(a0, a1, 0.05); const [hy0, hy1] = th(b0, b1, 0.05);
          box(s, rail, hx0, hx1, hy0, hy1, zt + rh - 0.05, zt + rh);
          if (photo) {
            const [sx0, sx1] = th(a0, a1, 0.06); const [sy0, sy1] = th(b0, b1, 0.06);
            box(s, rail, sx0, sx1, sy0, sy1, zt, zt + 0.08);
            for (const [px, py] of [[a0, b0], [a1, b1]] as const) box(s, rail, px - 0.025, px + 0.025, py - 0.025, py + 0.025, zt, zt + rh);
          }
        }
        break;
      }
      case 'canopy': {
        // A thin flat roof over the door, held by two slim tie rods back to the wall.
        const zc = z + (e.heightM ?? 2.4);
        const mat = photo ? solid : 'elem';
        box(s, mat, x0, x1, y0, y1, zc, zc + 0.15, true);
        if (photo) {
          box(s, 'downlight', (x0 + x1) / 2 - 0.08, (x0 + x1) / 2 + 0.08, (y0 + y1) / 2 - 0.08, (y0 + y1) / 2 + 0.08, zc - 0.012, zc, true, false);
          const rodMat = 'm:metal-dark:solid';
          const ends: [[number, number], [number, number]][] = att.rear ? [[[x0 + 0.12, y0 + 0.06], [x0 + 0.12, y1]], [[x1 - 0.12, y0 + 0.06], [x1 - 0.12, y1]]]
            : att.front ? [[[x0 + 0.12, y1 - 0.06], [x0 + 0.12, y0]], [[x1 - 0.12, y1 - 0.06], [x1 - 0.12, y0]]]
              : att.left ? [[[x1 - 0.06, y0 + 0.12], [x0, y0 + 0.12]], [[x1 - 0.06, y1 - 0.12], [x0, y1 - 0.12]]]
                : att.right ? [[[x0 + 0.06, y0 + 0.12], [x1, y0 + 0.12]], [[x0 + 0.06, y1 - 0.12], [x1, y1 - 0.12]]] : [];
          const hold = Math.min(zc + 1.15, z + H - 0.3);
          if (hold - zc > 0.45) for (const [[ox, oy], [wx, wy]] of ends) rod(s, rodMat, [ox, oy, zc + 0.15], [wx, wy, hold], 0.028);
        }
        break;
      }
      case 'pergola': {
        // Posts, beams on the open sides (a ledger on the wall) and parallel slats running away from the building.
        // Under the eaves when it stands against the house.
        const h = att.front || att.rear || att.left || att.right ? Math.min(e.heightM ?? 2.5, H - 0.48) : e.heightM ?? 2.5; const bd = 0.24;
        const mat = solid;
        const pw = 0.15;
        for (const [px, py] of postsFor(e, att, 0.12, 3)) box(s, mat, px - pw / 2, px + pw / 2, py - pw / 2, py + pw / 2, z, z + h - bd, false);
        const beam = (a0: number, a1: number, b0: number, b1: number) => box(s, mat, a0, a1, b0, b1, z + h - bd, z + h, true);
        if (!att.front) beam(x0, x1, y0 + 0.06, y0 + 0.18); else beam(x0, x1, y0, y0 + 0.08);
        if (!att.rear) beam(x0, x1, y1 - 0.18, y1 - 0.06); else beam(x0, x1, y1 - 0.08, y1);
        if (!att.front && !att.rear) {
          if (!att.left) beam(x0 + 0.06, x0 + 0.18, y0, y1);
          if (!att.right) beam(x1 - 0.18, x1 - 0.06, y0, y1);
        }
        const alongY = att.front || att.rear || (!att.left && !att.right && e.d <= e.w);
        const sp = photo ? 0.42 : 0.85; const st = 0.05; const sd = photo ? 0.16 : 0.12;
        const L = alongY ? e.w : e.d; const n = Math.max(2, Math.floor((L - 0.1) / sp) + 1);
        for (let k = 0; k < n; k++) {
          const u = (alongY ? x0 : y0) + 0.05 + ((L - 0.1) * k) / (n - 1);
          if (alongY) box(s, mat, u - st / 2, u + st / 2, y0 - (att.front ? 0 : 0.25), y1 + (att.rear ? 0 : 0.25), z + h - 0.02, z + h - 0.02 + sd, true);
          else box(s, mat, x0 - (att.left ? 0 : 0.25), x1 + (att.right ? 0 : 0.25), u - st / 2, u + st / 2, z + h - 0.02, z + h - 0.02 + sd, true);
        }
        if (photo) {
          // A few climbers at the posts, and a timber deck or paving under the frame.
          box(s, 'paving', x0, x1, y0, y1, z, z + 0.05, false, false);
          postsFor(e, att, 0.12, 3).slice(0, 2).forEach(([px, py], k) => plants.push({ s, x: px, y: py, z: z + 0.45, r: 0.45, seed: i * 7 + k }));
        }
        break;
      }
      case 'screen': {
        // Vertical louvre fins across a thin strip in front of the facade, with top and bottom rails.
        const long = e.w >= e.d; const L = long ? e.w : e.d; const T = Math.max(0.06, long ? e.d : e.w);
        const h = e.heightM ?? top * H; const zb = z; const zt = z + h;
        const ft = photo ? 0.035 : 0.05; const sp = photo ? 0.13 : 0.3;
        const n = Math.max(2, Math.floor((L - ft) / sp) + 1);
        for (let k = 0; k < n; k++) {
          const u = (long ? x0 : y0) + ft / 2 + ((L - ft) * k) / (n - 1);
          if (long) tall(solid, u - ft / 2, u + ft / 2, y0, y0 + T, zb, zt);
          else tall(solid, x0, x0 + T, u - ft / 2, u + ft / 2, zb, zt);
        }
        if (photo) for (const [a, b] of [[zb, zb + 0.06], [zt - 0.06, zt]] as const) {
          if (long) box(Math.min(top - 1, Math.floor(a / H)), solid, x0, x1, y0 + T * 0.2, y0 + T * 0.8, a, b);
          else box(Math.min(top - 1, Math.floor(a / H)), solid, x0 + T * 0.2, x0 + T * 0.8, y0, y1, a, b);
        }
        break;
      }
      case 'feature-wall': {
        // A cladding panel on the facade (stone, timber boards, brick...), standing a little proud with a dark reveal.
        const h = e.heightM ?? H;
        tall(clad, x0, x1, y0, y1, z, z + h);
        if (photo) {
          const lr = e.w >= e.d;
          const cap = (a0: number, a1: number, b0: number, b1: number) => box(Math.min(top - 1, Math.floor((z + h - 0.03) / H)), 'm:metal-dark:solid', a0, a1, b0, b1, z + h - 0.03, z + h);
          if (lr) cap(x0 - 0.01, x1 + 0.01, y0 - 0.01, y1); else cap(x0, x1 + 0.01, y0 - 0.01, y1 + 0.01);
        }
        break;
      }
      case 'planter': {
        // A low box with soil and planting.
        const h = e.heightM ?? 0.6; const t = Math.min(0.08, e.w / 4, e.d / 4);
        const pm = photo ? (isMaterial(e.material) ? `m:${e.material}` : 'm:concrete') : clad;
        box(s, pm, x0, x1, y0, y0 + t, z, z + h); box(s, pm, x0, x1, y1 - t, y1, z, z + h);
        box(s, pm, x0, x0 + t, y0 + t, y1 - t, z, z + h); box(s, pm, x1 - t, x1, y0 + t, y1 - t, z, z + h);
        box(s, photo ? 'soil' : 'green', x0 + t, x1 - t, y0 + t, y1 - t, z, z + h - (photo ? 0.06 : 0.02), false, false);
        const long = e.w >= e.d; const L = long ? e.w : e.d; const r = Math.min(0.42, (Math.min(e.w, e.d) / 2) * 1.05);
        const n = Math.max(1, Math.round(L / (r * 1.5)));
        for (let k = 0; k < n; k++) {
          const u = (k + 0.5) / n;
          plants.push({ s, x: long ? x0 + e.w * u : x0 + e.w / 2, y: long ? y0 + e.d / 2 : y0 + e.d * u, z: z + h + r * 0.15, r: r * (0.85 + hash2(i, k) * 0.3), seed: i * 11 + k });
        }
        break;
      }
      default: break;
    }
  }

  hung = null;
  const out: Part[][] = Array.from({ length: design.storeys + 1 }, () => []);
  for (const e of builders.values()) {
    const geo = e.b.geometry();
    if (geo && out[e.s]) out[e.s]!.push({ mat: e.mat, geo, cast: e.cast, receive: e.cast, over: e.over });
  }
  return { parts: out, plants: plants.map((q) => { if (!warp) return q; const [X, Z] = warp.at(q.x - W2, D2 - q.y); return { ...q, x: X + W2, y: D2 - Z }; }) };
}

export interface HouseProps {
  plot: Plot; design: Design; view: View; dark: boolean; photo: boolean; furnished?: boolean; fullWalls?: boolean; instant?: boolean;
  /** Draw the rooms behind the glass: plaster, ceilings, stairs, curtains and furniture on every floor. */
  interior?: boolean;
  /** False in a walk, where the door leaves swing. */
  leaves?: boolean;
  /** See-through, so what is inside the walls can be seen. */
  ghost?: boolean;
  /** Cut away on the near side of this plane, with the cut faces filled in. */
  clip?: THREE.Plane | null;
  /** Tapping a wall, base, accent or the roof. */
  onPick?: ((t: Picked) => void) | null;
}
export interface Picked { part: 'walls' | 'base' | 'accent' | 'roof'; block: string }
export function House({ plot, design, view, dark, photo, furnished, fullWalls, instant = false, interior = false, leaves = true, ghost = false, clip = null, onPick = null }: HouseProps) {
  const look = useMemo(() => lookFor(design), [design]);
  const dusk = photo && dark;
  const cutFloor = furnished && view !== 'outside' && !fullWalls ? view : null;
  const { parts, plants } = useMemo(() => buildParts(design, plot, photo, look, dusk, cutFloor, interior, leaves), [design, plot, photo, look, dusk, cutFloor, interior, leaves]);
  const mats = useMemo(() => { const m = makeMaterials(photo, dark, look, design); if (ghost) for (const [k, x] of Object.entries(m)) fade(x, k === 'slab' || k.startsWith('floor') ? 0.22 : 0.13); if (clip) for (const x of Object.values(m)) sliced(x, clip); return m; }, [photo, dark, look, design, ghost, clip]);
  const cap = useMemo(() => (clip ? new THREE.MeshBasicMaterial({ color: '#3b3834', side: THREE.BackSide, clippingPlanes: [clip] }) : null), [clip]);
  useEffect(() => () => cap?.dispose(), [cap]);
  useEffect(() => () => { for (const s of parts) for (const p of s) p.geo.dispose(); }, [parts]);
  useEffect(() => () => { for (const m of new Set(Object.values(mats))) m.dispose(); }, [mats]);
  const top = view === 'outside' ? design.storeys : view + 1; // storeys shown
  const showRoof = view === 'outside';
  const refs = useBuildUp(instant);
  const roof = useMemo(() => bentGeometry(roofGeometry(design, plot), warpOf(design, plot)), [design, plot]);
  const roofWalls = useMemo(() => bentGeometry(roofGeometry(design, plot, true), warpOf(design, plot)), [design, plot]);
  const trims = useMemo(() => (photo ? eaves(design, plot) : null), [photo, design, plot]);
  useEffect(() => () => { trims?.board?.dispose(); trims?.soffit?.dispose(); trims?.gutter?.dispose(); }, [trims]);
  useEffect(() => () => { roof?.dispose(); roofWalls?.dispose(); }, [roof, roofWalls]);
  const H = design.storeyHeightM;
  const at = toScene(plot);
  const c = dark ? PALETTE.dark : PALETTE.light;
  const covers = useMemo(() => {
    if (!photo) return null;
    // Where wings meet, a roof stops at the other wing: nothing of it shows inside that wing's rooms.
    const rects = bends(design.shape) ? [] : design.blocks.slice(0, 10).map((b) => { const [x0, z1] = at(b.x, b.y); const [x1, z0] = at(b.x + b.w, b.y + b.d); return { x0: x0 + 0.02, x1: x1 - 0.02, z0: z0 + 0.02, z1: z1 - 0.02, top: b.storeys * H + liftOfBlock(design.shape, b.id) - 0.01 }; });
    const f = finishOf(design, design.blocks[0]?.id); const key = f && isMaterial(f.walls) ? f.walls : null;
    const board = new THREE.Color(look.coping).lerp(new THREE.Color(design.roof.colour), 0.55);
    const made = {
      roof: clipTo(roofMaterial(design.roof.colour, design.roof.finish), rects),
      gable: clipTo(key ? patterned(MATERIALS[key].hex, SURFACE[key].rough, SURFACE[key].metal, SURFACE[key].clad) : patterned(look.wall, 0.9, 0, 'render'), rects),
      board: clipTo(new THREE.MeshStandardMaterial({ color: look.commercial ? look.coping : `#${board.getHexString()}`, roughness: 0.6, side: THREE.DoubleSide }), rects),
      soffit: clipTo(new THREE.MeshStandardMaterial({ color: '#f1eee8', roughness: 0.85, side: THREE.DoubleSide }), rects),
    };
    if (ghost) for (const m of Object.values(made)) fade(m, 0.08);
    if (clip) for (const m of Object.values(made)) sliced(m, clip);
    return made;
  }, [photo, design, plot, look, H, ghost, clip]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { for (const m of Object.values(covers ?? {})) m.dispose(); }, [covers]);
  const covering = covers?.roof ?? null;
  const planted = useMemo<Planted[][]>(() => Array.from({ length: design.storeys + 1 }, (_, s) => plants.filter((p) => p.s === s).map((p) => { const [X, Z] = toScene(plot)(p.x, p.y); return { x: X, z: Z, y: p.z - s * H - p.r * 0.55, size: p.r * 2.1, seed: p.seed, kind: 'shrub' as const }; })), [plants, design.storeys, plot, H]);
  const pad = photo ? '#b0a795' : c.pad;
  const gable = mats[`wall:${design.blocks[0]?.id}`] ?? mats.wall;
  const plantMat = mats.green;

  const tap = onPick ? (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 6) return;
    const [px, py] = toPlan(design.shape, e.point.x + plot.widthM / 2, plot.depthM / 2 - e.point.z); const s = Math.max(0, Math.min(design.storeys - 1, Math.floor((e.point.y - 0.02) / H)));
    const near = [...design.blocks].sort((a, b) => out2(a, px, py) - out2(b, px, py)); const block = (near.find((b) => s < b.storeys) ?? near[0])?.id; if (!block) return;
    const name = e.object.name; const part = name === 'roof' || name === 'eave' ? 'roof' : name.startsWith('plinth') ? 'base' : name.startsWith('m:') || name.startsWith('frame') || name === 'band' || name === 'porchTop' ? 'accent' : 'walls';
    e.stopPropagation(); onPick({ part, block: name.includes(':') && !name.startsWith('m:') ? name.slice(name.indexOf(':') + 1) : block });
  } : undefined;
  return (
    <group onClick={tap}>
      {design.parking.map((p, i) => { const [X, Z] = at(p.x + p.w / 2, p.y + p.d / 2); return (
        <mesh key={i} rotation-x={-Math.PI / 2} position={[X, 0.04, Z]} receiveShadow>
          <planeGeometry args={[p.w, p.d]} />
          <meshStandardMaterial color={pad} roughness={photo ? 0.9 : 1} />
        </mesh>
      ); })}
      {parts.map((storey, s) => (
        // Each storey's group scales from its own floor level.
        <group key={s} ref={(g) => { refs.current[s] = g; }} position={[0, s * H, 0]} visible={instant}>
          {(s < top || (s === design.storeys && showRoof)) && storey.filter((p) => !p.over || view === 'outside' || s < view).map((p) => (
            <mesh key={`${p.mat}${p.cast ? 1 : 0}${p.over ? 1 : 0}`} name={p.mat} geometry={p.geo} material={mats[p.mat] ?? mats.wall ?? mats.wallExt} castShadow={p.cast && !ghost} receiveShadow={p.receive && !ghost} />
          ))}
          {!ghost && ((furnished && view === s) || (interior && view === 'outside')) && s < design.storeys && <FurnishedFloor design={design} floor={s} lit={dusk} ceiling={view !== s && !ghost} ghost={ghost} clip={clip} />}
          {cap && (s < top || (s === design.storeys && showRoof)) && storey.filter((p) => !['clear', 'rail', 'frost', 'glass', 'glassLit'].includes(p.mat)).map((p) => <mesh key={`cap${p.mat}${p.cast ? 1 : 0}${p.over ? 1 : 0}`} geometry={p.geo} material={cap} />)}
          {s < top && photo && !ghost && planted[s]!.length > 0 && <Plants items={planted[s]!} />}
          {s < top && !photo && plants.filter((p) => p.s === s).map((p) => {
            const [X, Z] = at(p.x, p.y);
            return <mesh key={p.seed} material={plantMat} position={[X, p.z - s * H, Z]} scale={[p.r, p.r * 0.8, p.r]} castShadow><icosahedronGeometry args={[1, 2]} /></mesh>;
          })}
          {s === design.storeys && showRoof && roof && (
            <mesh name="roof" geometry={roof} position={[0, -s * H, 0]} castShadow={!ghost} receiveShadow={photo && !ghost} material={covering ?? undefined}>
              {!covering && <meshStandardMaterial color={design.roof.colour} side={THREE.DoubleSide} roughness={design.roof.finish === 'concrete-tile' ? 0.85 : 0.55} metalness={design.roof.finish === 'concrete-tile' ? 0 : 0.25} />}
            </mesh>
          )}
          {s === design.storeys && showRoof && trims && covers && (
            <group position={[0, -s * H, 0]}>
              {trims.board && <mesh name="eave" geometry={trims.board} material={covers.board} castShadow receiveShadow />}
              {trims.gutter && <mesh geometry={trims.gutter} material={covers.board} castShadow receiveShadow />}
              {trims.soffit && <mesh geometry={trims.soffit} material={covers.soffit} castShadow receiveShadow />}
            </group>
          )}
          {s === design.storeys && showRoof && roofWalls && (
            photo
              ? <mesh geometry={roofWalls} position={[0, -s * H, 0]} material={covers?.gable ?? gable} castShadow receiveShadow />
              : (
                <mesh geometry={roofWalls} position={[0, -s * H, 0]} castShadow receiveShadow>
                  <meshStandardMaterial color={c.wallExt} side={THREE.DoubleSide} roughness={0.9} />
                </mesh>
              )
          )}
        </group>
      ))}
    </group>
  );
}

function sliced(m: THREE.Material, plane: THREE.Plane) { m.clippingPlanes = [plane]; m.clipShadows = true; m.needsUpdate = true; }
function fade(m: THREE.Material, opacity: number) { m.transparent = true; m.opacity = opacity; m.depthWrite = false; m.needsUpdate = true; }

/** The roof slopes, or (walls = true) the upright gable and infill faces under them. */
function roofGeometry(design: Design, plot: Plot, walls = false): THREE.BufferGeometry | null {
  const planes = roofSurface(design).filter((p) => isVerticalPlane(p) === walls);
  if (!planes.length) return null;
  const at = toScene(plot);
  const pos: number[] = []; const uv: number[] = [];
  for (const poly of planes) {
    const pts = poly.map(([x, y, z]) => { const [X, Z] = at(x, y); return [X, z, Z] as const; });
    // Along the eave and up the slope, in metres, so coverings run the right way on every plane.
    const a = new THREE.Vector3(...pts[0]!); const n = new THREE.Vector3();
    for (let i = 1; i + 1 < pts.length && n.lengthSq() < 1e-9; i++) n.crossVectors(new THREE.Vector3(...pts[i]!).sub(a), new THREE.Vector3(...pts[i + 1]!).sub(a));
    n.normalize(); if (n.y < 0) n.negate();
    const u = new THREE.Vector3(0, 1, 0).cross(n); if (u.lengthSq() < 1e-6) u.set(1, 0, 0); u.normalize();
    const w = n.clone().cross(u);
    for (let i = 1; i + 1 < pts.length; i++) for (const p of [pts[0]!, pts[i]!, pts[i + 1]!]) { pos.push(p[0], p[1], p[2]); uv.push(p[0] * u.x + p[1] * u.y + p[2] * u.z, p[0] * w.x + p[1] * w.y + p[2] * w.z); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}


/** Fascia boards, gutters and flat soffits along the roof's outside edges (a hidden roof has none). */
const out2 = (b: { x: number; y: number; w: number; d: number }, x: number, y: number) => Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.d));

function eaves(design: Design, plot: Plot): { board: THREE.BufferGeometry | null; soffit: THREE.BufferGeometry | null; gutter: THREE.BufferGeometry | null } | null {
  if (design.roof.kind === 'hidden' || design.roof.kind === 'flat') return null;
  const at = toScene(plot); let raise = 0; const V = ([x, y, z]: [number, number, number]) => { const [X, Z] = at(x, y); return new THREE.Vector3(X, z + raise, Z); };
  const warp = warpOf(design, plot);
  const board: number[] = []; const soffit: number[] = []; const gutter = new BoxBuilder(warp);
  const quad = (out: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => { for (const p of [a, b, c, a, c, d]) out.push(p.x, p.y, p.z); };
  const form = roofForm(design);
  if (form) {
    const dep = 0.17;
    const all = new BoxBuilder(warp);
    for (const e of form.eaves) {
      const [X, Z] = at((e.x0 + e.x1) / 2, (e.y0 + e.y1) / 2); const L = Math.hypot(e.x1 - e.x0, e.y1 - e.y0); const along = e.ny !== 0;
      // A fascia board under the edge, mitred by running on, and a gutter in front of it.
      all.add(X + e.nx * 0.01, e.z - dep / 2 + 0.02, Z - e.ny * 0.01, along ? L + 0.02 : 0.022, dep, along ? 0.022 : L + 0.02);
      gutter.add(X + e.nx * 0.08, e.z - 0.05, Z - e.ny * 0.08, along ? L + 0.1 : 0.1, 0.09, along ? 0.1 : L + 0.1);
    }
    const under = new BoxBuilder(warp);
    for (const r of form.soffits) { const [X, Z] = at(r.x + r.w / 2, r.y + r.d / 2); under.add(X, r.z - 0.135, Z, r.w, 0.012, r.d); }
    return { board: all.geometry(), soffit: under.geometry(), gutter: gutter.geometry() };
  }
  for (const part of roofParts(design)) {
    const block = design.blocks.find((b) => b.id === part.blockId); if (!block) continue;
    raise = liftOfBlock(design.shape, block.id);
    const c = V([block.x + block.w / 2, block.y + block.d / 2, 0]);
    const slopes = part.planes.filter((p) => !isVerticalPlane(p));
    const count = new Map<string, number>(); const key = (a: number[], b: number[]) => [a, b].map((p) => p.map((v) => v.toFixed(2)).join(',')).sort().join('|');
    for (const p of slopes) p.forEach((a, i) => { const k = key(a, p[(i + 1) % p.length]!); count.set(k, (count.get(k) ?? 0) + 1); });
    for (const p of slopes) p.forEach((a0, i) => {
      const b0 = p[(i + 1) % p.length]!; if (count.get(key(a0, b0)) !== 1) return;
      const a = V(a0), b = V(b0); if (a.distanceTo(b) < 0.05) return;
      const dep = 0.17; const up = 0.02; const dy = new THREE.Vector3(0, 1, 0);
      const dir = b.clone().sub(a).setY(0).normalize(); const out = new THREE.Vector3(dir.z, 0, -dir.x); const mid = a.clone().add(b).multiplyScalar(0.5);
      if (out.dot(mid.clone().sub(c).setY(0)) < 0) out.negate();
      const o1 = out.clone().multiplyScalar(0.012);
      quad(board, a.clone().addScaledVector(dy, up).add(o1), b.clone().addScaledVector(dy, up).add(o1), b.clone().addScaledVector(dy, -dep).add(o1), a.clone().addScaledVector(dy, -dep).add(o1));
      quad(board, a.clone().addScaledVector(dy, -dep).add(o1), b.clone().addScaledVector(dy, -dep).add(o1), b.clone().addScaledVector(dy, -dep).addScaledVector(out, -0.02), a.clone().addScaledVector(dy, -dep).addScaledVector(out, -0.02));
      if (Math.abs(a.y - b.y) < 0.01 && Math.abs(a.y - raise - block.storeys * design.storeyHeightM) < 0.05) {
        const w = -design.roof.overhangM - 0.12; const lo = -0.14;
        quad(soffit, a.clone().addScaledVector(dy, lo), b.clone().addScaledVector(dy, lo), b.clone().addScaledVector(dy, lo).addScaledVector(out, w), a.clone().addScaledVector(dy, lo).addScaledVector(out, w));
        const g = mid.clone().addScaledVector(out, 0.07); const L = a.distanceTo(b);
        gutter.add(g.x, g.y - 0.05, g.z, Math.abs(dir.x) > 0.5 ? L : 0.11, 0.09, Math.abs(dir.x) > 0.5 ? 0.11 : L);
      }
    });
  }
  const geo = (p: number[]) => { if (!p.length) return null; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.computeVertexNormals(); return g; };
  return { board: bentGeometry(geo(board), warp), soffit: bentGeometry(geo(soffit), warp), gutter: gutter.geometry() };
}
