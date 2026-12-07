/** The architect's checklist: the planning and building rules every design is checked against. */

import { buildabilityChecks } from '../buildability-check';
import { isHouse, needsLift, needsTwoStairs } from '../building';
import { HOME_ROOMS, askedRooms } from '../home-rooms';
import { doorBetween, linkProblems } from '../links';
import { r1, r2, sumOf, unique } from '../num';
import { bends, groundRects, stretchAt, trueArea, trueWidth } from '../shape';
import { edgeOnStrip, hallEdges, stairOpenings, stairRun } from '../stairs';
import { clearance, rectInPolygon, shared } from './geometry';
import { sizedConfig } from './site';
import {
  DEFAULT_DESIGN_CONFIG, HABITABLE, WET, type Design, type DesignCheck, type DesignCheckStatus, type DesignConfig, type Rect, type Room,
  type RoomKind, type RuledKind,
} from './types';

// Toilets and bathrooms never share a wall with a kitchen or a dining room (hygiene, smell and noise).
const DIRTY = new Set<RoomKind>(['wc', 'toilets', 'bathroom']);
const CLEAN = new Set<RoomKind>(['kitchen', 'dining', 'living-kitchen', 'restaurant']);
const bedroom = (r: Room) => r.kind === 'bedroom' || r.kind === 'master';

export function checkDesign(d: Design, base: DesignConfig = DEFAULT_DESIGN_CONFIG): DesignCheck[] {
  const cfg0 = sizedConfig(d.plot, d.brief, base);
  // A house made larger as a whole has halls longer in proportion.
  const cfg = d.grown ? {
    ...cfg0, maxHouseHallM: cfg0.maxHouseHallM * Math.min(d.grown, 1.35), maxHousePassageM: cfg0.maxHousePassageM * Math.min(d.grown, 1.25),
    maxGalleryM: cfg0.maxGalleryM * Math.min(d.grown, 1.25),
  } : cfg0;
  const out: DesignCheck[] = [];
  const push = (code: string, label: string, ok: boolean | DesignCheckStatus, detail: string) =>
    out.push({ code, label, status: typeof ok === 'string' ? ok : ok ? 'pass' : 'fail', detail });
  // Passes unless `bad`; both texts are worked out either way.
  const flag = (code: string, label: string, bad: unknown, ifBad: DesignCheckStatus, badText: string, okText: string) =>
    push(code, label, bad ? ifBad : 'pass', bad ? badText : okText);
  const names = (rs: Room[]) => rs.map((r) => r.name).join(', ');
  const ground = groundRects(d); const slack = bends(d.shape) ? 0.02 : 1e-6;
  const insideOf = (z: Rect, e: number) => (b: Rect) => b.x >= z.x - e && b.y >= z.y - e && b.x + b.w <= z.x + z.w + e && b.y + b.d <= z.y + z.d + e;
  const sb = cfg.setbacksM;
  push('setbacks', 'Building lines and setbacks', ground.every(insideOf(d.envelope, slack)),
    `At least ${sb.front} m front, ${sb.side} m sides, ${sb.rear} m rear kept clear.`);
  const houses = ground.filter((b) => b.kind === 'house');
  const z = d.brief.site;
  if (z) {
    const kept = houses.every(insideOf(z, 0.03));
    flag('chosen-area', 'On the ground you chose', !kept, 'fail', 'The building goes outside the ground you marked.',
      `The building stays inside the ${r1(z.w)} × ${r1(z.d)} m you marked.`);
  } else if (d.brief.region) {
    const kept = houses.every((b) => rectInPolygon(b, d.brief.region!));
    flag('region', 'Inside the area you marked', !kept, 'fail', 'The building goes outside the part of the land you marked.',
      'The building stays inside the part of the land you marked.');
  }
  push('coverage', 'Site coverage', d.metrics.coveragePct <= cfg.maxCoveragePct,
    `${d.metrics.coveragePct}% of the plot is built on (limit ${cfg.maxCoveragePct}%).`);
  const house = isHouse(d.brief.type);
  push('ceiling', 'Ceiling height', d.storeyHeightM - cfg.slabM >= cfg.minCeilingM,
    `${r2(d.storeyHeightM - cfg.slabM)} m clear (minimum ${cfg.minCeilingM} m).`);

  const ruleOf = (r: Room) => cfg.rooms[r.kind as RuledKind];
  const narrowest = (r: Room) => Math.min(trueWidth(d.shape, r), r.d);
  const tooNarrow = (r: Room) => narrowest(r) < ruleOf(r).minDimM - 0.02;
  const small = d.rooms.filter((r) => r.kind !== 'corridor' && r.kind !== 'stair' && r.kind !== 'lift')
    .filter((r) => trueArea(d.shape, r) < ruleOf(r).minM2 - 0.05 || tooNarrow(r));
  // Say which limit each room misses, so a person (or the AI designer) knows what to change.
  const why = (r: Room) => {
    const rule = ruleOf(r); const narrow = tooNarrow(r);
    const needs = narrow ? `needs at least ${rule.minDimM} m wide` : `needs at least ${rule.minM2} m²`;
    const hint = narrow && r.kind === 'lobby' ? ', or make a narrow hall a corridor' : '';
    return `${r.name} (${r1(trueArea(d.shape, r))} m², ${r2(narrowest(r))} m wide; ${needs}${hint})`;
  };
  flag('room-sizes', 'Minimum room sizes', small.length, 'fail', `Too small: ${small.map(why).join(', ')}.`,
    'Every room meets its minimum floor area and width.');

  const dark = underlitRooms(d, cfg);
  flag('daylight', 'Natural light and ventilation', dark.length, house ? 'fail' : 'warn', `Not enough window area: ${names(dark)}.`,
    `Every habitable room has windows of at least ${cfg.minWindowPctOfFloor}% of its floor area.`);

  const unvented = d.rooms.filter((r) => WET.has(r.kind) && !d.openings.some((o) => o.roomId === r.id && o.kind === 'window'));
  flag('wet-ventilation', 'Bathroom and WC ventilation', unvented.length, 'warn', `${names(unvented)} need mechanical extract ventilation.`,
    'Every bathroom and WC has an outside window.');

  const corridors = d.rooms.filter((r) => r.kind === 'corridor');
  if (house) {
    // No hallway strips in a home (Alexander: avoid corridors): a narrow passage stays short, a lobby a little longer.
    const len = (c: Room) => Math.max(c.w, c.d); const wide = (c: Room) => Math.min(c.w, c.d) >= 1.6 - 1e-6;
    const withStair = (c: Room) => d.rooms.some((s) => s.kind === 'stair' && s.storey === c.storey && !!shared(c, s));
    // A gallery is its own wing, glazed to the garden or a court: a garden walk.
    const gallery = (c: Room) => wide(c)
      && ((bends(d.shape) && c.glazing === 'full-height') || d.rooms.every((r) => r.block !== c.block || r.kind === 'corridor'));
    const limit = (c: Room) => (gallery(c) ? (d.shape?.kind === 'round' ? 60 : /\.(clusters|comb)\./.test(d.id) ? 26 : cfg.maxGalleryM)
      : (wide(c) ? cfg.maxHouseHallM : cfg.maxHousePassageM) + (withStair(c) ? cfg.stairHallExtraM : 0));
    const worst = corridors.filter((c) => len(c) > limit(c) + 1e-6).sort((p, q) => len(q) - len(p))[0];
    push('circulation', 'No long corridors', !worst, !worst
      ? `Rooms open off halls, lobbies and living spaces; the longest is ${r1(Math.max(0, ...corridors.map(len)))} m.`
      : `${worst.name} runs ${r1(len(worst))} m; homes are planned round halls and short lobbies `
        + `(passages at most ${cfg.maxHousePassageM} m, lobbies ${cfg.maxHouseHallM} m).`);
    if (d.brief.allEnsuite) {
      const own = d.rooms.filter((r) => r.kind === 'ensuite');
      const left = d.rooms.filter((r) => bedroom(r) && r.block !== 'bq' && r.block !== 'garden' && !own.some((e) => doorBetween(d.openings, r, e)));
      const many = left.length > 1;
      flag('own-toilet', 'A toilet for every bedroom', left.length, 'fail',
        `${names(left)} ${many ? 'have' : 'has'} no toilet of ${many ? 'their' : 'its'} own.`,
        'Every bedroom has its own toilet and shower.');
    }
    const bad = linkProblems(d);
    flag('connections', 'How the rooms connect', bad.length, 'fail', bad.slice(0, 3).join(' '),
      'Every room has its own door, arch or open side; bathrooms open to the rooms they serve.');
  }
  push('corridors', 'Corridor width', corridors.every((c) => Math.min(c.w, c.d) >= cfg.minCorridorM - 1e-6),
    `Hallways are ${cfg.corridorM} m wide (minimum ${cfg.minCorridorM} m).`);
  const narrow = d.openings.filter((o) => o.kind === 'door' && (o.to - o.from) * (o.dir === 'h' ? stretchAt(d.shape, o.at) : 1) < cfg.minDoorM - 0.011);
  flag('doors', 'Door widths', narrow.length, 'fail', `${narrow.length} door(s) narrower than ${cfg.minDoorM} m.`,
    `Every door is at least ${cfg.minDoorM} m wide; the front door is ${cfg.doorM.entrance} m.`);

  const hasDoor = (r: Room) => d.openings.some((o) => o.roomId === r.id && o.kind === 'door');
  const bedrooms = d.rooms.filter(bedroom);
  if (bedrooms.length) {
    push('privacy', 'Bedrooms reached from circulation', bedrooms.every(hasDoor),
      'Each bedroom opens off a hallway or landing, never through another bedroom.');
  }
  const shut = d.rooms.filter((r) => r.kind !== 'corridor' && r.kind !== 'stair' && r.kind !== 'lift' && r.kind !== 'ensuite' && !hasDoor(r));
  if (!house && shut.length) push('access', 'Every room has a door', 'warn', `No door yet: ${names(shut.slice(0, 4))}${shut.length > 4 ? '…' : ''}.`);
  const outDoors = d.openings.filter((o) => o.external && o.kind === 'door').length;
  push('escape', 'Entrance and escape', d.rooms.some((r) => r.storey === 0 && r.kind !== 'corridor') && outDoors > 0, `${outDoors} external door(s).`);
  const beside = d.rooms.filter((r) => DIRTY.has(r.kind)).flatMap((r) => d.rooms
    .filter((c) => CLEAN.has(c.kind) && c.storey === r.storey && shared(r, c)).map((c) => `${r.name} beside ${c.name}`));
  flag('hygiene', 'Toilets away from cooking and eating', beside.length, 'warn',
    `Move these apart (a toilet should open off a hall or lobby, not share a wall with food): ${beside.slice(0, 4).join('; ')}.`,
    'No toilet or bathroom shares a wall with the kitchen or dining room.');
  if (house) {
    // Rooms of the house itself, not of a boys' quarters or garden building; the rooms asked for are all there.
    const home = d.rooms.filter((r) => d.blocks.find((b) => b.id === r.block)?.kind !== 'outbuilding');
    const has = (...k: RoomKind[]) => home.some((r) => k.includes(r.kind));
    const beds = home.filter(bedroom).length;
    // An extra room the person took out themselves in the editor is theirs to take out.
    const extra = askedRooms(d.brief);
    const lower = (xs: { name: string }[]) => xs.map((x) => x.name.toLowerCase()).join(', ');
    const short = unique(extra.map((x) => HOME_ROOMS[x.key].kind)).flatMap((k) => {
      const want = extra.filter((x) => HOME_ROOMS[x.key].kind === k); const got = d.rooms.filter((r) => r.kind === k && r.block !== 'bq').length;
      if (got >= want.length) return [];
      return [want.length - got === 1 && want.length === 1 ? want[0]!.name.toLowerCase() : `${want.length - got} of ${lower(want)}`];
    });
    const missing = [
      ...(has('living', 'living-kitchen') ? [] : ['a living room']), ...(has('kitchen', 'living-kitchen') ? [] : ['a kitchen']),
      ...(beds >= d.brief.bedrooms ? [] : [`${d.brief.bedrooms - beds} bedroom(s)`]),
    ];
    push('programme', 'Every room asked for', missing.length ? false : short.length ? (d.edits ? 'warn' : false) : true,
      missing.length || short.length ? `Missing ${[...missing, ...short].join(', ')}.`
        : `A living room, a kitchen and all ${d.brief.bedrooms} bedrooms${extra.length ? `, and ${lower(extra)}` : ''}.`);

    // Every bedroom has its own bathroom or a shared one on its floor, at most three to a shared bathroom.
    const on = (s: number, k: RoomKind) => home.filter((r) => r.storey === s && r.kind === k).length;
    const bare: string[] = []; const crowded: string[] = [];
    for (let s = 0; s < d.storeys; s++) {
      const bedsOn = home.filter((r) => r.storey === s && bedroom(r)).length; const sharing = bedsOn - Math.min(bedsOn, on(s, 'ensuite'));
      const label = s === 0 ? 'the ground floor' : s === 1 ? 'upstairs' : `floor ${s}`;
      if (sharing > 0 && on(s, 'bathroom') === 0) bare.push(label);
      else if (sharing > 3 * on(s, 'bathroom')) crowded.push(label);
    }
    const showers = home.filter((r) => r.kind === 'bathroom' || r.kind === 'ensuite').length;
    const none = bare.length || !showers;
    push('wet-rooms', 'Enough toilets and bathrooms', none ? 'fail' : crowded.length ? 'warn' : 'pass',
      none ? `Bedrooms with no bathroom to use: ${bare.join(', ') || 'the whole house'}.`
        : crowded.length ? `More than three bedrooms share a bathroom on ${crowded.join(', ')}.`
          : `${showers + home.filter((r) => r.kind === 'wc').length} toilets, ${showers} of them with a bath or shower, for ${beds} bedrooms.`);
    flag('ground-wc', 'Toilet on the entrance floor', !d.rooms.some((r) => r.storey === 0 && WET.has(r.kind)), 'warn',
      'No toilet on the ground floor; consider a guest WC.', 'There is a toilet on the ground floor.');
  }
  if (d.storeys > 1) {
    // Every stair (and lift) must sit in the same place on every floor it serves.
    const spots = (kind: RoomKind) => {
      const m = new Map<string, number>();
      for (const r of d.rooms.filter((x) => x.kind === kind)) {
        const k = `${r2(r.x)},${r2(r.y)},${r2(r.w)},${r2(r.d)}`; m.set(k, (m.get(k) ?? 0) + 1);
      }
      return m;
    };
    const onEvery = (m: Map<string, number>) => [...m.values()].every((n) => n === d.storeys);
    const stairs = d.rooms.filter((r) => r.kind === 'stair');
    const stairSpots = spots('stair');
    const okStair = stairs.length > 0
      && stairs.every((s) => Math.min(s.w, s.d) >= cfg.stair.minWidthM - 0.02 && Math.max(s.w, s.d) >= cfg.stair.minRunM - 0.02) && onEvery(stairSpots);
    // A person can get on at the bottom and off at the top: a hall meets the stair's foot and its head.
    const H = cfg.storeyHeightM;
    const footReached = (s: Room) => s.storey > 0 || hallEdges(d.rooms, s, 0).some((e) => !!edgeOnStrip(e, stairRun(d.rooms, s, H).foot));
    const headReached = (s: Room) => {
      if (s.storey === 0) return true;
      const below = stairs.find((x) => x.storey === s.storey - 1 && Math.abs(x.x - s.x) < 0.3 && Math.abs(x.y - s.y) < 0.3);
      return !below || hallEdges(d.rooms, s, s.storey).some((e) => !!edgeOnStrip(e, stairRun(d.rooms, below, H).head));
    };
    const reached = d.brief.type === 'terrace' || stairs.every((s) => stairOpenings(d.rooms, s, H).length > 0 && footReached(s) && headReached(s));
    const thinnest = Math.min(...stairs.map((s) => Math.min(s.w, s.d))).toFixed(1);
    push('stair', 'Stair width and run', okStair && reached, !reached
      ? 'A stair cannot be stepped onto at its foot or off at its head: no hall meets it there.'
      : (`${stairSpots.size > 1 ? `${stairSpots.size} stairs, each at least` : ''} ${thinnest} m wide with a ${cfg.stair.minRunM} m run, `
        + `aligned on ${d.storeys === 2 ? 'both floors' : 'every floor'}.`).trim());
    if (!house && d.brief.type !== 'terrace') {
      if (needsLift(d.brief.type, d.storeys, d.brief.features)) {
        const liftSpots = spots('lift');
        push('lift', 'Lift', liftSpots.size > 0 && onEvery(liftSpots), `A passenger lift serves all ${d.storeys} floors.`);
      }
      if (needsTwoStairs(d.brief.type, d.storeys)) {
        flag('escape-stairs', 'Two ways out of every floor', stairSpots.size < 2, 'warn', 'Only one stair: a building this tall needs a second protected stair.',
          'Two separate stairs, one at each end, so a fire never blocks the only way down.');
      }
    }
  }
  if (!house && !['terrace', 'apartments'].includes(d.brief.type)) {
    // Flats and hotel rooms have their own bathrooms.
    const dry = Array.from({ length: d.storeys }, (_, s) => s)
      .filter((s) => !d.rooms.some((r) => r.storey === s && (WET.has(r.kind) || r.kind === 'flat' || r.kind === 'guest-room')));
    flag('toilets', 'Toilets on every floor', dry.length, 'warn', `No toilets on floor ${dry.join(', ')}.`, 'Every floor has toilets.');
  }
  if (d.brief.parking) {
    const what = house ? 'house' : 'building';
    flag('parking', 'Off-street parking', d.parking.length !== d.brief.parking, 'warn',
      `${d.parking.length} of ${d.brief.parking} parking space(s) fit in front of the ${what}${house ? '' : '; the rest need a car park nearby or a basement'}.`,
      `${d.parking.length} parking space(s) in front of the ${what}.`);
  }
  if (d.brief.bq) {
    const bq = d.blocks.find((b) => b.id === 'bq') ?? d.blocks.find((b) => b.kind === 'outbuilding' && b.id !== 'garden');
    const gap = bq ? Math.min(...d.blocks.filter((b) => b.kind === 'house').map((b) => clearance(b, bq))) : 0;
    push('outbuilding', "Boys' quarters", bq ? (gap >= cfg.outbuilding.gapM - 1e-6) : 'warn',
      bq ? `Detached at the back, ${r1(gap)} m clear of the house (minimum ${cfg.outbuilding.gapM} m), with its own entrance and shower.`
        : 'Does not fit behind this layout within the setbacks, separation and coverage limit.');
  }
  // Buildability (brief 5.6): spans, support, roof spans, stacked wet rooms, no bedroom through the kitchen.
  out.push(...buildabilityChecks(d));
  return out;
}

export function underlitRooms(d: Pick<Design, 'rooms' | 'openings'>, cfg: DesignConfig): Room[] {
  return d.rooms.filter((r) => HABITABLE.has(r.kind) && sumOf(d.openings.filter((o) => o.roomId === r.id && o.kind === 'window'),
    (o) => (o.to - o.from) * (o.headM - o.sillM)) < (r.w * r.d * cfg.minWindowPctOfFloor) / 100 - 0.05);
}

export function hasMasterEnsuite(d: Pick<Design, 'rooms' | 'openings'>): boolean {
  return d.rooms.filter((room) => room.kind === 'master').some((master) => d.rooms.some((room) => {
    if (room.kind !== 'ensuite' || room.storey !== master.storey) return false;
    const edge = shared(master, room);
    return edge && d.openings.some((o) => o.roomId === room.id && o.kind === 'door' && !o.external && o.dir === edge.dir && Math.abs(o.at - edge.at) < 0.001
      && o.from >= edge.from - 0.001 && o.to <= edge.to + 0.001);
  }));
}
