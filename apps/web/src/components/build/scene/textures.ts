import * as THREE from 'three';

/** Small pictures drawn on a canvas once and shared: leaves, palm fronds, a distant tree line, grass. Nothing is downloaded. */
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const random = rng;

const cache = new Map<string, THREE.CanvasTexture>();
function make(key: string, w: number, h: number, draw: (c: CanvasRenderingContext2D, r: () => number) => void, seed = 7): THREE.CanvasTexture {
  const hit = cache.get(key);
  if (hit) return hit;
  const el = document.createElement('canvas'); el.width = w; el.height = h;
  const c = el.getContext('2d')!;
  draw(c, rng(seed));
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  cache.set(key, t);
  return t;
}

function leaf(c: CanvasRenderingContext2D, x: number, y: number, len: number, wide: number, a: number, fill: string) {
  c.save(); c.translate(x, y); c.rotate(a); c.fillStyle = fill;
  c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(len * 0.45, -wide, len, 0); c.quadraticCurveTo(len * 0.45, wide, 0, 0); c.fill();
  c.restore();
}

/** A spray of leaves on an otherwise clear square. */
export const leafTexture = () => make('leaf', 256, 256, (c, r) => {
  // Opaque-coloured clear pixels, so the edges never fringe dark when the texture is shrunk.
  for (let i = 0; i < 210; i++) {
    const a = r() * Math.PI * 2; const d = Math.sqrt(r()) * 96;
    const shade = 0.55 + 0.45 * r();
    const g = Math.round(150 * shade + 40); const red = Math.round(g * (0.62 + 0.2 * r())); const b = Math.round(g * 0.36);
    leaf(c, 128 + Math.cos(a) * d, 128 + Math.sin(a) * d, 22 + r() * 16, 6 + r() * 4, a + (r() - 0.5) * 2.2, `rgb(${red},${g},${b})`);
  }
});

export const flowerTexture = () => make('flower', 128, 128, (c, r) => {
  for (let i = 0; i < 60; i++) leaf(c, 64 + (r() - 0.5) * 60, 64 + (r() - 0.5) * 60, 14 + r() * 10, 4, r() * 7, `rgb(${70 + r() * 30},${120 + r() * 40},50)`);
  const hues = ['#e9558a', '#f6c453', '#f4f0ea', '#d8403d', '#b05bc9'];
  for (let i = 0; i < 26; i++) {
    const x = 18 + r() * 92, y = 18 + r() * 92, s = 4 + r() * 4; c.fillStyle = hues[Math.floor(r() * hues.length)]!;
    for (let k = 0; k < 5; k++) { const a = (k / 5) * 6.283; c.beginPath(); c.arc(x + Math.cos(a) * s * 0.7, y + Math.sin(a) * s * 0.7, s * 0.62, 0, 7); c.fill(); }
    c.fillStyle = '#f7e08a'; c.beginPath(); c.arc(x, y, s * 0.4, 0, 7); c.fill();
  }
}, 21);

/** One palm frond, stem along x, tip at the right. */
export const frondTexture = () => make('frond', 512, 128, (c, r) => {
  c.strokeStyle = '#8a9a4c'; c.lineWidth = 5; c.beginPath(); c.moveTo(0, 64); c.lineTo(505, 64); c.stroke();
  for (let i = 0; i < 62; i++) {
    const t = i / 62; const x = 20 + t * 480; const len = 62 * Math.sin(Math.PI * Math.min(1, 0.22 + t * 0.78)) + 10;
    for (const s of [-1, 1]) { const g = 112 + r() * 55; leaf(c, x, 64, len * (0.85 + r() * 0.3), 4.4, s * (0.95 - t * 0.35 + (r() - 0.5) * 0.1), `rgb(${Math.round(g * 0.72)},${Math.round(g)},${Math.round(g * 0.38)})`); }
  }
}, 5);

/** The far tree line and roofs, a soft band that hides where the ground stops. */
export const treelineTexture = () => {
  const t = make('treeline', 2048, 128, (c, r) => {
    for (const [layer, alpha] of [[0, 1], [1, 1]] as const) {
      const shade = layer ? 92 : 122;
      for (let i = 0; i < 260; i++) {
        const x = (i / 260) * 2048 + (r() - 0.5) * 14; const h = (layer ? 26 : 44) + r() * (layer ? 24 : 38); const w = 18 + r() * 26;
        c.fillStyle = `rgba(${Math.round(shade * 0.86 + r() * 10)},${Math.round(shade + r() * 14)},${Math.round(shade * 0.72 + r() * 8)},${alpha})`;
        for (const dx of [-2048, 0, 2048]) { c.beginPath(); c.ellipse(x + dx, 128, w, h, 0, 0, 7); c.fill(); }
      }
    }
    // A few palms stand above it.
    for (let i = 0; i < 16; i++) {
      const x = r() * 2048; const top = 22 + r() * 26; c.strokeStyle = 'rgb(84,98,70)'; c.fillStyle = 'rgb(84,104,70)'; c.lineWidth = 2.2;
      c.beginPath(); c.moveTo(x, 128); c.lineTo(x + 2, top); c.stroke();
      for (let k = 0; k < 9; k++) leaf(c, x + 2, top, 15, 2.4, (k / 9) * 6.283, 'rgb(84,104,70)');
    }
  }, 31);
  t.wrapS = THREE.RepeatWrapping;
  return t;
};

/** Grass seen from above: blades in every direction. Tiles. */
export const grassTexture = () => {
  const t = make('grass', 512, 512, (c, r) => {
    c.fillStyle = 'rgb(176,178,170)'; c.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 9000; i++) {
      const x = r() * 512, y = r() * 512, k = 120 + r() * 125, a = r() * 6.283, l = 5 + r() * 9;
      c.strokeStyle = `rgba(${Math.round(k)},${Math.round(k * 1.02)},${Math.round(k * 0.92)},.65)`; c.lineWidth = 1 + r();
      for (const dx of [0, -512, 512]) for (const dy of [0, -512, 512]) {
        if (x + dx < -16 || x + dx > 528 || y + dy < -16 || y + dy > 528) continue;
        c.beginPath(); c.moveTo(x + dx, y + dy); c.lineTo(x + dx + Math.cos(a) * l, y + dy + Math.sin(a) * l); c.stroke();
      }
    }
  }, 11);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
};
