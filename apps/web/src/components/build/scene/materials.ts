import * as THREE from 'three';

// ---------------------------------------------------------------- facade materials

/**
 * Procedural surface patterns, worked out in the fragment shader from world position and normal (so merged boxes need
 * no UVs): render mottling, coursed stone, running-bond brick, timber boards and grain, board-marked concrete, tiles
 * and pavers. Joints are antialiased with fwidth and the pattern fades to its average colour once units get smaller
 * than a few pixels, so distant facades never shimmer.
 */
export type Pattern = 'none' | 'render' | 'stone' | 'brick' | 'boards' | 'grain' | 'concrete' | 'tile' | 'pavers' | 'floor-tile' | 'floor-wood' | 'cloth' | 'wet-tile';
const PATTERN_ID: Record<Pattern, number> = { none: 0, render: 1, stone: 2, brick: 3, boards: 4, grain: 5, concrete: 6, tile: 7, pavers: 8, 'floor-tile': 9, 'floor-wood': 10, cloth: 11, 'wet-tile': 12 };

const PATTERN_COMMON = /* glsl */ `
varying vec3 vBwPos;
varying vec3 vBwNor;
float bwHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float bwNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(bwHash(i), bwHash(i + vec2(1.0, 0.0)), u.x), mix(bwHash(i + vec2(0.0, 1.0)), bwHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// Units of size s (m) in rows, each row shifted by fract(row * shift); joints j (m) wide.
// Returns (unit id, joint amount 0..1, detail fade 0..1).
vec4 bwUnits(vec2 p, vec2 s, float j, float shift) {
  vec2 c = p / s;
  vec2 fw = max(fwidth(c), vec2(1e-5));
  float row = floor(c.y);
  c.x += fract(row * shift);
  vec2 id = floor(c); vec2 f = c - id;
  vec2 w = 0.5 * vec2(j) / s;
  vec2 d = min(f, 1.0 - f);
  vec2 jj = 1.0 - smoothstep(w, w + fw, d);
  float fade = 1.0 - smoothstep(0.18, 0.5, max(fw.x, fw.y));
  return vec4(id, max(jj.x, jj.y) * fade, fade);
}
`;

const PATTERN_APPLY = /* glsl */ `
float bwH = 0.0;
{
  vec3 an = abs(vBwNor);
  bool flatFace = an.y > 0.6;
  vec2 p = flatFace ? vBwPos.xz : vec2(an.x > an.z ? vBwPos.z : vBwPos.x, vBwPos.y);
  vec3 base = diffuseColor.rgb;
  vec3 col = base;
  float detail = 1.0 - smoothstep(0.02, 0.08, max(fwidth(p.x), fwidth(p.y)));
  if (uPat == 1) {
  // Painted render: a fine trowelled texture, a slow drift in tone, rain streaks that fade downward.
  float fine = bwNoise(p * 60.0) * 0.6 + bwNoise(p * 140.0) * 0.4;
  col *= 1.0 + (bwNoise(p * 0.9) - 0.5) * 0.06 + (bwNoise(p * 7.0) - 0.5) * 0.03 * detail;
  if (!flatFace) col *= 1.0 - 0.07 * smoothstep(0.55, 0.9, bwNoise(vec2(p.x * 3.1, p.y * 0.25))) * smoothstep(0.35, 1.0, fract(p.y / 3.1 + 0.02));
  bwH = fine * 0.0016 * (1.0 - smoothstep(0.004, 0.02, max(fwidth(p.x), fwidth(p.y))));
  } else if (uPat == 2) {
  vec4 u = bwUnits(p + vec2(0.0, 0.07), vec2(0.62, 0.31), 0.014, 0.37);
  vec2 id = u.xy + (bwHash(u.xy + 5.0) > 0.62 ? vec2(step(0.5, fract((p.x + 0.0) / 0.62 + fract(u.y * 0.37))) * 0.5, 0.0) : vec2(0.0));
  float h = bwHash(id);
  vec3 stone = base * (0.8 + 0.4 * h) * mix(vec3(1.0), vec3(1.07, 1.0, 0.9), bwHash(id + 3.1));
  stone *= 0.93 + 0.14 * bwNoise(p * 13.0) * detail;
  col = mix(base * (0.98 + 0.06 * bwNoise(p * 0.8)), stone, u.w);
  col = mix(col, base * 0.5, u.z * 0.85);
  bwH = ((1.0 - u.z) * (0.012 + 0.014 * h) + bwNoise(p * 13.0) * 0.01) * u.w;
  } else if (uPat == 3) {
  vec4 u = bwUnits(p, vec2(0.225, 0.075), 0.01, 0.5);
  float h = bwHash(u.xy);
  vec3 brick = base * (0.8 + 0.38 * h) * mix(vec3(1.0), vec3(0.9, 0.97, 1.05), bwHash(u.xy + 9.7));
  col = mix(base * 1.02, brick, u.w);
  col = mix(col, vec3(0.5, 0.47, 0.43), u.z * 0.9);
  bwH = ((1.0 - u.z) * 0.007 + bwNoise(p * 40.0) * 0.002) * u.w;
  } else if (uPat == 4) {
  float row = floor(p.y / 0.15);
  float fy = fract(p.y / 0.15);
  float seg = floor((p.x + bwHash(vec2(row, 1.0)) * 2.4) / 2.4);
  float h = bwHash(vec2(row, seg));
  float fwy = max(fwidth(p.y / 0.15), 1e-5);
  float gap = (1.0 - smoothstep(0.06, 0.06 + fwy, fy)) * (1.0 - smoothstep(0.15, 0.5, fwy));
  vec3 board = base * (0.84 + 0.3 * h) * (0.9 + 0.2 * bwNoise(vec2(p.x * 1.4, p.y * 48.0)) * detail);
  col = mix(board, base * 0.35, gap * 0.9);
  bwH = (1.0 - gap) * 0.01 * detail;
  } else if (uPat == 5) {
  col *= 0.9 + 0.2 * bwNoise(vec2(p.x * 26.0, p.y * 1.6)) * detail + 0.06 * (bwNoise(p * 3.0) - 0.5);
  } else if (uPat == 6) {
  vec4 u = bwUnits(p, vec2(2.4, 1.2), 0.012, 0.0);
  col *= 0.95 + 0.1 * bwNoise(p * 1.7) + 0.05 * bwNoise(p * 9.0) * detail + 0.04 * (bwHash(u.xy) - 0.5);
  col = mix(col, col * 0.72, u.z);
  bwH = ((1.0 - u.z) * 0.005 + bwNoise(p * 20.0) * 0.0012) * detail;
  } else if (uPat == 7) {
  vec4 u = bwUnits(p, vec2(0.3, 0.1), 0.007, 0.5);
  vec3 tile = base * (0.84 + 0.3 * bwHash(u.xy));
  col = mix(base, tile, u.w);
  col = mix(col, base * 0.55, u.z * 0.8);
  bwH = (1.0 - u.z) * 0.005 * u.w;
  } else if (uPat == 8) {
  vec4 u = bwUnits(p, vec2(0.6, 0.6), 0.008, 0.5);
  col = mix(base, base * (0.9 + 0.2 * bwHash(u.xy)) * (0.96 + 0.08 * bwNoise(p * 6.0)), u.w);
  col = mix(col, base * 0.62, u.z);
  bwH = ((1.0 - u.z) * 0.006 + bwNoise(p * 9.0) * 0.002) * u.w;
  } else if (uPat == 9) {
  // Large polished floor tiles (0.8 m) with thin joints and a soft cloud.
  vec4 u = bwUnits(p, vec2(0.8, 0.8), 0.004, 0.0);
  col = base * (0.98 + 0.04 * bwHash(u.xy)) * (0.97 + 0.06 * bwNoise(p * 5.0 + bwHash(u.xy) * 9.0));
  col = mix(col, base * 0.72, u.z);
  } else if (uPat == 10) {
  // Wood floor: long boards, each its own tone.
  vec2 q = vec2(p.y, p.x);
  vec4 u = bwUnits(q, vec2(1.5, 0.16), 0.003, 0.37);
  col = base * (0.82 + 0.34 * bwHash(u.xy)) * (0.9 + 0.2 * bwNoise(vec2(q.x * 2.0, q.y * 46.0) + bwHash(u.xy) * 30.0) * detail);
  col = mix(col, base * 0.4, u.z * 0.8);
  } else if (uPat == 11) {
  // Woven cloth.
  col *= 0.9 + 0.2 * bwNoise(p * 90.0) * detail + 0.08 * bwNoise(p * 6.0);
  bwH = bwNoise(p * 160.0) * 0.0012 * detail;
  } else if (uPat == 12) {
  // Small wall and floor tiles for wet rooms.
  vec4 u = bwUnits(p, vec2(0.3, 0.3), 0.004, 0.0);
  col = base * (0.97 + 0.05 * bwHash(u.xy));
  col = mix(col, base * 0.75, u.z);
  }
  diffuseColor.rgb = col;
}
`;

const RELIEF = /* glsl */ `
#include <normal_fragment_maps>
{
  vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
  vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
  float det = dot(sx, r1) * faceDirection;
  vec3 gr = sign(det) * (dFdx(bwH) * r1 + dFdy(bwH) * r2);
  normal = normalize(abs(det) * normal - gr * 0.8);
}
`;

/** The weather on every outdoor surface: how wet it is (0 to 1). Shared by all scenes; set from the environment. */
export const WET = { value: 0 };
const DRY = { value: 0 };
/** Rain darkens a surface, fills its pores so it shines, and stands in puddles on the flat. */
const WET_COLOUR = /* glsl */ `
#include <color_fragment>
float bwPud = 0.0;
if (uWet > 0.001) { float up = smoothstep(0.4, 0.9, vBwNor.y); bwPud = up * smoothstep(0.56, 0.7, bwNoise(vBwPos.xz * 0.55) * 0.75 + bwNoise(vBwPos.xz * 2.1) * 0.25) * smoothstep(0.45, 1.0, uWet);
  diffuseColor.rgb *= 1.0 - uWet * mix(0.2, 0.36, up); diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.55, bwPud); }`;
const WET_GLOSS = /* glsl */ `
#include <roughnessmap_fragment>
if (uWet > 0.001) { float up = smoothstep(0.4, 0.9, vBwNor.y); roughnessFactor = mix(roughnessFactor, roughnessFactor * mix(0.62, 0.36, up), uWet); roughnessFactor = mix(roughnessFactor, 0.04, bwPud); }`;

export function patterned(color: string, roughness: number, metalness: number, pattern: Pattern): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
  if (pattern === 'none') return m;
  const id = PATTERN_ID[pattern];
  // Render, stone, brick, boards, concrete, tiles and paving stand outdoors; floors, cloth and furniture do not.
  const outdoors = id <= 8 && id !== 5;
  // One shader draws every pattern (which one is a value, not a program), so a house needs one, not a dozen.
  m.customProgramCacheKey = () => 'bw-pattern';
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uPat = { value: id }; sh.uniforms.uWet = outdoors ? WET : DRY;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBwPos;\nvarying vec3 vBwNor;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBwPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvBwNor = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform int uPat;\nuniform float uWet;\n${PATTERN_COMMON}`)
      .replace('#include <color_fragment>', `${WET_COLOUR}\n${PATTERN_APPLY.replace('diffuseColor.rgb = col;', 'diffuseColor.rgb = mix(col, base, bwPud * 0.6);')}`)
      .replace('#include <normal_fragment_maps>', RELIEF)
      .replace('#include <roughnessmap_fragment>', WET_GLOSS);
  };
  return m;
}

/** Clear glass: you see the room through it, and the sky in it where you look along it. */
export function glassMaterial(color: string, strength = 1, tint = 0.16): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.03, metalness: 0, transparent: true, depthWrite: false });
  m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.customProgramCacheKey = () => 'bw-glass';
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uGlass = { value: new THREE.Vector2(strength, tint) };
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform vec2 uGlass;\nvoid main() {');
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
      float bwF = pow(1.0 - clamp(abs(dot(normalize(vViewPosition), normal)), 0.0, 1.0), 4.0);
      float bwA = mix(uGlass.y, 0.8, bwF);
      gl_FragColor = vec4(totalDiffuse * bwA * 0.35 + totalSpecular * uGlass.x * (1.0 + 2.4 * bwF), bwA);`);
  };
  return m;
}

/** Roof coverings, drawn along the slope (the geometry's uv is metres along the eave and up the slope). */
export function roofMaterial(color: string, finish: string): THREE.MeshStandardMaterial {
  const kind = finish === 'standing-seam' ? 1 : finish === 'aluminium' ? 2 : finish === 'stone-coated' ? 3 : 4;
  const look = { 1: [0.42, 0.45], 2: [0.5, 0.3], 3: [0.86, 0], 4: [0.8, 0] }[kind]!;
  const m = new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: look[0]!, metalness: look[1]! });
  m.customProgramCacheKey = () => `bw-roof-${kind}`;
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vRoof;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoof = uv;');
    sh.fragmentShader = `#define BW_ROOF ${kind}\n` + sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vRoof;\n${PATTERN_COMMON.replace('varying vec3 vBwPos;\nvarying vec3 vBwNor;', '')}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float bwH = 0.0;
        { vec2 p = vRoof; vec3 base = diffuseColor.rgb; float fade = 1.0 - smoothstep(0.03, 0.12, max(fwidth(p.x), fwidth(p.y)));
        #if BW_ROOF == 1
          float f = fract(p.x / 0.45); float rib = smoothstep(0.06, 0.03, min(f, 1.0 - f));
          diffuseColor.rgb = base * (1.0 + (bwNoise(p * vec2(1.2, 0.5)) - 0.5) * 0.06) * mix(1.0, 0.82, rib * fade * 0.6); bwH = rib * 0.03 * fade;
        #elif BW_ROOF == 2
          float w = 0.5 + 0.5 * cos(p.x * 31.4159); bwH = w * 0.02 * fade;
          float lap = smoothstep(0.02, 0.0, abs(fract(p.y / 2.4) - 0.5) * 2.4 - 0.01);
          diffuseColor.rgb = base * (0.94 + 0.1 * w * fade) * (1.0 - lap * 0.18 * fade) * (1.0 + (bwNoise(p * 0.8) - 0.5) * 0.08);
        #else
          float row = floor(p.y / 0.34); float fy = fract(p.y / 0.34); float fx = fract(p.x / 0.3 + row * 0.5); float col = floor(p.x / 0.3 + row * 0.5);
          float h = bwHash(vec2(col, row));
          float wave = 0.5 + 0.5 * cos(fx * 6.2832);
          bwH = ((1.0 - fy) * 0.028 + wave * ${kind === 3 ? '0.016' : '0.03'}) * fade;
          diffuseColor.rgb = base * mix(1.0, (0.82 + 0.34 * h) * (0.9 + 0.14 * wave), fade) * mix(1.0, 0.62, smoothstep(0.1, 0.0, fy) * fade);
          ${kind === 3 ? 'diffuseColor.rgb *= 0.86 + 0.28 * bwNoise(p * 90.0) * fade;' : ''}
        #endif
        }`)
      .replace('#include <normal_fragment_maps>', RELIEF);
  };
  return m;
}

/** Cuts a material away inside boxes on the ground (x, z) below a height: how a roof stops where another wing begins. */
export function clipTo<M extends THREE.Material>(m: M, rects: { x0: number; x1: number; z0: number; z1: number; top: number }[]): M {
  if (!rects.length) return m;
  const n = rects.length; const prev = m.onBeforeCompile.bind(m); const key = m.customProgramCacheKey.bind(m)();
  const a = rects.map((r) => new THREE.Vector4(r.x0, r.x1, r.z0, r.z1)); const t = rects.map((r) => r.top);
  m.customProgramCacheKey = () => `${key}|clip${n}`;
  m.onBeforeCompile = (sh, gl) => {
    prev(sh, gl);
    sh.uniforms.uClipR = { value: a }; sh.uniforms.uClipT = { value: t };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vClip;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvClip = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', `varying vec3 vClip;\nuniform vec4 uClipR[${n}];\nuniform float uClipT[${n}];\nvoid main() {\nfor (int i = 0; i < ${n}; i++) { vec4 r = uClipR[i]; if (vClip.x > r.x && vClip.x < r.y && vClip.z > r.z && vClip.z < r.w && vClip.y < uClipT[i]) discard; }`);
  };
  return m;
}
