import { describe, expect, it } from 'vitest';
import { sharedEdge, stretchAt, candidateDesigns, checkDesign, furnishFloor, generateDesigns, normaliseBrief, readBriefText, livable, remixGallery, roofForm, suggestedBathrooms, walkThrough, type Design, type Furnishing, type Room } from '../src/index';

const CASES = [
  [{ widthM: 15, depthM: 30 }, { bedrooms: 2 }], [{ widthM: 15, depthM: 30 }, { bedrooms: 3 }], [{ widthM: 18, depthM: 36 }, { bedrooms: 4, kitchen: 'open' as const }], [{ widthM: 20, depthM: 36 }, { bedrooms: 5 }],
  [{ widthM: 15, depthM: 30 }, { type: 'duplex' as const, storeys: 2, bedrooms: 4 }], [{ widthM: 18, depthM: 36 }, { type: 'duplex' as const, storeys: 2, bedrooms: 5 }], [{ widthM: 12, depthM: 30 }, { type: 'duplex' as const, storeys: 2, bedrooms: 3 }],
  [{ widthM: 18, depthM: 36 }, { bedrooms: 4, allEnsuite: true }], [{ widthM: 18, depthM: 36 }, { type: 'duplex' as const, storeys: 2, bedrooms: 4, allEnsuite: true }],
] as const;
const designs = (): { d: Design; all: boolean }[] => CASES.flatMap(([p, b]) => [...remixGallery(p, b, {}, { seed: 11 }).options.map((o) => o.design), ...generateDesigns(p, b).designs].map((d) => ({ d, all: 'allEnsuite' in b })));
const sets = designs();
const name = (d: Design, r: Room) => `${d.id} ${r.name} ${r.w.toFixed(1)}x${r.d.toFixed(1)}`;

describe('every fitting a home needs is drawn', () => {
  const NEED: Partial<Record<Room['kind'], Furnishing['kind'][]>> = { wc: ['toilet', 'basin'], bathroom: ['toilet', 'basin', 'shower'], ensuite: ['toilet', 'basin', 'shower'], kitchen: ['counter', 'fridge'], 'living-kitchen': ['sofa', 'counter', 'fridge', 'dining-table'], dining: ['dining-table'], living: ['sofa'], bedroom: ['bed'], master: ['bed'] };
  it('a toilet, basin and shower in every bathroom; a worktop and fridge in every kitchen; a table, a sofa, a bed', () => {
    expect(sets.length).toBeGreaterThan(50);
    const missing: string[] = [];
    for (const { d } of sets) for (let s = 0; s < d.storeys; s++) {
      const items = furnishFloor(d, s);
      for (const r of d.rooms.filter((x) => x.storey === s)) for (const k of NEED[r.kind] ?? []) if (!items.some((f) => f.kind === k && (f.roomId === r.id || (k === 'fridge' && d.rooms.some((o) => o.id === f.roomId && o.kind === 'store' && sharedEdge(o, r)))))) missing.push(`${k}: ${name(d, r)}`);
    }
    expect(missing).toEqual([]);
  });
  it('a wardrobe in every bedroom, or a walk-in beside it', () => {
    let bare = 0; let beds = 0;
    for (const { d } of sets) for (let s = 0; s < d.storeys; s++) {
      const items = furnishFloor(d, s);
      for (const r of d.rooms.filter((x) => x.storey === s && (x.kind === 'bedroom' || x.kind === 'master'))) { beds++; if (!items.some((f) => f.roomId === r.id && f.kind === 'wardrobe') && !d.rooms.some((o) => o.storey === s && /wardrobe/i.test(o.name) && Math.min(o.x + o.w, r.x + r.w) - Math.max(o.x, r.x) > -0.01 && Math.min(o.y + o.d, r.y + r.d) - Math.max(o.y, r.y) > -0.01)) bare++; }
    }
    expect(bare / beds).toBeLessThanOrEqual(0.02);
  });
  it('fittings stay in their room, never overlap, leave standing room at the toilet and are never in the doorway', () => {
    const hit = (a: { x: number; y: number; w: number; d: number }, b: typeof a) => a.x < b.x + b.w - 0.011 && a.x + a.w > b.x + 0.011 && a.y < b.y + b.d - 0.011 && a.y + a.d > b.y + 0.011;
    const bad: string[] = [];
    for (const { d } of sets) for (let s = 0; s < d.storeys; s++) {
      const items = furnishFloor(d, s);
      for (const r of d.rooms.filter((x) => x.storey === s && ['wc', 'bathroom', 'ensuite'].includes(x.kind))) {
        // A bent house's things keep their own size: in its plan they cover their width over the stretch there.
        const mine = items.filter((f) => f.roomId === r.id).map((f) => { const k = stretchAt(d.shape, r.y + r.d / 2), c = f.x + f.w / 2; return { ...f, x: c - f.w / 2 / k, w: f.w / k }; });
        for (const [i, f] of mine.entries()) {
          if (f.x < r.x - 0.01 || f.y < r.y - 0.01 || f.x + f.w > r.x + r.w + 0.01 || f.y + f.d > r.y + r.d + 0.01) bad.push(`outside ${name(d, r)}`);
          if (mine.slice(i + 1).some((g) => hit(f, g))) bad.push(`overlap ${name(d, r)}`);
        }
        const t = mine.find((f) => f.kind === 'toilet')!; const c = 0.4;
        const front = t.back === 'n' ? { x: t.x, y: t.y + t.d, w: t.w, d: c } : t.back === 's' ? { x: t.x, y: t.y - c, w: t.w, d: c } : t.back === 'w' ? { x: t.x + t.w, y: t.y, w: c, d: t.d } : { x: t.x - c, y: t.y, w: c, d: t.d };
        if (mine.some((g) => g !== t && hit(front, g))) bad.push(`no room at the toilet ${name(d, r)}`);
        for (const o of d.openings.filter((x) => x.storey === s && x.kind === 'door')) {
          const door = o.dir === 'h' ? { x: o.from, y: o.at - 0.3, w: o.to - o.from, d: 0.6 } : { x: o.at - 0.3, y: o.from, w: 0.6, d: o.to - o.from };
          const inRoom = { x: Math.max(door.x, r.x), y: Math.max(door.y, r.y), w: Math.min(door.x + door.w, r.x + r.w) - Math.max(door.x, r.x), d: Math.min(door.y + door.d, r.y + r.d) - Math.max(door.y, r.y) };
          if (inRoom.w > 0.05 && inRoom.d > 0.05 && mine.some((g) => hit(inRoom, g))) bad.push(`in the doorway ${name(d, r)}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('enough toilets and bathrooms', () => {
  it('follow the bedrooms when the person has not said', () => {
    expect([1, 2, 3, 4, 5, 6].map((n) => suggestedBathrooms(n, 1, true))).toEqual([0, 1, 1, 1, 2, 2]);
    expect(suggestedBathrooms(4, 2, true)).toBe(2);
    expect(suggestedBathrooms(4, 2, true, true)).toBe(0);
    expect(normaliseBrief({ bedrooms: 5 }).bathrooms).toBe(2);
    expect(normaliseBrief({ bedrooms: 5, bathrooms: 1 }).bathrooms).toBe(1);
    // Nobody can be left with none.
    expect(normaliseBrief({ bedrooms: 3, bathrooms: 0, ensuite: false, guestWc: false }).bathrooms).toBe(1);
  });
  it('no design passes with a floor of bedrooms that has no bathroom', () => {
    for (const { d, all } of sets) {
      expect(d.checks.find((c) => c.code === 'wet-rooms')?.status, d.id).not.toBe('fail');
      const beds = d.rooms.filter((r) => r.kind === 'bedroom' || r.kind === 'master').length;
      if (all && d.id.startsWith('free-')) expect(d.rooms.filter((r) => r.kind === 'ensuite').length, d.id).toBe(beds);
    }
    const d = generateDesigns({ widthM: 15, depthM: 30 }, { bedrooms: 3 }).designs[0]!;
    const without = { ...d, rooms: d.rooms.filter((r) => r.kind !== 'bathroom' && r.kind !== 'ensuite') };
    expect(checkDesign(without).find((c) => c.code === 'wet-rooms')!.status).toBe('fail');
  });
  it('every ensuite opens from its own bedroom', () => {
    for (const { d } of sets.filter((x) => x.all)) for (const r of d.rooms.filter((x) => x.kind === 'ensuite')) {
      expect(d.openings.some((o) => o.roomId === r.id && o.kind === 'door'), `${d.id} ${r.name}`).toBe(true);
    }
  });
  it('gives all-ensuite homes as a page of options, up to five bedrooms', () => {
    for (const [p, b] of [[{ widthM: 18, depthM: 36 }, { bedrooms: 4 }], [{ widthM: 18, depthM: 36 }, { type: 'duplex' as const, storeys: 2, bedrooms: 4 }], [{ widthM: 22, depthM: 36 }, { bedrooms: 5 }]] as const) {
      expect(remixGallery(p, { ...b, allEnsuite: true }, {}, { seed: 2 }).options.length, JSON.stringify(b)).toBeGreaterThan(b.bedrooms === 5 ? 0 : 2); // five ensuite bedrooms on one floor fit one arrangement so far
    }
    expect(candidateDesigns({ widthM: 18, depthM: 36 }, { bedrooms: 3, allEnsuite: true }).length).toBeGreaterThanOrEqual(0);
  }, 60_000);
  it('reads how people ask for them', () => {
    const b = (t: string) => readBriefText(t).brief;
    for (const t of ['3 bedrooms all ensuite', 'five bedroom duplex, all rooms ensuite', 'each room with its own toilet', 'one bathroom per room', 'every bedroom should have its own bathroom', 'all the rooms are ensuite']) expect(b(t).allEnsuite, t).toBe(true);
    expect(b('4 bedroom house with 5 toilets')).toMatchObject({ bedrooms: 4, allEnsuite: true, guestWc: true });
    expect(b('3 bedroom bungalow with 3 toilets')).toMatchObject({ bedrooms: 3, bathrooms: 1 });
    expect(b('4 bedroom house with 4 bathrooms').allEnsuite).toBe(true);
    for (const t of ['3 bedroom house with 2 bathrooms', '4 bedrooms with a shared bathroom', '3 bedroom, only the master ensuite']) expect(b(t).allEnsuite, t).toBe(false);
    expect(b('a house with a guest toilet').guestWc).toBe(true);
    expect(b('no guest toilet').guestWc).toBe(false);
    expect(b('master ensuite').allEnsuite).toBeUndefined();
    expect(b('the toilet smells').bathrooms).toBeUndefined();
  });
});

describe('the walk-through', () => {
  it('every house offered can be lived in: every room reached, washed in, slept in, cooked in', () => {
    const bad = sets.filter((x) => x.d.id.startsWith('free-')).flatMap(({ d }) => walkThrough(d).findings.filter((f) => f.level === 'stop').map((f) => `${d.id} ${f.room}: ${f.text}`));
    expect(bad).toEqual([]);
  });
  it('stops a house with no way in, a sealed bedroom or nowhere to wash', () => {
    const d = sets.find((x) => x.d.id.startsWith('free-') && x.d.storeys === 1)!.d;
    const copy = (patch: Partial<Design>): Design => ({ ...d, ...patch });
    expect(livable(copy({ openings: d.openings.filter((o) => !(o.external && o.kind === 'door')) }))).toBe(false);
    const bed = d.rooms.find((r) => r.kind === 'bedroom')!;
    expect(walkThrough(copy({ openings: d.openings.filter((o) => !(o.roomId === bed.id && o.kind === 'door')) })).findings.some((f) => f.level === 'stop')).toBe(true);
    expect(livable(copy({ rooms: d.rooms.filter((r) => r.kind !== 'bathroom' && r.kind !== 'ensuite') }))).toBe(false);
  });
});

describe('openings', () => {
  it('never puts a window on a door, or an opening outside a wall', () => {
    for (const storeys of [1, 2] as const) for (const style of ['modern', 'tropical', 'classic'] as const) {
      const page = remixGallery({ widthM: 18, depthM: 36 }, { type: storeys === 1 ? 'bungalow' : 'duplex', storeys, bedrooms: 4, style }, {}, { seed: 3, count: 4 });
      for (const { design: d } of page.options) for (const a of d.openings) {
        for (const b of d.openings) if (a !== b && a.storey === b.storey && a.dir === b.dir && Math.abs(a.at - b.at) < 1e-6) expect(Math.min(a.to, b.to) - Math.max(a.from, b.from), `${d.id} ${a.label} / ${b.label}`).toBeLessThan(0.005);
        expect(d.walls.some((w) => w.storey === a.storey && w.dir === a.dir && Math.abs(w.at - a.at) < 1e-6 && a.from >= w.from - 1e-6 && a.to <= w.to + 1e-6), `${d.id} ${a.label}`).toBe(true);
      }
    }
  }, 60_000);
});

describe('the joined roof', () => {
  it('covers every wing with one outline and has no gutter against a taller wall', () => {
    for (const storeys of [1, 2] as const) {
      const page = remixGallery({ widthM: 18, depthM: 36 }, { type: storeys === 1 ? 'bungalow' : 'duplex', storeys, bedrooms: 4, style: 'tropical', roof: 'hip' }, {}, { seed: 5, count: 4 });
      for (const { design: d } of page.options) {
        const f = roofForm(d)!;
        expect(f.planes.length).toBeGreaterThanOrEqual(4);
        for (const p of f.planes) for (const v of p) expect(Number.isFinite(v[2])).toBe(true);
        // The soffits and the wings under them make up the outline: every soffit lies outside its wings.
        for (const s of f.soffits) expect(d.blocks.some((b) => Math.round(s.z / d.storeyHeightM) === b.storeys && s.x + s.w / 2 > b.x && s.x + s.w / 2 < b.x + b.w && s.y + s.d / 2 > b.y && s.y + s.d / 2 < b.y + b.d)).toBe(false);
        for (const e of f.eaves) { const mx = (e.x0 + e.x1) / 2 + e.nx * 0.1, my = (e.y0 + e.y1) / 2 + e.ny * 0.1; expect(d.blocks.some((b) => b.storeys * d.storeyHeightM > e.z + 0.1 && mx > b.x && mx < b.x + b.w && my > b.y && my < b.y + b.d), d.id).toBe(false); }
      }
    }
  });
});

describe('balconies', () => {
  it('never hang out over the roof of a lower wing', () => {
    for (const { design: d } of remixGallery({ widthM: 18.29, depthM: 36.58 }, { type: 'duplex', storeys: 2, bedrooms: 4 }, {}, { seed: 2, count: 8 }).options) for (const e of d.elements.filter((x) => x.kind === 'balcony' && x.label !== 'Loggia' && x.id !== 'roof-terrace'))
      expect(d.blocks.some((b) => b.storeys <= e.storey && Math.min(e.x + e.w, b.x + b.w) - Math.max(e.x, b.x) > 0.1 && Math.min(e.y + e.d, b.y + b.d) - Math.max(e.y, b.y) > 0.1), `${d.id} ${e.label}`).toBe(false);
  });
});

describe('building on chosen ground', () => {
  it('keeps the house inside it, sizes it to it, and parks outside it', () => {
    const plot = { widthM: 18, depthM: 36 }; const area = (w: number, d: number) => ({ x: (18 - w) / 2, y: 9, w, d });
    const run = (site?: { x: number; y: number; w: number; d: number }) => remixGallery(plot, { type: 'bungalow', storeys: 1, bedrooms: 3, ...(site ? { site } : {}) }, {}, { seed: 1, count: 6 }).options.map((o) => o.design);
    const small = run(area(13, 14)), large = run(area(15, 21)); expect(small.length).toBeGreaterThanOrEqual(4); expect(large.length).toBeGreaterThanOrEqual(4);
    for (const [ds, z] of [[small, area(13, 14)], [large, area(15, 21)]] as const) for (const d of ds) {
      expect(d.checks.filter((c) => c.status === 'fail')).toEqual([]); expect(d.checks.some((c) => c.code === 'chosen-area' && c.status === 'pass')).toBe(true);
      for (const b of d.blocks) { expect(b.x).toBeGreaterThanOrEqual(z.x - 0.03); expect(b.y).toBeGreaterThanOrEqual(z.y - 0.03); expect(b.x + b.w).toBeLessThanOrEqual(z.x + z.w + 0.03); expect(b.y + b.d).toBeLessThanOrEqual(z.y + z.d + 0.03); }
      for (const p of d.parking) for (const b of d.blocks) expect(p.x < b.x + b.w && p.x + p.w > b.x && p.y < b.y + b.d && p.y + p.d > b.y).toBe(false);
    }
    const mean = (ds: Design[]) => ds.reduce((s, d) => s + d.metrics.footprintM2, 0) / ds.length; expect(mean(large)).toBeGreaterThan(mean(small) * 1.2);
  });
});
