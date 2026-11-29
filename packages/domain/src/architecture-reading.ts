/**
 * How an architect reads a design: measured findings on light, air, privacy, movement, proportion, outdoor life and
 * form, and creative moves that this plan and plot could take, each with where, why and what it costs. The assistant
 * explains these; the person makes the change with the app's controls.
 */
import { planningAnalysis } from './adjacency';
import { isHouse } from './building';
import { conceptMetrics } from './concepts';
import { HABITABLE, WET, type Design, type Room } from './design';

export interface ArchitectFinding { aspect: 'light' | 'air' | 'privacy' | 'movement' | 'proportion' | 'outdoors' | 'form' | 'planning'; verdict: 'strong' | 'fair' | 'weak'; text: string }
export interface DesignMove { title: string; where: string; why: string; cost: 'saves' | 'little' | 'some' | 'more'; control: string }
export interface ArchitectReading { findings: ArchitectFinding[]; moves: DesignMove[] }

const r0 = Math.round; const r1 = (n: number) => Math.round(n * 10) / 10;
const names = (rs: Room[], max = 3) => [...new Set(rs.map((r) => r.name))].slice(0, max).join(', ') + (new Set(rs.map((r) => r.name)).size > max ? ' and others' : '');
const grade = (x: number, strong: number, fair: number): ArchitectFinding['verdict'] => (x >= strong ? 'strong' : x >= fair ? 'fair' : 'weak');

export function architectReading(d: Design): ArchitectReading {
  const findings: ArchitectFinding[] = []; const moves: DesignMove[] = [];
  const house = isHouse(d.brief.type);
  const hab = d.rooms.filter((r) => HABITABLE.has(r.kind));
  const win = (r: Room) => d.openings.filter((o) => o.roomId === r.id && o.external && (o.kind === 'window' || o.headM - o.sillM > 1.9));
  const glass = (r: Room) => win(r).reduce((s, o) => s + (o.to - o.from) * (o.headM - o.sillM), 0);
  const sides = (r: Room) => new Set(win(r).map((o) => `${o.dir}${r1(o.at)}`)).size;
  const m = conceptMetrics(d);

  // Light: glass against floor, and how deep the light has to reach.
  const dim = hab.filter((r) => glass(r) < r.w * r.d * 0.08 || Math.min(r.w, r.d) > 2.5 * 2.4);
  const lit = hab.length ? 1 - dim.length / hab.length : 1;
  findings.push({ aspect: 'light', verdict: grade(lit, 0.9, 0.7), text: dim.length ? `${names(dim)}: less than 8% of the floor in glass, or deeper than light reaches.` : 'Every main room has enough glass for its floor and is shallow enough to be lit.' });
  // Air.
  const cross = hab.filter((r) => sides(r) >= 2); const cv = hab.length ? cross.length / hab.length : 1;
  findings.push({ aspect: 'air', verdict: grade(cv, 0.7, 0.45), text: `${r0(cv * 100)}% of the main rooms have openings on two sides, so air can cross them${cv < 0.7 ? `; ${names(hab.filter((r) => sides(r) < 2))} rely on one side` : ''}.` });
  // Privacy, movement, planning.
  if (house) findings.push({ aspect: 'privacy', verdict: grade(m.privacy, 0.75, 0.5), text: m.privacy >= 0.75 ? 'The bedrooms are kept apart from the rooms visitors use.' : 'Some bedrooms share walls or halls with the rooms visitors use.' });
  findings.push({ aspect: 'movement', verdict: m.circulationPct <= 14 ? 'strong' : m.circulationPct <= 20 ? 'fair' : 'weak', text: `Halls and stairs take ${r0(m.circulationPct)}% of the floor${m.circulationPct > 20 ? ': more than they should' : ''}.` });
  const pa = planningAnalysis(d.rooms); const clash = pa.bad.filter((x) => x.score <= -2);
  findings.push({ aspect: 'planning', verdict: clash.length ? 'weak' : pa.bad.length ? 'fair' : 'strong', text: clash.length ? 'Some rooms that should be apart share a wall (see the checks).' : 'Rooms that belong together are together, with no clash between them.' });
  // Proportion.
  const long = hab.filter((r) => Math.max(r.w, r.d) / Math.min(r.w, r.d) > 1.8);
  findings.push({ aspect: 'proportion', verdict: long.length === 0 ? 'strong' : long.length <= 1 ? 'fair' : 'weak', text: long.length ? `${names(long)}: longer than 1.8 to 1, so furniture and light are harder to place.` : 'Rooms are well proportioned, none longer than 1.8 to 1.' });
  // Outdoor life and form.
  const outdoorM2 = m.outdoorRoomM2; const living = d.rooms.filter((r) => ['living', 'living-kitchen', 'dining', 'lounge'].includes(r.kind));
  if (house) findings.push({ aspect: 'outdoors', verdict: grade(outdoorM2 / Math.max(1, m.livingM2), 0.3, 0.12), text: outdoorM2 > 4 ? `${r0(outdoorM2)} m² of covered outdoor rooms beside ${r0(m.livingM2)} m² of living space.` : 'Almost no covered outdoor room: the living space stops at the wall.' });
  const main = d.blocks.filter((b) => b.kind === 'house'); const areas = main.map((b) => b.w * b.d).sort((a, b) => b - a); const share = areas[0]! / areas.reduce((a, b) => a + b, 0);
  findings.push({ aspect: 'form', verdict: main.length >= 2 && share >= 0.45 && share <= 0.85 ? 'strong' : main.length >= 2 || (d.elements ?? []).length >= 3 ? 'fair' : 'weak', text: main.length >= 2 ? `${main.length} volumes, the largest ${r0(share * 100)}% of the footprint.` : 'One volume: depth must come from porches, reveals and the roof.' });

  // Creative moves this plan could take.
  const add = (title: string, where: string, why: string, cost: DesignMove['cost'], control: string) => moves.push({ title, where, why, cost, control });
  const has = (k: string) => (d.elements ?? []).some((e) => e.kind === k);
  const env = d.envelope; const spare = Math.max(0, env.w * env.d - d.metrics.footprintM2);
  if (house && main.length < 3 && spare > 60 && d.plot.widthM >= 15) add('Wrap a garden court', 'between the living rooms and the bedroom wing', `about ${r0(spare)} m² of the buildable land is free, enough for a sheltered court both wings look onto`, 'some', 'Show me more: choose a Garden Court or Pavilion layout');
  if (house && outdoorM2 < 10 && living.length) add('Give the living room an outdoor room', `off ${names(living, 1)}`, 'a veranda 2.4 m deep or more shades the glass and becomes the most used room', 'some', 'Design Studio: add a veranda or pergola');
  if (house && main.length === 1) add('Break the box', 'project the living room about 1.5 m and recess the entrance beside it', 'two volumes and a shadow line turn one block into a composition', 'little', 'Show me more, or Adjust rooms');
  const upper = d.storeys > 1; const livingG = living.find((r) => r.storey === 0);
  if (house && upper && livingG && !d.rooms.some((r) => r.storey === 1 && r.x < livingG.x + livingG.w - 0.3 && r.x + r.w > livingG.x + 0.3 && r.y < livingG.y + livingG.d - 0.3 && r.y + r.d > livingG.y + 0.3)) add('Raise the living ceiling', `over ${livingG.name}, which has nothing above it`, 'a 3.6 to 4.2 m ceiling with high windows brings drama and lets hot air out', 'little', 'Tell your architect; it needs no extra floor');
  if (d.roof.kind === 'hip' || d.roof.kind === 'gable') { if (d.brief.style === 'modern') add('Try a hidden or shed roof on one wing', 'the living wing', 'a contrast of roofs marks the main room and gives high light on the tall side', 'little', 'Change the brief: roof'); }
  if (!has('screen')) { const st = d.rooms.find((r) => r.kind === 'stair'); add('Use a breeze-block or louvre screen', st ? 'on the stair wall and the bathrooms' : 'on the bathrooms and the west side', 'pattern, privacy and air for little money, and it hides small windows', 'little', 'Design Studio: add a screen'); }
  if (dim.length) add('Bring light from above or a second side', names(dim), 'a clerestory, rooflight or side window reaches where the main window cannot', 'little', 'Design Studio: larger glazing');
  const halls = d.rooms.filter((r) => r.kind === 'corridor' && Math.max(r.w, r.d) > 4);
  if (halls.length) add('Make the hall do a second job', names(halls, 1), 'a window seat, books or a desk turns passage into a place', 'little', 'Adjust rooms');
  const land = d.rooms.find((r) => r.kind === 'lounge' && r.storey > 0);
  if (house && upper && !land) add('Put a family lounge at the top of the stair', 'on the landing', 'the private family room the bedrooms gather round', 'some', 'Change the brief: family lounge');
  if (d.plot.depthM - (d.footprint.y + d.footprint.d) > 6 && living.every((r) => r.y < d.footprint.y + d.footprint.d / 2)) add('Open the house to the back garden', 'move or extend the living or dining room to the garden side', 'the private garden is behind, but the living rooms face the street', 'little', 'Show me more: garden-facing layouts');
  const wetUp = d.rooms.filter((r) => WET.has(r.kind) && r.storey > 0);
  if (wetUp.length > 2 && m.grossFloorM2 > 200) add('Share bathrooms where you can', names(wetUp), 'pairing two bedrooms on one bathroom saves about 4 m² and a set of fixtures each', 'saves', 'Change the brief: bathrooms');
  if (!house && d.storeys > 2) add('Carve a shared terrace', 'set back the top floor on one side', 'gives a skyline, shade and an amenity for a small loss of floor', 'some', 'Design Studio');
  if ((d.finishes ?? []).length < 2 || new Set((d.finishes ?? []).map((f) => f.walls)).size < 2) add('Let one volume wear a second material', 'the living wing or the entrance', 'stone, brick or timber on one form (not a patch) gives it weight and tells people where to enter', 'some', 'Design Studio: materials');
  return { findings, moves: moves.slice(0, 7) };
}
