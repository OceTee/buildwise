'use client';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { bends, groundBox, liftAt, toGround, trueArea, bearingOf, roofSurface, type AirFlow, type CompassPoint, type Design, type Environment, type Landscape, type Plot, type ServiceSystem, type ServicesLayout, type SunFloor, type roofRunoff } from '@bw/domain';
import { softwareGl } from '@/lib/gpu';
import { Director, setIndoor } from './scene/director';
import { ModelGrounds, PhotoGrounds } from './scene/grounds';
import { House, lookFor, type Picked } from './scene/house';
import { Exposure, FloorLighting, PhotoLighting, type SunPlace } from './scene/light';
import { Site } from './scene/plot';
import { toScene, typeOfBrief, useReducedMotion, type View } from './scene/shared';
import { Rain, SunMap, WindFlow } from './scene/sims';
import { Systems } from './scene/systems';
import { Weather } from './scene/weather';
import { Clipping, Inspect, Measure, cutPlane, type Cut } from './scene/tools';
import { PhotoSite, type Sight } from './scene/site';
import { Walk, type WalkProps } from './scene/walk';

/**
 * A true-scale model of the plot and the building: one unit is one metre, so the building sits on the land exactly as
 * it would in real life; the camera simply frames it to fit the screen. Plan x runs along the street frontage and plan
 * y into the plot; in the scene the street is toward the viewer (+Z) and Y is up.
 *
 * Two looks share the same geometry: `model` (the default) is the clean massing model; `photo` is an architectural
 * visualisation with sun and sky light sampled until it is soft (scene/director.tsx), a drawn sky, reflections, materials by style and facade detail (frames,
 * mullions, plinth, slab bands, copings), all drawn from the design data. Both draw the design's architecture
 * (`Design.elements`: porches, verandas, balconies, canopies, pergolas, louvre screens, feature walls, planters); the
 * photo look also dresses each block in its facade materials (`Design.finishes`), with procedural stone, brick and
 * timber worked out in the shader from world position (nothing is downloaded).
 */
export type { View };
export type SceneMode = 'model' | 'photo';

export interface SceneProps {
  plot: Plot;
  setbacks: { front: number; side: number; rear: number };
  design: Design | null;
  view: View;
  /** Changes when a new design is chosen, replaying the build-up animation. */
  buildKey: string;
  dark: boolean;
  /** Landscaping to draw round the building (fence, paving, garden), when the person has planned it. */
  landscape?: Landscape | null;
  /** 'model' (default) is the plain massing model; 'photo' is the polished architectural look. */
  mode?: SceneMode;
  /** A slow orbit round the building. Off under reduced motion; stops as soon as the person drags or zooms. */
  autoRotate?: boolean;
  /** Set to a function that renders one frame and returns the canvas as a PNG data URL (null if it fails). */
  captureRef?: { current: (() => string | null) | null };
  /**
   * 'live' (default) plays the build-up. 'still' shows the finished building at once.
   */
  quality?: 'live' | 'still';
  /** Photo mode: look from the street (default) or from the back garden. */
  facing?: 'street' | 'garden';
  /** Use the same street corner across concepts. */
  compare?: boolean;
  reveal?: boolean;
  /** No build-up animation (pictures are only ever drawn when something changes). */
  renderOnDemand?: boolean;
  furnished?: boolean;
  showRoomLabels?: boolean;
  fullWalls?: boolean;
  /** Where the sun is; without it, a mid-morning sun, or the minutes after sunset when `dark`. */
  sun?: SunPlace;
  /** Walk through the house on foot: what the page's buttons ask for, and what it can ask the walk to do. */
  walk?: WalkProps | null;
  /** The weather on the design: sunlight on a floor, wind through it, or rain on the roof. */
  sim?: SimProps | null;
  /** Which way the street side faces, for the wind. */
  frontFaces?: CompassPoint | null;
  /** Cut the building open. */
  cut?: Cut | null;
  /** Tap two points to measure. */
  measure?: ((m: { m: number; level: number; rise: number } | null) => void) | null;
  /** One weather for everything in the scene. */
  env?: { env: Environment; hurry?: number; onWet?: (w: number) => void } | null;
  /** Tap anything to ask what it is (plan metres, z up), and the thing to mark. */
  inspect?: { onTap: (p: { x: number; y: number; z: number }) => void; mark: { at: { x: number; y: number; z: number }; size: { x: number; y: number; z: number } } | null } | null;
  /** Better graphics: softer light, corner shading and the full resolution, moving or still. */
  better?: boolean;
  /** Tap a part of the building to change its material. */
  onPick?: ((t: Picked) => void) | null;
  /** Building services to show through a see-through building. */
  systems?: { layout: ServicesLayout; show: ReadonlySet<ServiceSystem>; flow?: boolean; picked?: string | null; onPick?: (id: string | null) => void } | null;
}


export type SimProps =
  | { kind: 'sun'; day: number; latitude: number; front: CompassPoint | null; onRooms?: (r: SunFloor['rooms']) => void }
  | { kind: 'wind'; from: number; front: CompassPoint | null; windowsOpen: boolean; onRooms?: (r: ReturnType<AirFlow['rooms']>) => void }
  | { kind: 'rain'; onRunoff?: (r: ReturnType<typeof roofRunoff>) => void };

interface Label { id: string; at: [number, number, number]; text: string; sub?: string; cls: string }

/** A mid-morning sun over the shoulder of the street, on the far side from the camera so the corner reads in light and shade. */
const day = (side: number): SunPlace => ({ elev: 36, az: 50 * side });
/** Just after sunset, the glow behind the building as the camera sees it. */
const dusk = (garden: boolean, side: number): SunPlace => ({ elev: -1, az: (garden ? 330 : 150) * side });

const noop = () => {};

export default function Scene(props: SceneProps) {
  const { plot, design } = props;
  const photo = props.mode === 'photo';
  const garden = props.facing === 'garden';
  const span = Math.max(plot.widthM, plot.depthM);
  const bounds = useMemo(() => boundsOf(plot, design, props.compare, props.landscape), [plot, design, props.compare, props.landscape]);
  // Everything that scales with the scene (camera, shadows) follows the plot, or a tall building when it is taller.
  const floor = props.furnished && typeof props.view === 'number' && !props.walk ? props.view : null;
  const cameraBounds = useMemo(() => {
    if (!design || floor === null) return bounds;
    const rooms = design.rooms.filter((room) => room.storey === floor);
    if (!rooms.length) return bounds;
    const x0 = plot.widthM / 2; const z0 = plot.depthM / 2;
    const box = groundBox(design.shape, rooms);
    const extents = {
      minX: box.x - x0,
      maxX: box.x + box.w - x0,
      minZ: z0 - box.y - box.d,
      maxZ: z0 - box.y,
      height: (floor + 1) * design.storeyHeightM,
    };
    return { ...bounds, ...extents, key: `${bounds.key}:floor-${floor}:${Object.values(extents).join(',')}` };
  }, [bounds, design, floor, plot]);
  const reach = Math.max(span, cameraBounds.height * 1.4);
  const labels = useMemo(() => labelsFor(props), [props.plot, props.design, props.view, props.showRoomLabels, photo]); // eslint-disable-line react-hooks/exhaustive-deps
  const els = useRef(new Map<string, HTMLDivElement>());
  const reduce = useReducedMotion();
  const software = useMemo(() => softwareGl(), []);
  const low = software || !!props.compare;
  const [userMoved, setUserMoved] = useState(false);
  useEffect(() => { setUserMoved(false); }, [props.autoRotate, props.buildKey]);
  const still = photo && props.quality === 'still';
  const rotate = !!props.autoRotate && !reduce && !userMoved && !still;
  const instant = still || reduce || software || !!props.renderOnDemand || (!!props.compare && !props.reveal);
  const sunSet = props.dark && photo && floor === null && !props.sun;
  const side = bounds.side;
  const sun = useMemo(() => props.sun ?? (sunSet ? dusk(garden, side) : day(garden ? side * 3 : side)), [props.sun, sunSet, garden, side]);
  const lampsOn = photo && floor === null && sun.elev < 4;
  // What the photo look's light must cover: the plot and what stands on it, and some of the street.
  const extent = useMemo(() => {
    const h = Math.max(4, bounds.height);
    if (!design) return { minX: -plot.widthM / 2, maxX: plot.widthM / 2, minZ: -plot.depthM / 2, maxZ: plot.depthM / 2, height: h };
    return { minX: -plot.widthM / 2 - 4, maxX: plot.widthM / 2 + 4, minZ: -plot.depthM / 2 - 5, maxZ: plot.depthM / 2 + 5, height: h };
  }, [plot.widthM, plot.depthM, bounds.height, design]);
  const sight = useMemo(() => sightOf(cameraBounds, garden), [cameraBounds, garden]);
  // Rooms behind clear glass: homes only (a tower has too many), and not in the small comparison pictures.
  const walking = !!props.walk && !!design && photo;
  const interior = photo && !!design && (walking || !low) && (walking || (design.storeys <= 3 && design.rooms.length < 60));
  const look = useMemo(() => (design ? lookFor(design) : null), [design]);
  // A full-height wall between the camera and the house: look over it.
  const overFence = !!props.landscape?.items.some((i) => i.kind === 'fence' && (i.heightM ?? 0) > 1.4 && (garden ? i.y > plot.depthM / 2 : i.y < 1) && i.w > i.d);
  const plane = useMemo(() => (props.cut && photo ? cutPlane(props.cut, plot.widthM, plot.depthM) : null), [props.cut?.axis, props.cut?.at, photo, plot.widthM, plot.depthM]); // eslint-disable-line react-hooks/exhaustive-deps
  const ghost = !!props.systems && props.systems.show.size > 0 && photo;
  const version = `${props.buildKey}|${design ? designSerial(design) : ''}|${props.dark}|${props.view}|${props.mode}|${floor}|${landscapeSerial(props.landscape)}|${plot.widthM}x${plot.depthM}|${sun.elev},${sun.az}|${props.fullWalls}|${props.facing}|${walking}|${props.systems ? [...props.systems.show].join() : ''}|${props.systems?.picked ?? ''}|${props.env ? `w${props.env.env.windMs},${props.env.env.rainMmH}` : ''}|${props.inspect?.mark ? `${props.inspect.mark.at.x},${props.inspect.mark.at.y},${props.inspect.mark.at.z}` : ''}|${props.sim ? props.sim.kind + ('from' in props.sim ? props.sim.from : '') + ('day' in props.sim ? props.sim.day : '') : ''}|${props.cut ? props.cut.axis + props.cut.at : ''}`;

  const content = `${props.buildKey}|${design ? designSerial(design) : ''}|${lampsOn}|${props.mode}|${floor}|${landscapeSerial(props.landscape)}|${props.fullWalls}|${walking}|${ghost}|${props.sim?.kind}|${!!props.env}|${!!props.inspect?.mark}|${!!plane}|${still}`;
  const better = !!props.better && photo && !software && !props.compare;

  return (
    <div className="scene-canvas">
    <Canvas
      shadows="percentage"
      frameloop="demand"
      dpr={1}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      camera={{ fov: 38, near: 0.1, far: span * 20, position: [span * 0.75, span * 0.85, span * 1.15] }}
      onCreated={({ gl }) => { if (process.env.NODE_ENV === 'production') gl.debug.checkShaderErrors = false; }}
      aria-label={description(props)}
      role="img"
    >
      {floor !== null || ghost
        ? <FloorLighting extent={ghost ? extent : cameraBounds} dark={props.dark} low={low} better={better} />
        : photo
          ? <PhotoLighting sun={sun} extent={extent} reach={reach} low={low} better={better} rain={props.sim?.kind === 'rain' || (props.env?.env.rainMmH ?? 0) > 0} />
          : <ModelLighting reach={reach} dark={props.dark} />}
      <Clipping plane={plane} />
      {plane && <IndoorFill />}
      <Director version={version} content={content} better={better} accumulate={photo && !software} software={software} captureRef={props.captureRef} />
      {!walking && <Fit plot={plot} photo={photo} plan={props.view !== 'outside'} bounds={cameraBounds} furnished={floor !== null} reach={reach} far={Math.max(1500, reach * 30)} garden={garden} reveal={props.reveal && !reduce} over={overFence} high={ghost} cut={props.cut?.axis ?? null} />}
      {ghost && <GhostPlot plot={plot} />}
      {floor === null && !ghost && (photo ? <PhotoSite plot={plot} reach={reach} sight={sight} elev={sun.elev} walled={!!props.landscape?.items.some((i) => i.kind === 'fence') && !plane} /> : <Site plot={plot} setbacks={props.setbacks} dark={props.dark} empty={!design} />)}
      {props.env && photo && <Weather env={props.env.env} hurry={props.env.hurry} onWet={props.env.onWet} frontBearing={bearingOf(props.frontFaces ?? null)} />}
      <Inspect onTap={props.inspect ? (p) => props.inspect!.onTap({ x: p.x + plot.widthM / 2, y: plot.depthM / 2 - p.z, z: p.y }) : null} box={props.inspect?.mark ? { at: [props.inspect.mark.at.x - plot.widthM / 2, props.inspect.mark.at.z, plot.depthM / 2 - props.inspect.mark.at.y], size: [props.inspect.mark.size.x, props.inspect.mark.size.z, props.inspect.mark.size.y] } : null}>
      <Measure active={!!props.measure} onMeasure={props.measure ?? noop}>
      {design && <House clip={plane} onPick={props.onPick} key={props.buildKey} plot={plot} design={design} view={walking ? 'outside' : props.view} leaves={!walking} ghost={ghost} dark={photo ? lampsOn : props.dark} furnished={props.furnished} fullWalls={props.fullWalls} photo={photo} instant={instant} interior={interior} />}
      </Measure>
      {props.landscape && floor === null && !ghost && !plane && (photo ? <PhotoGrounds plot={plot} items={props.landscape.items} dusk={lampsOn} /> : <ModelGrounds plot={plot} items={props.landscape.items} dark={props.dark} />)}
      </Inspect>
      {design && floor !== null && props.sim?.kind === 'sun' && <SunMap design={design} floor={floor} latitude={props.sim.latitude} day={props.sim.day} front={props.sim.front} onRooms={props.sim.onRooms} />}
      {design && floor !== null && props.sim?.kind === 'wind' && <WindFlow design={design} floor={floor} from={props.sim.from} front={props.sim.front} windowsOpen={props.sim.windowsOpen} onRooms={props.sim.onRooms} />}
      {design && floor === null && photo && props.sim?.kind === 'rain' && <Rain design={design} onRunoff={props.sim.onRunoff} />}
      {design && lampsOn && <HouseLamps plot={plot} design={design} gates={props.landscape?.items ?? []} />}
      {ghost && design && <Systems design={design} {...props.systems!} />}
      {walking && look && <Walk {...props.walk!} design={design} landscape={props.landscape} look={look} />}
      <OrbitControls
        makeDefault enabled={!walking} enableDamping
        maxPolarAngle={photo ? Math.PI / 2.06 : Math.PI / 2.15}
        minDistance={4} maxDistance={reach * (photo ? 3.6 : 4)}
        autoRotate={rotate} autoRotateSpeed={0.55}
        onStart={() => { if (props.autoRotate) setUserMoved(true); }}
      />
      <Projector labels={labels} els={els} />
    </Canvas>
    {/* One plain DOM layer for every label, positioned by the render loop (no extra React roots). */}
    <div className="scene-labels" aria-hidden="true">
      {labels.map((l) => (
        <div key={l.id} className={l.cls} ref={(el) => { if (el) els.current.set(l.id, el); else els.current.delete(l.id); }}>
          {l.text}{l.sub && <span>{l.sub}</span>}
        </div>
      ))}
    </div>
    </div>
  );
}

function labelsFor({ plot, design, view, mode, showRoomLabels = true }: SceneProps): Label[] {
  const W = plot.widthM; const D = plot.depthM;
  // The photo look is a clean picture: plot dimensions stay in the model view; room names still show on floor plans.
  const out: Label[] = mode === 'photo' ? [] : [
    { id: 'front', at: [0, 0.1, D / 2 + 1.4], text: `${W} m frontage`, cls: 'scene-label' },
    { id: 'depth', at: [W / 2 + 1.2, 0.1, 0], text: `${D} m deep`, cls: 'scene-label' },
    { id: 'road', at: [0, 0.1, D / 2 + 4], text: 'Road', cls: 'scene-label scene-label-muted' },
  ];
  if (design && view !== 'outside' && showRoomLabels) {
    const at = toScene(plot);
    for (const r of design.rooms.filter((x) => x.storey === view && x.kind !== 'corridor')) {
      const [X, Z] = at(...toGround(design.shape, r.x + r.w / 2, r.y + r.d / 2));
      out.push({ id: r.id, at: [X, view * design.storeyHeightM + 0.4 + liftAt(design, r.x + r.w / 2, r.y + r.d / 2), Z], text: r.name, sub: `${trueArea(design.shape, r).toFixed(1)} m²`, cls: 'scene-room' });
    }
  }
  return out;
}

const tmp = new THREE.Vector3();
function Projector({ labels, els }: { labels: Label[]; els: React.RefObject<Map<string, HTMLDivElement>> }) {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => invalidate(), [invalidate, labels]);
  useFrame(({ camera, size }) => {
    for (const l of labels) {
      const el = els.current.get(l.id);
      if (!el) continue;
      tmp.set(...l.at).project(camera);
      const visible = tmp.z < 1 && Math.abs(tmp.x) < 1.2 && Math.abs(tmp.y) < 1.2;
      el.style.visibility = visible ? 'visible' : 'hidden';
      el.style.transform = `translate(${((tmp.x + 1) / 2) * size.width}px, ${((1 - tmp.y) / 2) * size.height}px) translate(-50%, -50%)`;
    }
  });
  return null;
}

// ---------------------------------------------------------------- description (the canvas's accessible name)

const TYPE_LABEL: Record<string, string> = {
  bungalow: 'bungalow', duplex: 'duplex', terrace: 'terrace', apartments: 'apartment building', shops: 'shopping block',
  office: 'office building', 'mixed-use': 'mixed-use building', warehouse: 'warehouse', hotel: 'hotel', 'event-hall': 'event hall',
  school: 'school', clinic: 'clinic', worship: 'place of worship',
};
const STOREY_WORDS = ['', 'single', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

function description({ plot, design, furnished, view }: SceneProps) {
  const base = `3D model of a ${plot.widthM} m by ${plot.depthM} m plot`;
  if (!design) return `${base}.`;
  const n = Math.max(1, Math.round(design.storeys));
  const storeys = `${STOREY_WORDS[n] ?? String(n)}-storey`;
  const type = typeOfBrief(design);
  const what = type ? TYPE_LABEL[type] ?? type.replace(/-/g, ' ') : 'house';
  const article = /^(8|11-|18-|eight)/.test(storeys) ? 'an' : 'a';
  return `${base} with ${article} ${storeys} ${what}, ${design.footprint.w.toFixed(1)} m by ${design.footprint.d.toFixed(1)} m, drawn to scale.${furnished && view !== 'outside' ? ` Furnished ${view === 0 ? 'ground floor' : `floor ${view}`}.` : ''}`;
}

// ---------------------------------------------------------------- framing

interface Bounds { minX: number; maxX: number; minZ: number; maxZ: number; height: number; key: string; /** Which street corner the photo camera stands at (+1 right, -1 left). */ side: 1 | -1 }

/** The building's box in scene metres (blocks, outbuildings and the architecture round them), or the plot when there is no design. */
function boundsOf(plot: Plot, design: Design | null, compare = false, landscape?: Landscape | null): Bounds {
  const W = plot.widthM; const D = plot.depthM;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, height = 0;
  if (design) {
    for (const r of bends(design.shape) ? [design.footprint] : [...design.blocks, ...(design.elements ?? [])]) {
      minX = Math.min(minX, r.x - W / 2); maxX = Math.max(maxX, r.x + r.w - W / 2);
      minZ = Math.min(minZ, D / 2 - (r.y + r.d)); maxZ = Math.max(maxZ, D / 2 - r.y);
    }
    const H = design.storeyHeightM;
    height = design.storeys * H + (design.shape?.kind === 'split' ? design.shape.lift : 0);
    if (design.roof.kind === 'flat' || design.roof.kind === 'hidden') height += design.slabM + design.roof.parapetM + 0.06;
    for (const p of roofSurface(design)) for (const v of p) height = Math.max(height, v[2]);
  }
  if (!Number.isFinite(minX)) { minX = -W / 2; maxX = W / 2; minZ = -D / 2; maxZ = D / 2; }
  // Stand on the side of a lower wing (a living pavilion), so the taller block does not hide it.
  let side: 1 | -1 = 1;
  const house = design?.blocks.filter((b) => b.kind === 'house') ?? [];
  if (!compare && house.length > 1) {
    const tall = Math.max(...house.map((b) => b.storeys));
    const cx = (bs: typeof house) => bs.reduce((s, b) => s + (b.x + b.w / 2) * b.w * b.d, 0) / Math.max(1e-6, bs.reduce((s, b) => s + b.w * b.d, 0));
    const low = house.filter((b) => b.storeys < tall); const high = house.filter((b) => b.storeys === tall);
    if (low.length && cx(low) < cx(high) - 0.5) side = -1;
  }
  // And on the side where fewer of the garden's trees would stand in the way.
  const trees = compare || !design ? [] : (landscape?.items ?? []).filter((i) => (i.kind === 'tree' || i.kind === 'palm') && i.y < plot.depthM / 2);
  const blocked = (sd: number) => trees.filter((t) => { const vx = t.x + t.w / 2 - W / 2 - (minX + maxX) / 2; const vz = D / 2 - t.y - t.d / 2 - (minZ + maxZ) / 2; const a = THREE.MathUtils.degToRad(AZ * sd); return vx * Math.sin(a) + vz * Math.cos(a) > 0 && Math.abs(vx * Math.cos(a) - vz * Math.sin(a)) < 4; }).length;
  if (blocked(side === 1 ? -1 : 1) < blocked(side) - (house.length > 1 ? 1 : 0)) side = side === 1 ? -1 : 1;
  const key = [minX, maxX, minZ, maxZ, height, side].map((v) => v.toFixed(1)).join(',');
  return { minX, maxX, minZ, maxZ, height, key, side };
}

/**
 * The photo camera: a three-quarter view from the street side, slightly low, pulled back just far enough that every
 * corner of the building's box (plus a margin) is inside the frustum, so a 10-storey block is framed as well as a bungalow.
 */
function photoFrame(b: Bounds, fovDeg: number, aspect: number, plan = false, garden = false, furnished = false, over = false, high = false) {
  // Floor plans are read from higher up; the outside view stays near eye level.
  // From the garden the camera stands behind the house, on the opposite corner.
  const az = THREE.MathUtils.degToRad((plan ? 14 : AZ) * b.side + (garden ? 180 : 0)); const el = THREE.MathUtils.degToRad(plan ? 64 : high ? 26 : b.height > 14 ? 8 : over ? 12 : 4);
  const m = high ? 0.4 : furnished ? 0.65 : 0.5; // metres of ground round the building
  const x0 = b.minX - m, x1 = b.maxX + m, z0 = b.minZ - m, z1 = b.maxZ + m, h = Math.max(b.height, 2.5);
  const target = new THREE.Vector3((x0 + x1) / 2, h * (plan ? 0.42 : 0.46), (z0 + z1) / 2);
  const back = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
  const right = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az));
  const up = new THREE.Vector3().crossVectors(back, right).normalize();
  const tanV = Math.tan(THREE.MathUtils.degToRad(fovDeg / 2)); const tanH = tanV * Math.max(0.3, aspect);
  let d = 12;
  const v = new THREE.Vector3();
  for (const x of [x0, x1]) for (const y of [0, h]) for (const z of [z0, z1]) {
    v.set(x, y, z).sub(target);
    const along = v.dot(back);
    d = Math.max(d, along + Math.abs(v.dot(right)) / tanH, along + Math.abs(v.dot(up)) / tanV);
  }
  d *= plan ? 1.06 : 1.0;
  const position = target.clone().addScaledVector(back, d);
  // Houses are seen from about a first-floor window across the road: high enough to see over a hedge, low enough to look up at the roof.
  if (!plan && !over && !high && b.height <= 14) position.y = Math.min(position.y, 2.6 + h * 0.24);
  return { position, target };
}

/** How far round the corner the photo camera stands (degrees). */
const AZ = 31;

const plotFrameScale = (aspect: number) => Math.max(1.12, 1.24 / Math.max(0.65, aspect));

/** Re-frames the camera whenever the plot, the building's size or the look changes. */
function Fit({ plot, photo, plan, bounds, reach, far, garden = false, reveal = false, furnished = false, over = false, high = false, cut = null }: { plot: Plot; photo: boolean; plan: boolean; bounds: Bounds; reach: number; far: number; garden?: boolean; reveal?: boolean; furnished?: boolean; over?: boolean; high?: boolean; cut?: 'x' | 'y' | null }) {
  const { camera, controls, size } = useThree() as unknown as { camera: THREE.PerspectiveCamera; controls: { target: THREE.Vector3; update: () => void } | null; size: { width: number; height: number } };
  const portrait = size.height > size.width;
  const aspect = Math.floor((size.width / Math.max(1, size.height)) * 12) / 12;
  const transition = useRef<{ start: number; from: THREE.Vector3; position: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  // Scenes that render on demand (software GL) draw a frame only when asked: ask after every camera move.
  const invalidate = useThree((state) => state.invalidate);
  useFrame(() => {
    const t = transition.current;
    if (!t) return;
    invalidate();
    const progress = Math.min(1, (performance.now() - t.start) / 900);
    const eased = 1 - (1 - progress) ** 3;
    camera.position.lerpVectors(t.from, t.position, eased);
    controls?.target.copy(t.target).multiplyScalar(eased);
    controls?.update();
    if (progress === 1) transition.current = null;
  });
  useEffect(() => {
    transition.current = null;
    if (photo) {
      const f = photoFrame(bounds, camera.fov, aspect, plan, garden, furnished, over, high);
      if (cut) {
        // Square on to the cut, a little above.
        const d = f.position.distanceTo(f.target) * 1.02; f.target.y = bounds.height * 0.42; f.position.set(f.target.x + (cut === 'x' ? d : d * 0.16), f.target.y + d * 0.16, f.target.z + (cut === 'y' ? d : d * 0.16));
      }
      camera.position.copy(f.position);
      camera.near = 0.5;
      camera.far = far;
      camera.updateProjectionMatrix();
      controls?.target.copy(f.target);
      if (reveal) {
        const span = Math.max(plot.widthM, plot.depthM) * plotFrameScale(aspect);
        const from = new THREE.Vector3(span * 0.75, span * 0.85, span * 1.15);
        camera.position.copy(from);
        controls?.target.set(0, 0, 0);
        transition.current = { start: performance.now(), from, ...f };
      }
    } else {
      // Pull back on tall (phone) frames so the whole plot stays in view; aim higher at a building taller than the
      // plot is wide (zero for houses, so their framing is unchanged).
      const span = reach * (bounds.height === 0 ? plotFrameScale(aspect) : portrait ? 1.45 : 1);
      const lift = Math.max(0, bounds.height * 0.5 - Math.max(plot.widthM, plot.depthM) * 0.3);
      camera.position.set(span * 0.75, span * 0.85 + lift, span * 1.15);
      camera.near = 0.1;
      camera.far = span * 20;
      camera.updateProjectionMatrix();
      controls?.target.set(0, lift, 0);
    }
    controls?.update();
    invalidate();
  }, [plot.widthM, plot.depthM, camera, controls, portrait, photo, bounds.key, reach, aspect, photo && plan, far, garden, reveal, furnished, over, high, cut]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

/** At dusk: a few lamps that light the ground and walls round the porches, the garden doors and the gate. */
function HouseLamps({ plot, design, gates }: { plot: Plot; design: Design; gates: Landscape['items'] }) {
  const spots = useMemo(() => {
    const at = (x: number, y: number) => toScene(plot)(...toGround(design.shape, x, y)); const out: [number, number, number, number][] = [];
    for (const e of (design.elements ?? []).filter((x) => (x.kind === 'porch' || x.kind === 'veranda') && x.storey === 0).slice(0, 3)) { const [X, Z] = at(e.x + e.w / 2, e.y + e.d / 2); out.push([X, design.storeyHeightM - 0.7, Z, 9]); }
    for (const o of design.openings.filter((x) => x.external && x.storey === 0 && x.kind === 'window' && x.sillM < 0.3).sort((a, b) => b.to - b.from - (a.to - a.from)).slice(0, 2)) { const [X, Z] = o.dir === 'h' ? at((o.from + o.to) / 2, o.at) : at(o.at, (o.from + o.to) / 2); out.push([X, 1.9, Z, 7]); }
    for (const g of gates.filter((i) => i.kind === 'gate').slice(0, 1)) { const [X, Z] = toScene(plot)(g.x + g.w / 2, g.y); out.push([X, 2.4, Z + 0.4, 8]); }
    return out;
  }, [plot, design, gates]);
  return <>{spots.map(([x, y, z, i], k) => <pointLight key={k} position={[x, y, z]} color="#ffb870" intensity={i} distance={11} decay={1.8} />)}</>;
}

/** A cut-open house shows its rooms: light them as rooms. */
function IndoorFill() {
  const scene = useThree((s) => s.scene);
  useEffect(() => { setIndoor(scene, 0.55); return () => setIndoor(scene, 0); }, [scene]);
  return null;
}

/** The plot as a plain sheet, for looking at what is in the walls and under the ground. */
function GhostPlot({ plot }: { plot: Plot }) {
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.02, 0]}><planeGeometry args={[plot.widthM, plot.depthM]} /><meshStandardMaterial color="#cfd8c4" transparent opacity={0.55} depthWrite={false} /></mesh>
      <gridHelper args={[Math.ceil(Math.max(plot.widthM, plot.depthM)), Math.ceil(Math.max(plot.widthM, plot.depthM)), '#b9b4a8', '#d3cec4']} position={[0, -0.03, 0]} />
    </group>
  );
}

// ---------------------------------------------------------------- the massing model's light

function ModelLighting({ reach, dark }: { reach: number; dark: boolean }) {
  return (
    <>
      <color attach="background" args={[dark ? '#0b0b0d' : '#f3f1ec']} />
      <hemisphereLight args={[dark ? '#cbd5e1' : '#ffffff', dark ? '#1f2937' : '#b8a98f', dark ? 0.7 : 0.9]} />
      <directionalLight position={[reach * 0.6, reach * 1.2, reach * 0.8]} intensity={dark ? 1.2 : 1.6} castShadow shadow-mapSize={[2048, 2048]}>
        <orthographicCamera attach="shadow-camera" args={[-reach, reach, reach, -reach, 0.1, reach * 4]} />
      </directionalLight>
      <Exposure value={1} />
    </>
  );
}

function sightOf(b: Bounds, garden: boolean): Sight {
  const az = THREE.MathUtils.degToRad(AZ * b.side + (garden ? 180 : 0));
  return { cx: (b.minX + b.maxX) / 2, cz: (b.minZ + b.maxZ) / 2, dx: Math.sin(az), dz: Math.cos(az) };
}

const landscapeSerial = (l: Landscape | null | undefined) => (l ? `${l.items.length}:${l.items.map((i) => i.id).join(',').length}:${l.items.reduce((a, i) => a + i.x * 3 + i.y * 7 + i.w + i.d, 0).toFixed(2)}` : 'none');

let serial = 0;
const serials = new WeakMap<Design, number>();
function designSerial(d: Design) {
  let n = serials.get(d);
  if (n === undefined) { n = ++serial; serials.set(d, n); }
  return n;
}
