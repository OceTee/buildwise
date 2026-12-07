/**
 * The buildability checker (brief 5.6), run inside `checkDesign`: what a Nigerian builder asks of a concrete-frame,
 * sandcrete-block concept, every number from `config/buildability.json` (unverified, see buildability.ts). Spans
 * (`build-span`), upper floors over the floor below or a cantilever (`build-support`), truss spans (`build-roof`),
 * wet rooms stacked (`build-stack`, a warning), stairs entered from a landing, no bedroom only through a kitchen.
 * Non-house buildings span further on purpose: for them a wide span is a note for the engineer, not a failure.
 */
import { bval } from './buildability';
import type { Design, DesignCheck, Room } from './design';
import { isHouse } from './building';
import { doorBetween } from './links';
import { risingStairs, stairOpenings, stairRun } from './stairs';
import { plural } from './num';

const WET = new Set(['bathroom', 'ensuite', 'wc', 'laundry']);
const BEDS = new Set(['bedroom', 'master']);
const verbS = (xs: unknown[]) => (xs.length === 1 ? 's' : '');

/** Area of `r` not covered by any of `under` (0.25 m raster, plan metres). */
function uncovered(r: { x: number; y: number; w: number; d: number }, under: { x: number; y: number; w: number; d: number }[]): { area: number; reach: number } {
  const c = 0.25; const nx = Math.max(1, Math.round(r.w / c)), ny = Math.max(1, Math.round(r.d / c));
  let n = 0; let reach = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = r.x + (i + 0.5) * c, y = r.y + (j + 0.5) * c;
    if (under.some((u) => x > u.x - 1e-6 && x < u.x + u.w + 1e-6 && y > u.y - 1e-6 && y < u.y + u.d + 1e-6)) continue;
    n++;
    // The cantilever it needs: how far this cell is from the nearest supported edge.
    reach = Math.max(reach, Math.min(...under.map((u) => Math.hypot(Math.max(u.x - x, 0, x - (u.x + u.w)), Math.max(u.y - y, 0, y - (u.y + u.d))))));
  }
  return { area: n * c * c, reach };
}

export function buildabilityChecks(d: Design): DesignCheck[] {
  const out: DesignCheck[] = [];
  const push = (code: string, label: string, status: DesignCheck['status'], detail: string) => out.push({ code, label, status, detail });
  const house = isHouse(d.brief.type);
  const rooms = d.rooms.filter((r) => r.kind !== 'stair' && r.kind !== 'lift');

  const slab = bval('structure', 'maxSlabSpanM'), beam = bval('structure', 'maxBeamSpanM');
  const span = (r: Room) => Math.min(r.w, r.d);
  const tooWide = rooms.filter((r) => span(r) > beam + 0.05);
  const beamed = rooms.filter((r) => span(r) > slab + 0.05 && span(r) <= beam + 0.05);
  if (tooWide.length && house) push('build-span', 'Spans', 'fail', `${tooWide.map((r) => r.name).join(', ')} span${verbS(tooWide)} more than ${beam} m across: needs a column or a deep beam.`);
  else push('build-span', 'Spans', 'pass', `Every room spans ${beam} m or less${beamed.length ? `; ${plural(beamed.length, 'room')} wider than ${slab} m get${verbS(beamed)} a beam across` : ''}${tooWide.length ? `; ${plural(tooWide.length, 'wide hall')} need a long-span roof or frame (engineer to design)` : ''}.`);

  const cant = bval('structure', 'maxCantileverM'), step = bval('structure', 'maxUnsupportedUpperOverhangM');
  let worst = 0; const floating: string[] = []; const cantilevered: string[] = [];
  for (const r of d.rooms.filter((x) => x.storey > 0)) {
    // The rooms below, and a block's own outline (its walls and columns run down).
    const u = uncovered(r, [...d.rooms.filter((x) => x.storey === r.storey - 1), ...d.blocks.filter((b) => b.storeys >= r.storey)]);
    if (u.area < 0.3 || u.reach <= step + 1e-6) continue;
    worst = Math.max(worst, u.reach);
    (u.reach > cant + 1e-6 ? floating : cantilevered).push(r.name);
  }
  if (floating.length) push('build-support', 'Upper floors supported', 'fail', `${floating.join(', ')} stand${verbS(floating)} out ${worst.toFixed(1)} m past the floor below (most a cantilever should reach is ${cant} m).`);
  else push('build-support', 'Upper floors supported', cantilevered.length ? 'warn' : 'pass', cantilevered.length ? `${cantilevered.join(', ')} cantilever${verbS(cantilevered)} up to ${worst.toFixed(1)} m: an engineer designs it.` : 'Every upper room stands over the floor below.');

  const truss = bval('roof', 'maxTrussSpanM');
  // Round and triangular houses have roofs of their own shape, checked by the engineer, not by truss span.
  const pitched = !['flat', 'hidden'].includes(d.roof.kind) && d.shape?.kind !== 'round' && d.shape?.kind !== 'triangle';
  const wide = pitched ? d.blocks.filter((b) => b.kind === 'house' && Math.min(b.w, b.d) > truss + 0.05) : [];
  if (wide.length && house) push('build-roof', 'Roof spans', 'fail', `${wide.map((b) => b.name).join(', ')} ${wide.length === 1 ? 'is' : 'are'} more than ${truss} m across under a pitched roof: timber trusses do not span it.`);
  else push('build-roof', 'Roof spans', 'pass', pitched ? `Every block is ${truss} m or less across, within timber-truss spans.` : 'A flat or hidden roof: slab spans as for the floors.');

  if (d.storeys > 1) {
    const plumbed = (r: Room) => WET.has(r.kind) || r.kind === 'kitchen';
    const upWet = d.rooms.filter((r) => WET.has(r.kind) && r.storey > 0);
    const over = upWet.filter((r) => d.rooms.some((x) => x.storey === r.storey - 1 && plumbed(x) && Math.min(x.x + x.w, r.x + r.w) - Math.max(x.x, r.x) > 0.3 && Math.min(x.y + x.d, r.y + r.d) - Math.max(x.y, r.y) > 0.3));
    const share = upWet.length ? over.length / upWet.length : 1;
    push('build-stack', 'Wet rooms stacked', share >= 0.5 || !d.rooms.some((r) => plumbed(r) && r.storey === 0) ? 'pass' : 'warn', upWet.length ? `${over.length} of ${upWet.length} upstairs toilets and bathrooms stand over a wet room or the kitchen below${share < 0.5 ? ': the others need longer pipe runs' : ''}.` : 'No wet rooms upstairs.');
  }

  // A ground-floor stair entered from its side needs a clear landing at its foot to step onto and turn (proved by the
  // walking test in physics.test.ts).
  const minLanding = 0.8;
  const cramped = risingStairs(d.rooms).filter((st) => st.storey === 0).filter((st) => {
    const run = stairRun(d.rooms, st, d.storeyHeightM); if (run.kind !== 'straight' || !run.steps.length) return false;
    const first = run.steps[0]!; const y = run.axis === 'y';
    const landing = run.low ? (y ? first.y - st.y : first.x - st.x) : (y ? st.y + st.d - (first.y + first.d) : st.x + st.w - (first.x + first.w));
    return stairOpenings(d.rooms, st, d.storeyHeightM).some((o) => o.storey === st.storey && o.dir === (y ? 'v' : 'h')) && landing < minLanding - 1e-6;
  });
  push('build-stair-entry', 'Stairs entered from a landing', cramped.length ? 'fail' : 'pass', cramped.length ? `The stair is entered from its side straight onto its first steps: it needs a landing of at least ${minLanding} m at its foot.` : 'Every stair is entered from its end or from a landing at its foot.');

  const trapped = d.rooms.filter((r) => BEDS.has(r.kind)).filter((b) => {
    const doors = d.openings.filter((o) => o.kind === 'door' && !o.external && o.storey === b.storey);
    const via = d.rooms.filter((x) => x.id !== b.id && doors.some((o) => doorBetween([o], b, x)) && !WET.has(x.kind) && x.kind !== 'store');
    return via.length > 0 && via.every((x) => x.kind === 'kitchen');
  });
  push('build-bedroom', 'Bedrooms not through the kitchen', trapped.length ? 'fail' : 'pass', trapped.length ? `${trapped.map((r) => r.name).join(', ')} can only be reached through the kitchen.` : 'Every bedroom opens off a hall, landing or living space, not the kitchen.');
  return out;
}
