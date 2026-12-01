'use client';
import { useFrame, useThree } from '@react-three/fiber';
import { stepInPlan, stepOnGround, toGround, Navigator, furnishFloor, person, worldFor, type Ball, type Design, type Landscape, type Opening, type Waypoint, type World } from '@bw/domain';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { keepBusy, setIndoor } from './director';
import { glassMaterial, patterned } from './materials';
import type { Look } from './house';

/** What the person is asking for right now: -1..1 forward and sideways, and turning. The page's buttons write it too. */
export interface WalkInput { forward: number; side: number; turn: number; run: boolean }
export interface WalkApi { goTo: (roomId: string) => boolean; outside: () => void; throwBall: () => void; pos: () => { x: number; y: number; storey: number; yaw: number } }
export interface WalkProps { input: { current: WalkInput }; api: { current: WalkApi | null }; onPlace?: (place: { roomId: string | null; name: string; storey: number }) => void }

const EYE = 1.6;
const BALLS = 12;

/** The middle of what stands in a room (or of the room itself). */
function centroid(d: Design, r: { id: string; x: number; y: number; w: number; d: number; storey: number }) {
  const f = furnishFloor(d, r.storey).filter((i) => i.roomId === r.id); if (!f.length) return { x: r.x + r.w / 2, y: r.y + r.d / 2 };
  const a = f.reduce((s, i) => s + i.w * i.d, 0); return { x: f.reduce((s, i) => s + (i.x + i.w / 2) * i.w * i.d, 0) / a, y: f.reduce((s, i) => s + (i.y + i.d / 2) * i.w * i.d, 0) / a };
}
/** A direction in the plan as a heading on the ground (they differ in a bent house). */
function heading(d: Design, x: number, y: number, dx: number, dy: number) { const [gx, gy] = stepOnGround(d.shape, x, y, dx, dy); return Math.atan2(gx, gy); }
/** The way to look on arriving in a room: where one can see furthest (over furniture, and out of a window if there is one). */
function view(p: { x: number; y: number; z: number }, w: World) {
  let best = 0, far = -1;
  for (let k = 0; k < 32; k++) { const a = (k / 32) * Math.PI * 2; const r = (b: number) => w.ray(p.x, p.y, p.z + 2.05, Math.sin(a + b), Math.cos(a + b), 12); const d = r(0) + 0.6 * (r(-0.3) + r(0.3)); if (d > far) { far = d; best = a; } }
  return best;
}

/**
 * Walking through the house. The person, the doors and the balls are in the physics world; this draws the doors and
 * balls, and puts the camera at the person's eyes. It only keeps the scene drawing while something moves.
 */
const doorTurn = (d: Design, k: { hingeX: number; hingeY: number; dirX: number; dirY: number; width: number }) => { const [gx, gy] = stepOnGround(d.shape, k.hingeX + (k.dirX * k.width) / 2, k.hingeY + (k.dirY * k.width) / 2, k.dirX, k.dirY); return Math.atan2(gy, gx); };
const doorStretch = (d: Design, k: { hingeX: number; hingeY: number; dirX: number; dirY: number; width: number }) => Math.hypot(...stepOnGround(d.shape, k.hingeX + (k.dirX * k.width) / 2, k.hingeY + (k.dirY * k.width) / 2, k.dirX, k.dirY));

export function Walk({ design, landscape, look, input, api, onPlace }: WalkProps & { design: Design; landscape?: Landscape | null; look: Look }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera; const gl = useThree((s) => s.gl); const scene = useThree((s) => s.scene); const invalidate = useThree((s) => s.invalidate);
  const sim = useMemo(() => {
    const world = worldFor(design, landscape); const nav = new Navigator(design, world);
    const door = design.openings.find((o) => o.label === 'Front door' || o.label === 'Main entrance') ?? design.openings.find((o) => o.external && o.kind === 'door' && o.storey === 0);
    let x = design.plot.widthM / 2, y = 2, dx = 0, dy = 1;
    if (door) {
      const inside = design.rooms.find((r) => r.id === door.roomId); const cx = (door.from + door.to) / 2;
      const sgn = inside ? Math.sign(door.dir === 'h' ? inside.y + inside.d / 2 - door.at : inside.x + inside.w / 2 - door.at) || 1 : 1;
      [x, y, dx, dy] = door.dir === 'h' ? [cx, door.at - sgn * 3, 0, sgn] : [door.at - sgn * 3, cx, sgn, 0];
    }
    const s = nav.spot(x, Math.max(0.6, y), 0);
    const p = person(s?.x ?? x, s?.y ?? y, 0.1);
    return { world, nav, p, yaw: heading(design, x, y, dx, dy), pitch: -0.02, bob: 0, eyeZ: 0.1 + EYE, route: null as Waypoint[] | null, start: { x: p.x, y: p.y, yaw: heading(design, x, y, dx, dy) }, place: '', indoor: 0, face: null as number | null, goal: '' };
  }, [design, landscape]);
  const W2 = design.plot.widthM / 2, D2 = design.plot.depthM / 2; const shape = design.shape;
  const cb = useRef(onPlace); cb.current = onPlace;

  // Keys.
  useEffect(() => {
    const down = new Set<string>();
    const read = () => {
      const i = input.current; const on = (...k: string[]) => k.some((x) => down.has(x));
      i.forward = (on('w', 'arrowup') ? 1 : 0) - (on('s', 'arrowdown') ? 1 : 0); i.side = (on('d', 'arrowright') ? 1 : 0) - (on('a', 'arrowleft') ? 1 : 0); i.turn = (on('e') ? 1 : 0) - (on('q') ? 1 : 0); i.run = on('shift'); invalidate();
    };
    const typing = (e: KeyboardEvent) => { const t = e.target as HTMLElement | null; return !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable); };
    const KEYS = new Set(['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift']);
    const kd = (e: KeyboardEvent) => { const k = e.key.toLowerCase(); if (typing(e) || e.ctrlKey || e.metaKey || e.altKey || !KEYS.has(k)) return; if (k.startsWith('arrow')) e.preventDefault(); down.add(k); read(); };
    const ku = (e: KeyboardEvent) => { if (down.delete(e.key.toLowerCase())) read(); };
    const off = () => { down.clear(); read(); };
    const poke = () => invalidate(); window.addEventListener('bw-walk', poke);
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku); window.addEventListener('blur', off);
    return () => { window.removeEventListener('bw-walk', poke); window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); window.removeEventListener('blur', off); };
  }, [input, invalidate]);
  // Sliding on the picture looks round, the way the finger goes: right turns right, up looks up.
  useEffect(() => {
    const el = gl.domElement; let id: number | null = null; let lx = 0, ly = 0;
    const pd = (e: PointerEvent) => { id = e.pointerId; lx = e.clientX; ly = e.clientY; el.setPointerCapture(id); };
    const pm = (e: PointerEvent) => { if (e.pointerId !== id) return; const k = 2.6 / Math.max(400, el.clientWidth); sim.yaw += (e.clientX - lx) * k; sim.pitch = THREE.MathUtils.clamp(sim.pitch + (e.clientY - ly) * k, -1.2, 1.2); lx = e.clientX; ly = e.clientY; sim.route = null; sim.face = null; invalidate(); };
    const pu = (e: PointerEvent) => { if (e.pointerId === id) id = null; };
    el.addEventListener('pointerdown', pd); el.addEventListener('pointermove', pm); el.addEventListener('pointerup', pu); el.addEventListener('pointercancel', pu);
    return () => { el.removeEventListener('pointerdown', pd); el.removeEventListener('pointermove', pm); el.removeEventListener('pointerup', pu); el.removeEventListener('pointercancel', pu); };
  }, [gl, sim, invalidate]);

  // The camera is the person's; it goes back to the orbiting one when the walk ends.
  useEffect(() => {
    const { fov, near } = camera; camera.fov = 66; camera.near = 0.06; camera.updateProjectionMatrix(); invalidate();
    return () => { camera.fov = fov; camera.near = near; camera.up.set(0, 1, 0); camera.updateProjectionMatrix(); setIndoor(scene, 0); };
  }, [camera, scene, invalidate]);

  useEffect(() => {
    const storeyOf = () => THREE.MathUtils.clamp(Math.floor((sim.p.z + 0.9) / design.storeyHeightM), 0, design.storeys - 1);
    api.current = {
      goTo: (roomId) => {
        const r = design.rooms.find((x) => x.id === roomId); if (!r) return false;
        const from: Waypoint = { x: sim.p.x, y: sim.p.y, z: sim.p.z, storey: storeyOf() }; const to = sim.nav.into(from, r, r.w * r.d > 6 ? centroid(design, r) : undefined); const way = to && sim.nav.route(from, to);
        if (!way) return false; sim.route = way; sim.goal = roomId; invalidate(); return true;
      },
      outside: () => { sim.route = null; Object.assign(sim.p, person(sim.start.x, sim.start.y, 0.1)); sim.yaw = sim.start.yaw; sim.pitch = 0; invalidate(); },
      throwBall: () => {
        const c = Math.cos(sim.pitch); const [hx, hy] = stepInPlan(design.shape, sim.p.x, sim.p.y, Math.sin(sim.yaw), Math.cos(sim.yaw)); const dx = hx * c, dy = hy * c, dz = -Math.sin(sim.pitch);
        const b: Ball = { x: sim.p.x + hx * 0.42, y: sim.p.y + hy * 0.42, z: sim.p.z + 1.3, vx: dx * 4.5, vy: dy * 4.5, vz: dz * 4.5 + 1.6, r: 0.11, mass: 0.43, bounce: 0.68, friction: 0.35, drag: 0.02, resting: false };
        if (sim.world.balls.length >= BALLS) sim.world.balls.shift(); sim.world.balls.push(b); invalidate();
      },
      pos: () => ({ x: sim.p.x, y: sim.p.y, storey: storeyOf(), yaw: sim.yaw }),
    };
    return () => { api.current = null; };
  }, [api, sim, design, invalidate]);

  const ballAt = (x: number, y: number, z: number): [number, number, number] => { const [a, b] = toGround(shape, x, y); return [a - W2, z, D2 - b]; };
  const doors = useRef<(THREE.Group | null)[]>([]);
  const balls = useRef<THREE.InstancedMesh>(null);
  const m4 = useMemo(() => new THREE.Matrix4(), []);
  const last = useRef(0);
  useFrame(() => {
    const now = performance.now(); const whole = Math.min(0.5, Math.max(0.001, (now - last.current) / 1000)); last.current = now;
    const { p, world } = sim; const i = input.current;
    // A slow device takes several steps a frame, so a walk lasts as long everywhere.
    const steps = Math.max(1, Math.ceil(whole / 0.034)); const dt = whole / steps; let moving = false;
    for (let k = 0; k < steps; k++) {
      let fwd = i.forward, side = i.side; let wx = 0, wy = 0;
      if (fwd || side) sim.route = null;
      if (i.turn) { sim.yaw += i.turn * 1.7 * dt; sim.route = null; }
      if (sim.route) {
        // The guided walk: to each point in turn, looking where one is going.
        const g = sim.route[0]!; const dx = g.x - p.x, dy = g.y - p.y; const L = Math.hypot(dx, dy);
        if (L < 0.16) { sim.route.shift(); if (!sim.route.length) { sim.route = null; const r = design.rooms.find((x) => x.id === sim.goal); const c = r ? centroid(design, r) : null; { const v = view(p, world); sim.face = c && Math.hypot(c.x - p.x, c.y - p.y) > 0.5 ? heading(design, p.x, p.y, c.x - p.x, c.y - p.y) : heading(design, p.x, p.y, Math.sin(v), Math.cos(v)); } } } else {
          wx = (dx / L) * 1.5; wy = (dy / L) * 1.5;
          const ahead = sim.route[Math.min(2, sim.route.length - 1)]!; const want = heading(design, p.x, p.y, ahead.x - p.x, ahead.y - p.y); let d = want - sim.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); sim.yaw += d * Math.min(1, dt * 3.2); sim.pitch += (-0.02 - sim.pitch) * Math.min(1, dt * 2);
        }
      } else {
        const L = Math.hypot(fwd, side); if (L > 1) { fwd /= L; side /= L; }
        const v = i.run ? 2.6 : 1.45; [wx, wy] = stepInPlan(shape, p.x, p.y, (Math.sin(sim.yaw) * fwd + Math.cos(sim.yaw) * side) * v, (Math.cos(sim.yaw) * fwd - Math.sin(sim.yaw) * side) * v);
      }
      if (sim.face !== null) { let d = sim.face - sim.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); sim.yaw += d * Math.min(1, dt * 2.6); sim.pitch += (0.06 - sim.pitch) * Math.min(1, dt * 2); if (Math.abs(d) < 0.02 || fwd || side || i.turn) sim.face = null; keepBusy(gl, 60); }
      moving = wx !== 0 || wy !== 0 || Math.hypot(p.vx, p.vy) > 0.02 || !p.onGround;
      world.walk(p, wx, wy, dt);
      if (world.balls.some((b) => !b.resting)) world.stepBalls(dt, p);
      sim.eyeZ += (p.z + EYE - sim.eyeZ) * Math.min(1, dt * 14);
    }
    const swinging = world.doors.some((d) => Math.abs(d.spin) > 0.03); const flying = world.balls.some((b) => !b.resting);
    const sp = Math.hypot(p.vx, p.vy); sim.bob += sp * whole * 4.4;
    const [gx, gy] = toGround(shape, p.x, p.y); camera.position.set(gx - W2, sim.eyeZ + Math.sin(sim.bob) * 0.012 * Math.min(1, sp), D2 - gy);
    const cp = Math.cos(sim.pitch); camera.lookAt(camera.position.x + Math.sin(sim.yaw) * cp, camera.position.y - Math.sin(sim.pitch), camera.position.z - Math.cos(sim.yaw) * cp);
    world.doors.forEach((d, k) => { const g = doors.current[k]; if (g) g.rotation.y = doorTurn(design, d) + d.angle; });
    if (balls.current) { world.balls.forEach((b, k) => { m4.makeRotationY(b.x * 3 + b.y * 2).setPosition(...ballAt(b.x, b.y, b.z)); m4.scale(new THREE.Vector3(b.r, b.r, b.r)); balls.current!.setMatrixAt(k, m4); }); balls.current.count = world.balls.length; balls.current.instanceMatrix.needsUpdate = true; balls.current.computeBoundingSphere(); }
    if (moving || swinging || flying || sim.route || i.turn) keepBusy(gl, 80);
    const st = THREE.MathUtils.clamp(Math.floor((p.z + 0.9) / design.storeyHeightM), 0, design.storeys - 1);
    const room = design.rooms.find((r) => r.storey === st && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.d);
    sim.indoor += ((room ? 1 : 0) - sim.indoor) * Math.min(1, whole * 5); if (Math.abs(sim.indoor - (room ? 1 : 0)) < 0.02) sim.indoor = room ? 1 : 0; else keepBusy(gl, 60); setIndoor(scene, sim.indoor);
    const key = room?.id ?? 'out'; if (key !== sim.place) { sim.place = key; cb.current?.({ roomId: room?.id ?? null, name: room?.name ?? 'Outside', storey: st }); }
  });

  const kit = useMemo(() => ({
    leaf: new THREE.MeshStandardMaterial({ color: look.door, roughness: 0.5 }), inner: patterned('#e8e2d6', 0.6, 0, 'none'), glass: glassMaterial(look.glass, 1.3, 0.14), frame: new THREE.MeshStandardMaterial({ color: look.frame, roughness: look.frameRough, metalness: look.frameMetal }),
    handle: new THREE.MeshStandardMaterial({ color: '#b9bcc0', roughness: 0.3, metalness: 0.9 }), ball: new THREE.MeshStandardMaterial({ color: '#f3f1ea', roughness: 0.6 }),
  }), [look]);
  useEffect(() => () => { for (const m of Object.values(kit)) m.dispose(); }, [kit]);
  const openings = useMemo(() => new Map(design.openings.map((o) => [o.id, o])), [design]);
  const opening = (id: string): Opening | undefined => openings.get(id) ?? openings.get(id.slice(0, -1));
  return (
    <group name="walk">
      {sim.world.doors.map((d, k) => {
        const o = opening(d.id); const h = d.z1 - d.z0; const base = d.z0 === 0 || !o?.external ? (o && o.storey === 0 && !o.external ? design.slabM : o?.storey === 0 ? 0.02 : 0) : 0; const H = h - base - 0.02; const glazed = !!o?.external && (look.commercial || (o.to - o.from >= 1.4));
        return (
          <group key={d.id} ref={(g) => { doors.current[k] = g; }} position={ballAt(d.hingeX, d.hingeY, d.z0 + base)} scale={[doorStretch(design, d), 1, 1]}>
            {glazed ? <>
              <mesh material={kit.glass} position={[d.width / 2, H / 2, 0]}><boxGeometry args={[d.width - 0.1, H - 0.1, 0.012]} /></mesh>
              {[0.04, d.width - 0.04].map((x) => <mesh key={x} material={kit.frame} position={[x, H / 2, 0]} castShadow><boxGeometry args={[0.07, H, 0.045]} /></mesh>)}
              {[0.04, H - 0.04].map((y) => <mesh key={y} material={kit.frame} position={[d.width / 2, y, 0]} castShadow><boxGeometry args={[d.width, 0.08, 0.045]} /></mesh>)}
            </> : <>
              <mesh material={o?.external ? kit.leaf : kit.inner} position={[d.width / 2, H / 2, 0]} castShadow receiveShadow><boxGeometry args={[d.width, H, 0.042]} /></mesh>
              {[[0.1, 0.46], [0.54, 0.92]].map(([a, b]) => [1, -1].map((s) => <mesh key={`${a}${s}`} material={o?.external ? kit.leaf : kit.inner} position={[d.width / 2, H * (a! + b!) / 2, s * 0.023]} receiveShadow><boxGeometry args={[d.width * 0.7, H * (b! - a!), 0.008]} /></mesh>))}
            </>}
            {[1, -1].map((s) => <mesh key={s} material={kit.handle} position={[d.width - 0.09, 1.0, s * 0.055]}><boxGeometry args={[0.12, 0.02, 0.02]} /></mesh>)}
          </group>
        );
      })}
      <instancedMesh ref={balls} args={[undefined, undefined, BALLS]} material={kit.ball} castShadow frustumCulled={false}><icosahedronGeometry args={[1, 3]} /></instancedMesh>
    </group>
  );
}
export type { World };
