'use client';
import { useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { SKIES, setRig } from './director';

/**
 * Sun, sky and reflections, all worked out from one thing: where the sun is. The sky is drawn once into a cube map for
 * each mood (so it costs nothing per frame) and the same sky lights the reflections.
 */
export interface SunPlace { /** Height above the horizon and bearing (degrees; 0 = straight in from the street, anticlockwise seen from above is positive toward the left). */ elev: number; az: number }

export function sunDirection({ elev, az }: SunPlace) {
  const e = THREE.MathUtils.degToRad(elev); const a = THREE.MathUtils.degToRad(az);
  return new THREE.Vector3(-Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
}

interface Mood {
  sun: string; sunI: number; sky: string; skyI: number; ground: string; env: number; exposure: number;
  zenith: string; horizon: string; haze: string; glow: string; glowI: number; cloudLit: string; cloudShade: string; cover: number; back: number; stars: number;
}
/** Keyframes by sun height; everything between is blended. */
const KEYS: [number, Mood][] = [
  [-12, { sun: '#93a6d8', sunI: 0.05, sky: '#22304f', skyI: 0.16, ground: '#0d1018', env: 0.12, exposure: 1.15, zenith: '#060a16', horizon: '#16203a', haze: '#1a2236', glow: '#2c3555', glowI: 0.3, cloudLit: '#1b2338', cloudShade: '#0e1322', cover: 0.4, back: 1, stars: 1 }],
  [-4, { sun: '#ff9a6a', sunI: 0.08, sky: '#7a8cc4', skyI: 0.95, ground: '#453f42', env: 0.4, exposure: 1.3, zenith: '#1a2c57', horizon: '#8d7f9c', haze: '#6f6a80', glow: '#ff8a48', glowI: 1.1, cloudLit: '#f08f72', cloudShade: '#4d4b72', cover: 0.5, back: 0.72, stars: 0.35 }],
  [3, { sun: '#ff9a58', sunI: 1.5, sky: '#8296c2', skyI: 1.05, ground: '#6b5c50', env: 0.5, exposure: 1.34, zenith: '#33528c', horizon: '#e0b59c', haze: '#c9a898', glow: '#ffa050', glowI: 1.2, cloudLit: '#ffc39a', cloudShade: '#8a7c93', cover: 0.5, back: 0.95, stars: 0 }],
  [14, { sun: '#ffcf98', sunI: 3.1, sky: '#a9c3e6', skyI: 1.0, ground: '#857867', env: 0.5, exposure: 1.04, zenith: '#3d72bb', horizon: '#dfe0da', haze: '#d8d9d6', glow: '#ffdcae', glowI: 0.6, cloudLit: '#fff4e4', cloudShade: '#a9b0c0', cover: 0.5, back: 1, stars: 0 }],
  [34, { sun: '#ffe9cd', sunI: 3.9, sky: '#b6cfee', skyI: 1.12, ground: '#8f836d', env: 0.5, exposure: 0.86, zenith: '#2a6fd0', horizon: '#a9cbee', haze: '#d5e2ec', glow: '#fff2dc', glowI: 0.35, cloudLit: '#ffffff', cloudShade: '#b3bfcf', cover: 0.52, back: 1.25, stars: 0 }],
  [70, { sun: '#fff6ea', sunI: 4.3, sky: '#bfd6f0', skyI: 1.2, ground: '#978b76', env: 0.5, exposure: 0.8, zenith: '#2668c8', horizon: '#a5c8ec', haze: '#d2dee8', glow: '#ffffff', glowI: 0.25, cloudLit: '#ffffff', cloudShade: '#b9c5d4', cover: 0.5, back: 1, stars: 0 }],
];
const mix = (a: string, b: string, t: number) => new THREE.Color(a).lerp(new THREE.Color(b), t);
interface Blend extends Record<Exclude<keyof Mood, 'sun' | 'sky' | 'ground' | 'zenith' | 'horizon' | 'haze' | 'glow' | 'cloudLit' | 'cloudShade'>, number> {
  sun: THREE.Color; sky: THREE.Color; ground: THREE.Color; zenith: THREE.Color; horizon: THREE.Color; haze: THREE.Color; glow: THREE.Color; cloudLit: THREE.Color; cloudShade: THREE.Color;
}
export function moodAt(elev: number): Blend {
  let i = KEYS.findIndex(([e]) => e > elev); if (i === 0) i = 1; if (i < 0) i = KEYS.length - 1;
  const [e0, a] = KEYS[i - 1]!; const [e1, b] = KEYS[i]!;
  const t = Math.min(1, Math.max(0, (elev - e0) / (e1 - e0)));
  return Object.fromEntries(Object.entries(a).map(([k, v]) => { const w = b[k as keyof Mood]; return [k, typeof v === 'string' ? mix(v, w as string, t) : v + ((w as number) - v) * t]; })) as unknown as Blend;
}

const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
uniform vec3 uSun, uSunCol, uZenith, uHorizon, uHaze, uGlow, uLit, uShade, uGround;
uniform float uGlowI, uCover, uStars, uDisc, uFloor;
float h3(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h3(i), h3(i + vec2(1., 0.)), u.x), mix(h3(i + vec2(0., 1.)), h3(i + vec2(1., 1.)), u.x), u.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 6; i++) { s += a * n2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; } return s; }
void main() {
  vec3 d = normalize(vDir);
  float y = max(d.y, 0.0);
  vec3 c = mix(uZenith, uHorizon, pow(1.0 - y, 6.0));
  c = mix(c, uHaze, smoothstep(0.1, 0.0, y) * 0.7);
  float sd = max(dot(d, uSun), 0.0);
  float az = max(dot(normalize(d.xz + 1e-5), normalize(uSun.xz + 1e-5)), 0.0);
  c = mix(c, uGlow, clamp(uGlowI * pow(az, 3.0) * pow(1.0 - y, 9.0) * 0.8, 0.0, 1.0));
  c += uSunCol * (pow(sd, 18.0) * 0.16 * uGlowI + pow(sd, 1400.0) * 9.0 * uDisc);
  if (d.y > 0.015) {
    vec2 p = d.xz / (d.y + 0.16) * 0.95 + vec2(3.7, 1.3);
    float n = fbm(p);
    float edge = 1.0 - uCover;
    float dens = smoothstep(edge, edge + 0.2, n);
    float toward = fbm(p + normalize(uSun.xz + 1e-5) * 0.16);
    float lit = clamp(0.62 + (n - toward) * 2.6, 0.0, 1.0);
    vec3 cl = mix(uShade, uLit, lit);
    cl = mix(cl, uGlow * 1.1, clamp(uGlowI * 0.5 * pow(az, 4.0) * (1.0 - y), 0.0, 0.8));
    c = mix(c, cl, dens * smoothstep(0.02, 0.13, d.y) * 0.9);
    float st = step(0.9982, h3(floor(d.xz / (d.y + 0.4) * 190.0)));
    c += st * uStars * (1.0 - dens) * smoothstep(0.1, 0.5, d.y) * 0.8;
  }
  if (d.y < 0.0) c = mix(uHaze, uGround, uFloor * smoothstep(0.0, -0.08, d.y));
  gl_FragColor = vec4(c, 1.0);
}`;

let skyMesh: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial> | null = null;
function skyScene() {
  if (!skyMesh) {
    skyMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, toneMapped: false, fog: false,
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: SKY_FRAG,
      uniforms: Object.fromEntries(['uSun', 'uSunCol', 'uZenith', 'uHorizon', 'uHaze', 'uGlow', 'uLit', 'uShade', 'uGround'].map((k) => [k, { value: new THREE.Vector3() }])
        .concat(['uGlowI', 'uCover', 'uStars', 'uDisc', 'uFloor'].map((k) => [k, { value: 0 }]) as never)),
    }));
  }
  const s = new THREE.Scene(); s.add(skyMesh); return s;
}

/** The sky for a sun position, as the background and as the light in reflections. */
function SkyMap({ dir, mood, low, background = true }: { dir: THREE.Vector3; mood: Blend; low: boolean; background?: boolean }) {
  const gl = useThree((s) => s.gl); const scene = useThree((s) => s.scene); const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const s = skyScene(); const u = skyMesh!.material.uniforms as Record<string, { value: THREE.Vector3 & number }>;
    const set = (k: string, c: THREE.Color | THREE.Vector3) => { if (c instanceof THREE.Color) u[k]!.value.set(c.r, c.g, c.b); else u[k]!.value.copy(c); };
    set('uSun', dir); set('uSunCol', mood.sun); set('uZenith', mood.zenith); set('uHorizon', mood.horizon); set('uHaze', mood.haze); set('uGlow', mood.glow); set('uLit', mood.cloudLit); set('uShade', mood.cloudShade);
    const floor = mood.ground.clone().multiplyScalar(0.8); set('uGround', floor);
    const num = (k: string, v: number) => { (u[k] as unknown as { value: number }).value = v; };
    num('uGlowI', mood.glowI); num('uCover', mood.cover); num('uStars', mood.stars);
    const tone = gl.toneMapping; gl.toneMapping = THREE.NoToneMapping;
    const draw = (size: number, disc: number, ground: number) => {
      const rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: size > 300, minFilter: size > 300 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter });
      num('uDisc', disc); num('uFloor', ground);
      const cam = new THREE.CubeCamera(0.1, 10, rt); cam.update(gl, s);
      return rt;
    };
    const back = background ? draw(low ? 512 : 1024, 1, 0) : null;
    const small = draw(256, 0.25, 1);
    const pmrem = new THREE.PMREMGenerator(gl);
    const env = pmrem.fromCubemap(small.texture);
    pmrem.dispose(); small.dispose();
    gl.toneMapping = tone;
    if (back) scene.background = back.texture; scene.environment = env.texture;
    scene.backgroundIntensity = mood.back; scene.environmentIntensity = mood.env;
    invalidate();
    return () => { if (back && scene.background === back.texture) scene.background = null; if (scene.environment === env.texture) scene.environment = null; back?.dispose(); env.dispose(); };
  }, [gl, scene, dir, mood, low, background, invalidate]);
  return null;
}

/** The two shadowed lights (sun and sky) and the even fill, registered so the renderer can move them while it samples. */
function Lamps({ dir, centre, half, dist, sunColor, sunI, skyColor, skyI, ground, spread, res, env, better = false }: {
  dir: THREE.Vector3; centre: THREE.Vector3; half: number; dist: number; sunColor: THREE.Color; sunI: number; skyColor: THREE.Color; skyI: number; ground: THREE.Color; spread: number; res: number; env: number; better?: boolean;
}) {
  const scene = useThree((s) => s.scene); const invalidate = useThree((s) => s.invalidate);
  const sun = useRef<THREE.DirectionalLight>(null); const sky = useRef<THREE.DirectionalLight>(null); const hemi = useRef<THREE.HemisphereLight>(null); const more = useRef<(THREE.DirectionalLight | null)[]>([]);
  const aim = useMemo(() => { const o = new THREE.Object3D(); o.position.copy(centre); o.updateMatrixWorld(); return o; }, [centre]);
  useEffect(() => {
    if (!sun.current || !sky.current || !hemi.current) return;
    sun.current.target = aim; sky.current.target = aim;
    const skies = more.current.filter((l): l is THREE.DirectionalLight => !!l); for (const l of skies) l.target = aim;
    setRig(scene, { sun: sun.current, sky: sky.current, hemi: hemi.current, skies, dir, centre, dist, spread, skyColor, groundColor: ground, skyI, sunI, lum: Math.min(1.15, skyI), env });
    invalidate();
    return () => setRig(scene, null);
  }, [scene, aim, dir, centre, dist, spread, skyColor, ground, skyI, sunI, env, better, invalidate]);
  const cam: [number, number, number, number, number, number] = [-half, half, half, -half, 1, dist * 2];
  return (
    <>
      <hemisphereLight ref={hemi} args={[skyColor, ground, 1]} intensity={skyI} />
      <directionalLight key={`s${res}`} ref={sun} color={sunColor} intensity={sunI} castShadow shadow-mapSize={[res, res]} shadow-bias={-0.0003} shadow-normalBias={0.03}>
        <orthographicCamera attach="shadow-camera" args={cam} />
      </directionalLight>
      <directionalLight key={`k${res}`} ref={sky} color={skyColor} intensity={0} castShadow shadow-mapSize={[res / 2, res / 2]} shadow-bias={-0.0006} shadow-normalBias={0.05}>
        <orthographicCamera attach="shadow-camera" args={cam} />
      </directionalLight>
      {better && SKIES.map((_, i) => (
        <directionalLight key={`m${i}`} ref={(l) => { more.current[i] = l; }} color={skyColor} intensity={0} castShadow shadow-mapSize={[1024, 1024]} shadow-bias={-0.0008} shadow-normalBias={0.07}>
          <orthographicCamera attach="shadow-camera" args={cam} />
        </directionalLight>
      ))}
    </>
  );
}

export interface Extent { minX: number; maxX: number; minZ: number; maxZ: number; height: number }

/** Light for the photo look. */
/** An overcast sky: grey, bright and even, with hardly any sun. */
function overcast(m: Blend): Blend {
  const g = (c: string) => new THREE.Color(c); return { ...m, sunI: 0.35, skyI: 1.25, sky: g('#c3ccd4'), zenith: g('#808c97'), horizon: g('#b4bec6'), haze: g('#aeb8c0'), cloudLit: g('#c2cad1'), cloudShade: g('#6c7680'), cover: 0.78, glowI: 0.05, env: 0.55, exposure: m.exposure * 1.22, back: 0.9 };
}

export function PhotoLighting({ sun, extent, reach, low, rain = false, better = false }: { sun: SunPlace; extent: Extent; reach: number; low: boolean; rain?: boolean; better?: boolean }) {
  const mood = useMemo(() => (rain ? overcast(moodAt(Math.max(20, sun.elev))) : moodAt(sun.elev)), [sun.elev, rain]);
  // A sun on or under the horizon still lights from just above it (its light is nearly gone by then).
  const dir = useMemo(() => sunDirection({ elev: Math.max(2, sun.elev), az: sun.az }), [sun.elev, sun.az]);
  const skyDir = useMemo(() => sunDirection(sun), [sun.elev, sun.az]); // eslint-disable-line react-hooks/exhaustive-deps
  const { centre, half } = useMemo(() => fit(extent), [extent.minX, extent.maxX, extent.minZ, extent.maxZ, extent.height]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <fog attach="fog" args={[mood.haze, reach * 3, reach * 16]} />
      <SkyMap dir={skyDir} mood={mood} low={low} />
      <Lamps dir={dir} centre={centre} half={half} dist={half * 3} sunColor={mood.sun} sunI={mood.sunI * (sun.elev <= 0 ? Math.max(0, 1 + sun.elev / 4) : 1)} skyColor={mood.sky} skyI={mood.skyI} ground={mood.ground} spread={0.011} env={mood.env} better={better} res={low ? 1024 : half > 26 ? 4096 : 2048} />
      <Exposure value={mood.exposure} />
    </>
  );
}

function fit(e: Extent) {
  const centre = new THREE.Vector3((e.minX + e.maxX) / 2, e.height * 0.35, (e.minZ + e.maxZ) / 2);
  const half = Math.hypot(e.maxX - e.minX, e.maxZ - e.minZ, e.height) / 2 + 2;
  return { centre, half };
}

/** Light for a floor seen from above, like a model under studio lights. */
export function FloorLighting({ extent, dark, low, better = false }: { extent: Extent; dark: boolean; low: boolean; better?: boolean }) {
  const { centre, half } = useMemo(() => fit(extent), [extent.minX, extent.maxX, extent.minZ, extent.maxZ, extent.height]); // eslint-disable-line react-hooks/exhaustive-deps
  const dir = useMemo(() => new THREE.Vector3(-0.42, 1, 0.4).normalize(), []);
  const c = useMemo(() => ({ sun: new THREE.Color('#fff2dc'), sky: new THREE.Color('#f4f5f7'), ground: new THREE.Color('#8f877c') }), []);
  const mood = useMemo(() => moodAt(40), []);
  return (
    <>
      <SkyMap dir={dir} mood={mood} low={low} background={false} />
      <color attach="background" args={[dark ? '#24272a' : '#e9e6df']} />
      <Lamps dir={dir} centre={centre} half={half} dist={half * 3} sunColor={c.sun} sunI={2.1} skyColor={c.sky} skyI={1.7} ground={c.ground} spread={0.05} env={mood.env * 0.6} better={better} res={low ? 1024 : 2048} />
      <Exposure value={0.92} />
    </>
  );
}

/** ACES filmic tone mapping and sRGB output are react-three-fiber's defaults; the mood only sets the exposure. */
export function Exposure({ value }: { value: number }) {
  const gl = useThree((s) => s.gl); const invalidate = useThree((s) => s.invalidate);
  useEffect(() => { gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = value; invalidate(); }, [gl, value, invalidate]);
  return null;
}
