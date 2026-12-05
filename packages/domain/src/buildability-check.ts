/**
 * The buildability checker (brief 5.6): what a Nigerian builder would ask of a concept before agreeing it can be built
 * with a reinforced-concrete frame, sandcrete blocks and a standard roof. It runs inside `checkDesign` beside the house
 * rules, with every number from `config/buildability.json` (all still unverified, see buildability.ts):
 *
 *  - build-span     no room wider in its short direction than a beam spans (rooms wider than a slab spans get a beam)
 *  - build-support  every upper-floor room stands on the floor below, or overhangs it no further than a cantilever
 *  - build-roof     pitched roofs span no wider than timber trusses do
 *  - build-stack    upstairs toilets sit over wet rooms or the kitchen below where they can (short pipe runs): a warning
 *  - build-bedroom  no bedroom is reached only through a kitchen
 *
 * Rooms in buildings other than houses (halls, warehouses, worship) span further on purpose; for them a wide span is a
 * note for the engineer, not a failure.
 */
import { bval } from './buildability';
import type { Design, DesignCheck, Room } from './design';
import { isHouse } from './building';
import { doorBetween } from './links';
import { risingStairs, stairOpenings, stairRun } from './stairs';

const WET = new Set(['bathroom', 'ensuite', 'wc', 'laundry']);
const BEDS = new Set(['bedroom', 'master']);

/** Area of `r` not covered by any of `under` (0.25 m raster, plan metres). */
function uncovered(r: { x: number; y: number; w: number; d: number }, under: { x: number; y: number; w: number; d: number }[]): { area: number; reach: number } {
  const c = 0.25; const nx = Math.max(1, Math.round(r.w / c)), ny = Math.max(1, Math.round(r.d / c));
  let n = 0; let reach = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = r.x + (i + 0.5) * c, y = r.y + (j + 0.5) * c;
    if (under.some((u) => x > u.x - 1e-6 && x < u.x + u.w + 1e-6 && y > u.y - 1e-6 && y < u.y + u.d + 1e-6)) continue;
    n++;
    // How far this cell is from the nearest supported edge: the cantilever it needs.
    const dist = Math.min(...under.map((u) => Math.hypot(Math.max(u.x - x, 0, x - (u.x + u.w)), Math.max(u.y - y, 0, y - (u.y + u.d)))));
    reach = Math.max(reach, dist);
  }
  return { area: n * c * c, reach };
}

export function buildabilityChecks(d: Design): DesignCheck[] {
  const out: DesignCheck[] = [];
  const push = (code: string, label: string, status: DesignCheck['status'], detail: string) => out.push({ code, label, status, detail });
  const house = isHouse(d.brief.type);
  const rooms = d.rooms.filter((r) => r.kind !== 'stair' && r.kind !== 'lift');

  // Spans.
  const slab = bval('structure', 'maxSlabSpanM'), beam = bval('structure', 'maxBeamSpanM');
  const span = (r: Room) => Math.min(r.w, r.d);
  const tooWide = rooms.filter((r) => span(r) > beam + 0.05);
  const beamed = rooms.filter((r) => span(r) > slab + 0.05 && span(r) <= beam + 0.05);
  if (tooWide.length && house) push('build-span', 'Spans', 'fail', `${tooWide.map((r) => r.name).join(', ')} span${tooWide.length === 1 ? 's' : ''} more than ${beam} m across: needs a column or a deep beam.`);
  else push('build-span', 'Spans', 'pass', `Every room spans ${beam} m or less${beamed.length ? `; ${beamed.length} room${beamed.length === 1 ? '' : 's'} wider than ${slab} m get${beamed.length === 1 ? 's' : ''} a beam across` : ''}${tooWide.length ? `; ${tooWide.length} wide hall${tooWide.length === 1 ? '' : 's'} need a long-span roof or frame (engineer to design)` : ''}.`);

  // Upper floors stand on the floor below.
  const cant = bval('structure', 'maxCantileverM'), step = bval('structure', 'maxUnsupportedUpperOverhangM');
  let worst = 0; const floating: string[] = []; const cantilevered: string[] = [];
  for (const r of d.rooms.filter((x) => x.storey > 0)) {
    const below = d.rooms.filter((x) => x.storey === r.storey - 1).map((x) => ({ x: x.x, y: x.y, w: x.w, d: x.d }));
    // A block's own outline below counts as support (its walls and columns run down).
    const blocksBelow = d.blocks.filter((b) => b.storeys >= r.storey).map((b) => ({ x: b.x, y: b.y, w: b.w, d: b.d }));
    const u = uncovered(r, [...below, ...blocksBelow]);
    if (u.area < 0.3 || u.reach <= step + 1e-6) continue;
    worst = Math.max(worst, u.reach);
    (u.reach > cant + 1e-6 ? floating : cantilevered).push(r.name);
  }
  if (floating.length) push('build-support', 'Upper floors supported', 'fail', `${floating.join(', ')} stand${floating.length === 1 ? 's' : ''} out ${worst.toFixed(1)} m past the floor below (most a cantilever should reach is ${cant} m).`);
  else push('build-support', 'Upper floors supported', cantilevered.length ? 'warn' : 'pass', cantilevered.length ? `${cantilevered.join(', ')} cantilever${cantilevered.length === 1 ? 's' : ''} up to ${worst.toFixed(1)} m: an engineer designs it.` : 'Every upper room stands over the floor below.');

  // Roof spans for pitched roofs.
  const truss = bval('roof', 'maxTrussSpanM');
  // Round and triangular houses have roofs of their own shape (`shape.ts`), checked by the engineer, not by truss span.
  const pitched = !['flat', 'hidden'].includes(d.roof.kind) && d.shape?.kind !== 'round' && d.shape?.kind !== 'triangle';
  const wide = pitched ? d.blocks.filter((b) => b.kind === 'house' && Math.min(b.w, b.d) > truss + 0.05) : [];
  if (wide.length && house) push('build-roof', 'Roof spans', 'fail', `${wide.map((b) => b.name).join(', ')} ${wide.length === 1 ? 'is' : 'are'} more than ${truss} m across under a pitched roof: timber trusses do not span it.`);
  else push('build-roof', 'Roof spans', 'pass', pitched ? `Every block is ${truss} m or less across, within timber-truss spans.` : 'A flat or hidden roof: slab spans as for the floors.');

  // Wet rooms stacked.
  if (d.storeys > 1) {
    const lowerWet = d.rooms.filter((r) => (WET.has(r.kind) || r.kind === 'kitchen') && r.storey === 0);
    const upWet = d.rooms.filter((r) => WET.has(r.kind) && r.storey > 0);
    const over = upWet.filter((r) => d.rooms.some((x) => x.storey === r.storey - 1 && (WET.has(x.kind) || x.kind === 'kitchen') && Math.min(x.x + x.w, r.x + r.w) - Math.max(x.x, r.x) > 0.3 && Math.min(x.y + x.d, r.y + r.d) - Math.max(x.y, r.y) > 0.3));
    const share = upWet.length ? over.length / upWet.length : 1;
    push('build-stack', 'Wet rooms stacked', share >= 0.5 || !lowerWet.length ? 'pass' : 'warn', upWet.length ? `${over.length} of ${upWet.length} upstairs toilets and bathrooms stand over a wet room or the kitchen below${share < 0.5 ? ': the others need longer pipe runs' : ''}.` : 'No wet rooms upstairs.');
  }

  // A stair entered from its side needs a clear landing at its foot to step onto and turn (no doorway onto the steps).
  const minLanding = 0.8;
  // The ground-floor stair, where people come in from the hall (proved by the walking test in physics.test.ts).
  const cramped = risingStairs(d.rooms).filter((st) => st.storey === 0).filter((st) => {
    const run = stairRun(d.rooms, st, d.storeyHeightM); if (run.kind !== 'straight' || !run.steps.length) return false;
    const first = run.steps[0]!; const along = run.axis === 'y' ? 'y' : 'x';
    const landing = run.low ? (along === 'y' ? first.y - st.y : first.x - st.x) : (along === 'y' ? st.y + st.d - (first.y + first.d) : st.x + st.w - (first.x + first.w));
    const side = stairOpenings(d.rooms, st, d.storeyHeightM).filter((o) => o.storey === st.storey && o.dir === (along === 'y' ? 'v' : 'h'));
    return side.length > 0 && landing < minLanding - 1e-6;
  });
  push('build-stair-entry', 'Stairs entered from a landing', cramped.length ? 'fail' : 'pass', cramped.length ? `The stair is entered from its side straight onto its first steps: it needs a landing of at least ${minLanding} m at its foot.` : 'Every stair is entered from its end or from a landing at its foot.');

  // No bedroom reached only through a kitchen.
  const kitchens = d.rooms.filter((r) => r.kind === 'kitchen');
  const trapped = d.rooms.filter((r) => BEDS.has(r.kind)).filter((b) => {
    const doors = d.openings.filter((o) => o.kind === 'door' && !o.external && o.storey === b.storey && d.rooms.some((x) => x.id !== b.id && doorBetween([o], b, x)));
    const via = d.rooms.filter((x) => x.id !== b.id && doors.some((o) => doorBetween([o], b, x)) && !WET.has(x.kind) && x.kind !== 'store');
    return via.length > 0 && via.every((x) => kitchens.includes(x));
  });
  push('build-bedroom', 'Bedrooms not through the kitchen', trapped.length ? 'fail' : 'pass', trapped.length ? `${trapped.map((r) => r.name).join(', ')} can only be reached through the kitchen.` : 'Every bedroom opens off a hall, landing or living space, not the kitchen.');
  return out;
}
