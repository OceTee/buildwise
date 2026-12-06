/**
 * The engine's own architect's review: what works, what to watch, and a score that ranks the options. An AI architect,
 * when connected, can replace the notes and the order, but never the geometry or the checks.
 */

import { planningAnalysis } from '../adjacency';
import { isHouse } from '../building';
import { courtsOfDesign } from '../courts';
import { round } from '../num';
import { touches, windowWalls } from './geometry';
import { DEFAULT_DESIGN_CONFIG, HABITABLE, WET, type ArchitectReview, type Design, type DesignConfig, type Room, type RoomKind } from './types';

/**
 * How an architect would read the design: zoning, air and light, circulation, cost of the outline, open ground.
 * These are the engine's own notes (no AI needed); the score ranks the options. An AI architect, when connected,
 * can replace the notes and the order, but never the geometry or the checks.
 */
export function reviewDesign(d: Design, cfg: DesignConfig = DEFAULT_DESIGN_CONFIG): ArchitectReview {
  if (!isHouse(d.brief.type)) return reviewBuilding(d, cfg);
  const hi: string[] = []; const co: string[] = [];
  let score = 70;
  const warns = d.checks.filter((c) => c.status === 'warn');
  score -= warns.length * 8;
  for (const c of courtsOfDesign(d).filter((x) => x.enclosed).slice(0, 1)) {
    hi.push(`A ${round(c.w, 1)} × ${round(c.d, 1)} m courtyard in the middle brings light and a breeze to rooms on every side of it.`);
    co.push('The courtyard needs its own drain and gutters round it: roofs on every side shed rain into it.');
  }
  if (d.shape) {
    co.push({
      round: 'Curved walls, windows and roof edges cost more and need skilled setting out; the estimate does not add for that yet.',
      triangle: 'Slanting walls waste some block and tile, and the tip needs furniture made to fit; the estimate does not add for that yet.',
      split: `The raised wing stands on a ${round(d.shape.kind === 'split' ? d.shape.lift : 0, 2)} m base with steps inside and out; `
        + 'the estimate does not add for that yet.',
    }[d.shape.kind]);
  }
  co.push(...warns.map((c) => c.detail));
  const houseIds = new Set(d.blocks.filter((b) => b.kind === 'house').map((b) => b.id));
  const house = d.rooms.filter((r) => houseIds.has(r.block));

  // Zoning: public rooms to the street, private rooms away from it.
  const living = house.find((r) => r.storey === 0 && (r.kind === 'living' || r.kind === 'living-kitchen'));
  const master = house.find((r) => r.kind === 'master');
  planningNotes(d, hi, co, (n) => { score += n; });
  if (d.typology === 'l-plan') {
    hi.push('Bedrooms sit in their own wing off the living room, so sleeping rooms stay quiet and away from visitors.'); score += 6;
  } else if (d.typology === 'hub') {
    hi.push(d.storeys > 1
      ? 'No corridors: you arrive in an entrance hall that opens to the living and dining rooms, and upstairs the bedrooms gather '
        + 'round the family lounge and a short lobby.'
      : 'No corridors: every room opens off the entrance hall, the living spaces or a short bedroom lobby, so nothing is spent on '
        + 'passages and visitors never pass the bedrooms.');
    score += 6;
  } else if (d.storeys > 1 && master && master.storey > 0) {
    hi.push('Living spaces are downstairs and the master suite upstairs, keeping visitors and family rooms apart.'); score += 4;
  } else if (living && master && master.y > living.y + 0.5) {
    hi.push('Living rooms face the street and the bedrooms the quieter back of the plot.'); score += 3;
  }

  // Air movement: windows on two walls let breezes through (the single most useful thing in a hot climate).
  const hab = house.filter((r) => HABITABLE.has(r.kind));
  const cross = hab.filter((r) => windowWalls(d.openings, r.id) >= 2).length;
  const share = hab.length ? cross / hab.length : 0;
  score += round(share * 12, 1);
  if (share >= 0.5) hi.push(`${cross} of ${hab.length} living rooms and bedrooms have windows on two walls, so air can flow straight through.`);
  else co.push(`Only ${cross} of ${hab.length} living rooms and bedrooms have windows on two walls; ceiling fans or high louvres will help air move.`);

  // Circulation: hallways are floor you pay for but cannot use.
  const gross = house.reduce((s, r) => s + r.w * r.d, 0);
  const circ = house.filter((r) => r.kind === 'corridor').reduce((s, r) => s + r.w * r.d, 0);
  const circPct = gross ? round((circ / gross) * 100, 0) : 0;
  if (circPct <= 12) {
    hi.push(`Hallways take only ${circPct}% of the floor area, so nearly everything you build is usable room.`); score += 4;
  } else if (circPct > 18) {
    co.push(`Hallways take ${circPct}% of the floor area: easy to move around, but that floor costs as much as a room.`); score -= 4;
  }

  // Outline: the longer the outside walls for the area, the more foundations, walling and roof edge.
  const extLen = d.walls.filter((w) => w.storey === 0 && w.external && d.rooms.some((r) => houseIds.has(r.block) && r.storey === 0 && touches(r, w)))
    .reduce((s, w) => s + (w.to - w.from), 0);
  const ratio = d.metrics.footprintM2 ? extLen / (4 * Math.sqrt(d.metrics.footprintM2)) : 1;
  if (ratio <= 1.12) {
    hi.push('A compact outline keeps outside walls, foundations and roof edge short, which keeps the cost down.'); score += 4;
  } else if (ratio > 1.3) {
    co.push('The longer outline costs more in outside walls, foundations and roofing than a squarer plan; that buys light, air and privacy.'); score -= 3;
  }

  // Proportion: a bedroom much wider than it is deep reads as a strip and is hard to furnish (the bed blocks the way).
  const strips = house.filter((r) => (r.kind === 'bedroom' || r.kind === 'master') && Math.max(r.w, r.d) / Math.min(r.w, r.d) > 1.75);
  if (strips.length) {
    const sizes = strips.map((r) => `${round(Math.max(r.w, r.d), 1)} × ${round(Math.min(r.w, r.d), 1)} m`).join(', ');
    co.push(`${strips.map((r) => r.name).join(' and ')} ${strips.length > 1 ? 'are' : 'is'} long and shallow (${sizes}); a squarer room furnishes better.`);
    score -= Math.min(4, 2 * strips.length);
  }

  // Open ground for a garden, drainage and the soakaway.
  const open = openGround(d);
  if (open > 0) hi.push(`Leaves about ${open} m² of open ground for a garden, rainwater soakage and the septic tank.`);
  const crowded = nearCoverageLimit(d, cfg);
  if (crowded) { co.push(crowded); score -= 3; }

  // Plumbing: wet rooms above wet rooms share stacks and drains.
  if (d.storeys > 1) {
    const wetAt = (s: number) => house.filter((r) => r.storey === s && (WET.has(r.kind) || r.kind === 'kitchen'));
    const over = (u: Room, g: Room) => Math.min(u.x + u.w, g.x + g.w) - Math.max(u.x, g.x) > 0.3 && Math.min(u.y + u.d, g.y + g.d) - Math.max(u.y, g.y) > 0.3;
    const stacked = wetAt(1).filter((u) => wetAt(0).some((g) => over(u, g)));
    if (stacked.length) { hi.push(`${stacked.length} upstairs bathroom(s) sit over wet rooms below, sharing pipes and drains.`); score += 2; }
  }
  if (d.openings.some((o) => o.label === 'Kitchen door')) hi.push('The kitchen has its own outside door for deliveries, gas cylinders and refuse.');
  const bq = d.blocks.find((b) => b.kind === 'outbuilding');
  if (bq) hi.push("The boys' quarters is detached at the back with its own entrance and shower, private for both household and staff.");

  co.push('Confirm north on site: keep the largest windows off the west, where the afternoon sun is hottest, or shade them with deep eaves.');
  if (d.roof.kind === 'flat') co.push('Flat roofs need falls to the outlets and a good waterproofing membrane; allow for upkeep.');
  return verdict(score, hi, co);
}

/** The open ground left round the building and its parking, m². */
const openGround = (d: Design) => round(d.metrics.plotM2 * (1 - d.metrics.coveragePct / 100) - d.parking.reduce((s, p) => s + p.w * p.d, 0), 0);

/** A concern when the design covers nearly as much of the plot as it may. */
const nearCoverageLimit = (d: Design, cfg: DesignConfig) => (d.metrics.coveragePct > cfg.maxCoveragePct - 5
  ? `Covers ${d.metrics.coveragePct}% of the plot, close to the ${cfg.maxCoveragePct}% limit; check the local planning office's figure early.`
  : null);

/** The score kept between 0 and 100, with the five best notes and four main concerns. */
const verdict = (score: number, hi: string[], co: string[]): ArchitectReview =>
  ({ score: Math.max(0, Math.min(100, round(score, 0))), highlights: hi.slice(0, 5), considerations: co.slice(0, 4), source: 'engine' });

/** How the rooms relate (from the affinity logic): the best relationship as a note, every conflict as a concern. */
function planningNotes(d: Design, hi: string[], co: string[], add: (n: number) => void) {
  const a = planningAnalysis(d.rooms);
  add(Math.max(-16, Math.min(12, a.score)));
  const best = a.good[0];
  if (best) hi.unshift(`${best.a} sits beside ${best.b}: ${best.why}.`);
  for (const r of a.bad.slice(0, 2)) co.unshift(`${r.a} is beside ${r.b}, but ${r.why}.`);
}

/** The architect's read of a larger building: core and escape, repeatable floors, light and air, cost of the outline. */
function reviewBuilding(d: Design, cfg: DesignConfig): ArchitectReview {
  const hi: string[] = []; const co: string[] = [];
  let score = 70;
  const warns = d.checks.filter((c) => c.status === 'warn');
  score -= warns.length * 6;
  co.push(...warns.map((c) => c.detail));
  const t = d.brief.type;
  const count = (k: RoomKind) => d.rooms.filter((r) => r.kind === k).length;
  const stairs = new Set(d.rooms.filter((r) => r.kind === 'stair').map((r) => `${round(r.x, 1)},${round(r.y, 1)}`)).size;
  const lifts = count('lift') > 0;

  planningNotes(d, hi, co, (n) => { score += n; });
  if (t === 'terrace') {
    hi.push('Each house has its own front door, stair and garden; pairs share a party wall, which saves walling and keeps neighbours quiet.');
    score += 4;
  } else if (d.storeys > 1) {
    const core = stairs > 1 ? `Two stairs${lifts ? ' and a lift' : ''}` : `A stair${lifts ? ' and lift' : ''}`;
    hi.push(`${core} serve every floor from the same spot, so structure, lift shaft and services stack straight up.`);
    score += 4;
    hi.push('Upper floors repeat one plan: one structural grid, the same formwork floor after floor, and pipes and cables that run straight down. '
      + 'That is the cheapest way to build tall.');
    score += 3;
  }
  const longest = Math.max(...d.blocks.filter((b) => b.kind === 'house').map((b) => Math.max(b.w, b.d)));
  if (d.typology === 'wings') {
    hi.unshift('Short wings round a garden court instead of one long block: no hall runs the length of the building, and the garden lights the halls.');
    score += 10;
  } else if (t !== 'terrace' && t !== 'shops' && t !== 'warehouse' && longest > 30) {
    co.unshift(`One block ${round(longest, 0)} m long; where the plot allows it, wings round a court make a livelier building.`); score -= 6;
  }
  if (t === 'shops' || t === 'mixed-use') {
    const front = d.openings.filter((o) => o.label.endsWith(' front')).length;
    if (front) { hi.push(`${front} shop${front > 1 ? 's' : ''} open straight onto the street, where passing trade sees them.`); score += 4; }
  }
  if (t === 'hotel') hi.push(`${count('guest-room')} guest rooms, and every one gets an outside window.`);
  if (t === 'school') hi.push('Classrooms open off wide corridors with windows on the outside wall, for daylight and air without glare on the boards.');
  if (t === 'clinic') hi.push('Outpatients stay on the ground floor near the entrance; wards are upstairs, away from the waiting crowd.');
  if (t === 'apartments') {
    hi.push(`Every flat has its own outside wall for windows; ${count('flat')} flats share one entrance and ${stairs > 1 ? 'two stairs' : 'a stair'}.`);
  }
  if (t === 'event-hall' || t === 'worship') {
    hi.push('The hall is a clear span behind a foyer band of toilets, offices and stores, so crowds gather inside before an event, not on the road.');
  }
  if (t === 'warehouse') hi.push('A clear-span floor behind the office band, with the loading bay on the street side for trucks.');

  // Air and light: rooms with windows on two walls.
  const occ = d.rooms.filter((r) => HABITABLE.has(r.kind));
  const lit = occ.filter((r) => windowWalls(d.openings, r.id) >= 1).length;
  const share = occ.length ? lit / occ.length : 1;
  score += round(share * 10, 1);
  if (share < 0.9 && occ.length) co.push(`${occ.length - lit} room(s) have no outside window; plan for mechanical ventilation and good lighting there.`);

  // Circulation share.
  const gross = d.rooms.reduce((s, r) => s + r.w * r.d, 0);
  const circ = d.rooms.filter((r) => r.kind === 'corridor' || r.kind === 'stair' || r.kind === 'lift').reduce((s, r) => s + r.w * r.d, 0);
  const circPct = gross ? round((circ / gross) * 100, 0) : 0;
  if (circPct <= 20) {
    hi.push(`Corridors, stairs and lifts take ${circPct}% of the floor area: efficient for this kind of building.`); score += 3;
  } else if (circPct > 28) {
    co.push(`Corridors, stairs and lifts take ${circPct}% of the floor area; a deeper plan would let more of it earn rent.`); score -= 3;
  }

  const open = openGround(d);
  if (open > 0) hi.push(`Leaves about ${open} m² of open ground for parking overflow, drainage, the septic tank and landscaping.`);
  const crowded = nearCoverageLimit(d, cfg);
  if (crowded) { co.push(crowded); score -= 3; }
  if (d.storeys >= 4) {
    co.push(`At ${d.storeys} storeys, a structural engineer sizes the frame and foundations early (after a soil test), `
      + 'and a fire engineer confirms escape routes and fire-fighting access.');
  }
  co.push('Confirm north on site and keep the largest glazing off the west, or shade it with fins and deep overhangs.');
  return verdict(score, hi, co);
}
