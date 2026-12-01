'use client';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';

/**
 * Who draws each frame, and how well. The picture looks the same moving or still:
 *
 *  - by default it is smooth: plain frames at the resolution the device can keep smooth;
 *  - with better graphics on (the person's choice, until they turn it off) every frame has the full resolution, corner
 *    shading and soft light from the whole sky: five sky lights, whose shadows are drawn once and kept until something
 *    in the scene changes;
 *  - nothing is drawn while nothing changes.
 *
 * Saved pictures are always sampled: the same view drawn many times with the sun, the sky light and the pixel grid moved
 * a little each time, and averaged. Software GL (no GPU) only ever draws plain frames.
 */

export interface Rig {
  sun: THREE.DirectionalLight; sky: THREE.DirectionalLight; hemi: THREE.HemisphereLight; /** More of the sky, with better graphics on. */ skies: THREE.DirectionalLight[];
  dir: THREE.Vector3; centre: THREE.Vector3; dist: number;
  /** Angular size of the sun's disc (radians, exaggerated a little), and the sky's light on level ground. */
  spread: number; skyColor: THREE.Color; groundColor: THREE.Color; skyI: number; sunI: number;
  /** The sky's brightness against a clear day, and how strongly it shows in reflections. */
  lum: number; env: number;
}
/** Where the extra sky lights stand: spread round the sky, at different heights. */
export const SKIES: readonly [number, number, number][] = [[0.82, 0.42, 0.3], [-0.6, 0.5, 0.62], [-0.45, 0.48, -0.75], [0.5, 0.72, -0.48]];
const RIGS = new WeakMap<THREE.Scene, Rig>();
export function setRig(scene: THREE.Scene, rig: Rig | null) { if (rig) RIGS.set(scene, rig); else RIGS.delete(scene); }

/** How far indoors the camera is (0 outside, 1 in a room): indoors the light that fills the shadows has bounced off walls. */
const INDOOR = new WeakMap<THREE.Scene, number>();
export function setIndoor(scene: THREE.Scene, k: number) { INDOOR.set(scene, k); }
const WARM = new THREE.Color('#fff3e2'); const FLOOR = new THREE.Color('#efe6d8');
function ambience(scene: THREE.Scene, rig: Rig, sky: number, ground: number) {
  const k = INDOOR.get(scene) ?? 0;
  rig.hemi.color.copy(rig.skyColor).multiplyScalar(sky).lerp(tmpC.copy(WARM).multiplyScalar(1.35 * rig.lum), k);
  rig.hemi.groundColor.copy(rig.groundColor).multiplyScalar(ground).lerp(tmpC.copy(FLOOR).multiplyScalar(1.3 * rig.lum), k);
  scene.environmentIntensity = rig.env * (1 - 0.45 * k);
}
const tmpC = new THREE.Color();

/** Keeps the scene drawing (moving look) for a while: animations call it every frame they run. */
const BUSY = new WeakMap<THREE.WebGLRenderer, number>();
export function keepBusy(gl: THREE.WebGLRenderer, ms = 120) { BUSY.set(gl, Math.max(BUSY.get(gl) ?? 0, performance.now() + ms)); }

/** What the device has shown it can do, remembered for the visit. */
const device = { ratio: 1, frame: 16 };

/** Scenes whose shaders are still being compiled: nothing is drawn (and no animation runs) until they are. */
const WARMING = new WeakSet<THREE.WebGLRenderer>();
export const isWarming = (gl: THREE.WebGLRenderer) => WARMING.has(gl);
const FLAT = new THREE.PlaneGeometry(1, 1);
/** Compiles every shader the scene needs off the main thread (where the browser can), then calls back. */
function warm(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null, passes: { onto: THREE.WebGLRenderTarget | null; materials: THREE.Material[] }[], done: () => void): () => void {
  let timer = 0; const until = performance.now() + 15_000; let left = new Set<THREE.Material>();
  const before = gl.getRenderTarget();
  // The programs depend on what they draw into.
  gl.setRenderTarget(target);
  try { left = new Set(gl.compile(scene, camera) as Set<THREE.Material>); } catch { /* drawn (and compiled) as it comes */ }
  for (const pass of passes) {
    const s = new THREE.Scene(); for (const m of pass.materials) s.add(new THREE.Mesh(FLAT, m));
    gl.setRenderTarget(pass.onto);
    try { for (const m of gl.compile(s, camera) as Set<THREE.Material>) left.add(m); } catch { /* as above */ }
  }
  gl.setRenderTarget(before);
  const poll = () => {
    for (const m of left) {
      const p = (gl.properties.get(m) as { currentProgram?: { isReady(): boolean } } | undefined)?.currentProgram;
      if (!p || p.isReady()) left.delete(m);
    }
    if (!left.size || performance.now() > until) done(); else timer = window.setTimeout(poll, 12);
  };
  timer = window.setTimeout(poll, 0);
  return () => window.clearTimeout(timer);
}

const R2A = 0.7548776662466927; const R2B = 0.5698402909980532;

class Accumulator {
  private sample: THREE.WebGLRenderTarget;
  private a: THREE.WebGLRenderTarget;
  private b: THREE.WebGLRenderTarget;
  private quad = new FullScreenQuad();
  readonly mixer: THREE.ShaderMaterial;
  readonly shower: THREE.ShaderMaterial;
  weight = 0;
  constructor(float: boolean) {
    const opts = { type: float ? THREE.FloatType : THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false } as const;
    this.sample = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.a = new THREE.WebGLRenderTarget(1, 1, opts);
    this.b = new THREE.WebGLRenderTarget(1, 1, opts);
    const vertexShader = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
    this.mixer = new THREE.ShaderMaterial({
      vertexShader, depthTest: false, depthWrite: false, toneMapped: false,
      uniforms: { prev: { value: null }, next: { value: null }, k: { value: 1 } },
      fragmentShader: 'uniform sampler2D prev; uniform sampler2D next; uniform float k; varying vec2 vUv; void main() { vec3 n = min(texture2D(next, vUv).rgb, vec3(6.0)); gl_FragColor = vec4(mix(texture2D(prev, vUv).rgb, n, k), 1.0); }',
    });
    this.shower = new THREE.ShaderMaterial({
      vertexShader, depthTest: false, depthWrite: false,
      uniforms: { map: { value: null } },
      fragmentShader: `uniform sampler2D map; varying vec2 vUv;
        float bwDither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
        void main() {
          gl_FragColor = vec4(texture2D(map, vUv).rgb, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor.rgb += (bwDither(gl_FragCoord.xy) - 0.5) / 255.0;
        }`,
    });
  }
  reset() { this.weight = 0; }
  size(w: number, h: number) {
    if (this.sample.width === w && this.sample.height === h) return;
    for (const t of [this.sample, this.a, this.b]) t.setSize(w, h);
    this.weight = 0;
  }
  add(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, weight: number) {
    gl.setRenderTarget(this.sample);
    gl.clear();
    gl.render(scene, camera);
    this.weight += weight;
    this.mixer.uniforms.prev!.value = this.a.texture;
    this.mixer.uniforms.next!.value = this.sample.texture;
    this.mixer.uniforms.k!.value = weight / this.weight;
    this.quad.material = this.mixer;
    gl.setRenderTarget(this.b);
    this.quad.render(gl);
    gl.setRenderTarget(null);
    [this.a, this.b] = [this.b, this.a];
  }
  /** Adds a picture drawn elsewhere (the steady look with its corner shading). */
  addFrom(gl: THREE.WebGLRenderer, tex: THREE.Texture, weight: number) {
    this.weight += weight;
    this.mixer.uniforms.prev!.value = this.a.texture; this.mixer.uniforms.next!.value = tex; this.mixer.uniforms.k!.value = weight / this.weight;
    this.quad.material = this.mixer; gl.setRenderTarget(this.b); this.quad.render(gl); gl.setRenderTarget(null); [this.a, this.b] = [this.b, this.a];
  }
  show(gl: THREE.WebGLRenderer, map: THREE.Texture = this.a.texture) {
    this.shower.uniforms.map!.value = map;
    this.quad.material = this.shower;
    gl.setRenderTarget(null);
    this.quad.render(gl);
  }
  dispose() { for (const t of [this.sample, this.a, this.b]) t.dispose(); this.mixer.dispose(); this.shower.dispose(); this.quad.dispose(); }
}

/** The steady look used while moving: the sun at its centre, half the sky as an even glow, half from overhead. */
function steady(rig: Rig | undefined, scene: THREE.Scene) {
  if (!rig) return;
  rig.sun.position.copy(rig.centre).addScaledVector(rig.dir, rig.dist);
  rig.sky.position.copy(rig.centre).add(v.set(0.28, 1, 0.22).normalize().multiplyScalar(rig.dist));
  if (rig.skies.length) {
    // The whole sky: straight above and four more ways, a share of its light from each.
    const share = (rig.skyI * 1.5) / (rig.skies.length + 1); rig.sky.intensity = share;
    rig.skies.forEach((l, i) => { const [x, y, z] = SKIES[i]!; l.position.copy(rig.centre).add(v.set(x, y, z).normalize().multiplyScalar(rig.dist)); l.intensity = share; });
    ambience(scene, rig, 0.3, 1);
    return;
  }
  rig.sky.intensity = rig.skyI * 0.35;
  ambience(scene, rig, 0.72, 1);
}
const v = new THREE.Vector3(); const t1 = new THREE.Vector3(); const t2 = new THREE.Vector3();

/** One sample: a point on the sun's disc, and one direction of the sky. */
function sampleLights(rig: Rig | undefined, i: number, scene: THREE.Scene) {
  if (!rig) return;
  const u1 = (0.5 + (i + 1) * R2A) % 1; const u2 = (0.5 + (i + 1) * R2B) % 1;
  t1.set(0, 1, 0).cross(rig.dir); if (t1.lengthSq() < 1e-4) t1.set(1, 0, 0); t1.normalize();
  t2.copy(rig.dir).cross(t1);
  const r = Math.sqrt(u1) * rig.spread; const a = u2 * Math.PI * 2;
  v.copy(rig.dir).addScaledVector(t1, Math.cos(a) * r).addScaledVector(t2, Math.sin(a) * r).normalize();
  rig.sun.position.copy(rig.centre).addScaledVector(v, rig.dist);
  // Uniform over the sky above the horizon.
  const y = 0.04 + 0.96 * ((0.5 + (i + 1) * 0.6180339887) % 1); const s = Math.sqrt(1 - y * y); const b = ((0.25 + (i + 1) * R2B) % 1) * Math.PI * 2;
  rig.sky.position.copy(rig.centre).addScaledVector(v.set(Math.cos(b) * s, y, Math.sin(b) * s), rig.dist);
  rig.sky.intensity = rig.skyI * 2 * 0.82; for (const l of rig.skies) l.intensity = 0;
  ambience(scene, rig, 0.18, 1);
}

/** A real move: the last breath of a damped orbit does not count. */
function differs(a: THREE.Matrix4, b: THREE.Matrix4) { for (let i = 0; i < 16; i++) if (Math.abs(a.elements[i]! - b.elements[i]!) > 2e-4) return true; return false; }

/** The steady look through an ambient-occlusion pass. */
const STEADY = 4;
class Corners {
  private c: EffectComposer; private ao: GTAOPass;
  constructor(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    this.c = new EffectComposer(gl, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })); this.c.renderToScreen = false;
    this.c.addPass(new RenderPass(scene, camera)); this.ao = new GTAOPass(scene, camera, 8, 8); this.ao.blendIntensity = 1.15;
    this.ao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.3, thickness: 1.4, scale: 1.25, samples: 14 }); this.c.addPass(this.ao);
  }
  get materials(): THREE.Material[] { return [this.ao.gtaoMaterial, this.ao.pdMaterial, this.ao.normalMaterial, this.ao.blendMaterial, this.ao.copyMaterial].filter(Boolean) as THREE.Material[]; }
  draw(w: number, h: number, ratio: number) { this.c.setPixelRatio(ratio); this.c.setSize(w, h); this.c.render(); return this.c.readBuffer.texture; }
  dispose() { this.c.dispose(); this.ao.dispose(); }
}

export interface DirectorProps {
  /** Anything that changes what is drawn; a new value starts the picture again. */
  version: string;
  /** Anything that can bring new materials or lights into the scene: their shaders are compiled before it is drawn again. */
  content: string;
  /** Photo looks on a real GPU: drawn in high range, with sampled pictures to save. */
  accumulate: boolean;
  /** Better graphics, moving or still. */
  better?: boolean;
  software: boolean;
  captureRef?: { current: (() => string | null) | null };
}

export function Director({ version, content, accumulate, better = false, software, captureRef }: DirectorProps) {
  const gl = useThree((s) => s.gl); const scene = useThree((s) => s.scene); const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate); const get = useThree((s) => s.get);
  const st = useMemo(() => ({
    samples: 0, last: 0, wasMoving: false, dirty: true, phase: '', timer: 0 as number,
    cam: new THREE.Matrix4(), proj: new THREE.Matrix4(),
  }), []);
  const acc = useMemo(() => (accumulate ? new Accumulator(!!gl.extensions.has('EXT_color_buffer_float')) : null), [accumulate, gl]);
  // Moving frames are drawn into the same kind of target as the still samples, so every material has one shader, not two.
  const motion = useMemo(() => (accumulate && gl.extensions.has('EXT_color_buffer_float') ? new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }) : null), [accumulate, gl]);
  const ao = useMemo(() => (accumulate ? new Corners(gl, scene, get().camera) : null), [accumulate, gl, scene, get]);
  useEffect(() => () => { acc?.dispose(); ao?.dispose(); motion?.dispose(); }, [acc, ao, motion]);
  const ready = useRef('');
  useEffect(() => {
    WARMING.add(gl); if (!ready.current) gl.domElement.dataset.picture = 'preparing';
    // A moment for the scene's own effects (the sky, textures) to be in place.
    let stop = () => {}; const t = window.setTimeout(() => { stop = warm(gl, scene, get().camera, motion, acc && motion ? [{ onto: null, materials: [acc.shower] }, { onto: motion, materials: [acc.mixer, ...(ao?.materials ?? [])] }] : [], () => { WARMING.delete(gl); ready.current = content; st.dirty = true; invalidate(); }); }, 0);
    return () => { window.clearTimeout(t); stop(); WARMING.delete(gl); };
  }, [content, better, gl, scene, get, motion, acc, ao, invalidate]);
  useEffect(() => { gl.shadowMap.autoUpdate = false; if (process.env.NODE_ENV !== 'production') (gl.domElement as unknown as { __bw: unknown }).__bw = get; return () => { window.clearTimeout(st.timer); }; }, [gl, st, get]);
  // A change of content: shadows and picture start again.
  useEffect(() => { st.dirty = true; st.samples = 0; acc?.reset(); gl.shadowMap.needsUpdate = true; invalidate(); }, [version, acc, gl, st, invalidate, size.width, size.height]);

  const native = typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1);
  const setRatio = (r: number) => { if (Math.abs(gl.getPixelRatio() - r) > 1e-3) gl.setPixelRatio(r); };
  const phase = (p: string) => { if (st.phase !== p) { st.phase = p; gl.domElement.dataset.picture = p; } };
  const draw = (camera: THREE.Camera, ratio: number, changed: boolean) => {
    setRatio(ratio);
    const rig = RIGS.get(scene);
    steady(rig, scene);
    // Shadows are drawn again only when something in the scene moved; the sky's (soft, and many) only when it changed for good.
    if (changed) gl.shadowMap.needsUpdate = true;
    for (const l of rig?.skies ?? []) { l.shadow.autoUpdate = false; if (st.dirty || l.shadow.map === null) l.shadow.needsUpdate = true; }
    st.samples = 0; acc?.reset();
    const w = Math.max(1, Math.floor(size.width * ratio)), h = Math.max(1, Math.floor(size.height * ratio));
    if (acc && better && ao) { acc.show(gl, ao.draw(size.width, size.height, ratio)); return; }
    if (acc && motion) {
      if (motion.width !== w || motion.height !== h) motion.setSize(w, h);
      gl.setRenderTarget(motion); gl.render(scene, camera); acc.show(gl, motion.texture);
      return;
    }
    gl.setRenderTarget(null);
    gl.render(scene, camera);
  };
  const addSample = (camera: THREE.PerspectiveCamera, a: Accumulator, w: number, h: number) => {
    const i = st.samples;
    const rig = RIGS.get(scene);
    gl.shadowMap.needsUpdate = true;
    const first = STEADY; if (i < first) steady(rig, scene); else sampleLights(rig, i - first, scene);
    const jx = ((0.5 + i * R2A) % 1) - 0.5; const jy = ((0.5 + i * R2B) % 1) - 0.5;
    camera.setViewOffset(w, h, jx, jy, w, h);
    // The first few samples are the steady look with soft corner shading; they stay in as the light that has bounced around.
    if (i < first && ao) a.addFrom(gl, ao.draw(size.width, size.height, gl.getPixelRatio()), (1.4 + 8 * (INDOOR.get(scene) ?? 0)) * 1);
    else a.add(gl, scene, camera, i < first ? 1.4 + 8 * (INDOOR.get(scene) ?? 0) : 1);
    camera.clearViewOffset();
    st.samples = i + 1;
  };

  useFrame(() => {
    if (WARMING.has(gl)) return;
    const camera = get().camera as THREE.PerspectiveCamera;
    const now = performance.now();
    camera.updateMatrixWorld();
    const moved = differs(st.cam, camera.matrixWorld) || differs(st.proj, camera.projectionMatrix);
    const busy = (BUSY.get(gl) ?? 0) > now;
    if (moved) { st.cam.copy(camera.matrixWorld); st.proj.copy(camera.projectionMatrix); }
    if (busy) invalidate();
    const going = moved || busy;
    phase(going ? 'moving' : 'settled');
    draw(camera, software ? 1 : better ? Math.min(2, native * 1.6) : Math.min(native, device.ratio), st.dirty || busy);
    st.dirty = false;
    // Keep movement smooth: a little less resolution when frames run late, a little more when there is room. What it
    // settles on is also how the still picture is drawn.
    const dt = now - st.last;
    if (going && !software && !better && st.wasMoving && dt < 200) {
      device.frame = device.frame * 0.85 + dt * 0.15;
      if (device.frame > 27 && device.ratio > 0.7) { device.ratio = Math.max(0.7, device.ratio * 0.9); device.frame = 20; }
      else if (device.frame < 17.5 && device.ratio < native) { device.ratio = Math.min(native, device.ratio * 1.02); }
    }
    st.wasMoving = going; st.last = now;
    if (going) { window.clearTimeout(st.timer); st.timer = window.setTimeout(() => invalidate(), 130); }
  }, 1);

  // A picture of the current view: finish it, at least twice the size on the page (2560 px at most), and read it back.
  useEffect(() => {
    if (!captureRef) return;
    const fn = () => {
      try {
        const camera = get().camera as THREE.PerspectiveCamera;
        const prev = gl.getPixelRatio();
        const ratio = Math.max(prev, Math.min(2, 2560 / Math.max(1, size.width)));
        gl.setPixelRatio(ratio);
        if (acc) {
          const w = Math.floor(size.width * ratio); const h = Math.floor(size.height * ratio);
          acc.size(w, h);
          if (acc.weight === 0) st.samples = 0;
          const want = st.samples > 24 ? st.samples : 24;
          while (st.samples < want) addSample(camera, acc, w, h);
          acc.show(gl);
        } else { steady(RIGS.get(scene), scene); gl.setRenderTarget(null); gl.render(scene, camera); }
        const url = gl.domElement.toDataURL('image/png');
        gl.setPixelRatio(prev);
        st.samples = 0; st.dirty = true; acc?.reset(); gl.shadowMap.needsUpdate = true;
        invalidate();
        return url;
      } catch { return null; }
    };
    captureRef.current = fn;
    return () => { if (captureRef.current === fn) captureRef.current = null; };
  }, [captureRef, acc, gl, scene, get, size.width, size.height, invalidate, st]);
  return null;
}
