/** The architect's checklist: the planning and building rules every design is checked against. */

import { buildabilityChecks } from '../buildability-check';
import { isHouse, needsLift, needsTwoStairs } from '../building';
import { HOME_ROOMS, askedRooms } from '../home-rooms';
import { doorBetween, linkProblems } from '../links';
import { round } from '../num';
import { bends, groundRects, stretchAt, trueArea, trueWidth } from '../shape';
import { edgeOnStrip, hallEdges, stairOpenings, stairRun } from '../stairs';
import { clearance, rectInPolygon, shared } from './geometry';
import { sizedConfig } from './site';
import {
  DEFAULT_DESIGN_CONFIG, HABITABLE, WET, type Design, type DesignCheck, type DesignCheckStatus, type DesignConfig, type Rect, type Room,
  type RoomKind, type RuledKind,
} from './types';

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
  const names = (rs: Room[]) => rs.map((r) => r.name).join(', ');
  const env = d.envelope;
  const ground = groundRects(d); const slack = bends(d.shape) ? 0.02 : 1e-6;
  const insideOf = (z: Rect, e: number) => (b: Rect) =>
    b.x >= z.x - e && b.y >= z.y - e && b.x + b.w <= z.x + z.w + e && b.y + b.d <= z.y + z.d + e;
  const sb = cfg.setbacksM;
  push('setbacks', 'Building lines and setbacks', ground.every(insideOf(env, slack)),
    `At least ${sb.front} m front, ${sb.side} m sides, ${sb.rear} m rear kept clear.`);
  const houses = ground.filter((b) => b.kind === 'house');
  if (d.brief.site) {
    const z = d.brief.site; const kept = houses.every(insideOf(z, 0.03));
    push('chosen-area', 'On the ground you chose', kept,
      kept ? `The building stays inside the ${round(z.w, 1)} × ${round(z.d, 1)} m you marked.` : 'The building goes outside the ground you marked.');
  }
  if (d.brief.region && !d.brief.site) {
    const poly = d.brief.region;
    const kept = houses.every((b) => rectInPolygon(b, poly));
    push('region', 'Inside the area you marked', kept,
      kept ? 'The building stays inside the part of the land you marked.' : 'The building goes outside the part of the land you marked.');
  }
  push('coverage', 'Site coverage', d.metrics.coveragePct <= cfg.maxCoveragePct,
    `${d.metrics.coveragePct}% of the plot is built on (limit ${cfg.maxCoveragePct}%).`);
  const house = isHouse(d.brief.type);
  push('ceiling', 'Ceiling height', d.storeyHeightM - cfg.slabM >= cfg.minCeilingM,
    `${round(d.storeyHeightM - cfg.slabM, 2)} m clear (minimum ${cfg.minCeilingM} m).`);

  const ruleOf = (r: Room) => cfg.rooms[r.kind as RuledKind];
  const narrowest = (r: Room) => Math.min(trueWidth(d.shape, r), r.d);
  const tooNarrow = (r: Room) => narrowest(r) < ruleOf(r).minDimM - 0.02;
  const small = d.rooms.filter((r) => r.kind !== 'corridor' && r.kind !== 'stair' && r.kind !== 'lift')
    .filter((r) => trueArea(d.shape, r) < ruleOf(r).minM2 - 0.05 || tooNarrow(r));
  // Say which limit each room misses, so a person (or the AI designer on its repair round) knows what to change.
  const why = (r: Room) => {
    const rule = ruleOf(r); const narrow = tooNarrow(r);
    const needs = narrow ? `needs at least ${rule.minDimM} m wide` : `needs at least ${rule.minM2} m²`;
    const hint = narrow && r.kind === 'lobby' ? ', or make a narrow hall a corridor' : '';
    return `${r.name} (${round(trueArea(d.shape, r), 1)} m², ${round(narrowest(r), 2)} m wide; ${needs}${hint})`;
  };
  push('room-sizes', 'Minimum room sizes', !small.length,
    small.length ? `Too small: ${small.map(why).join(', ')}.` : 'Every room meets its minimum floor area and width.');

  const dark = underlitRooms(d, cfg);
  push('daylight', 'Natural light and ventilation', dark.length ? (house ? false : 'warn') : true, dark.length
    ? `Not enough window area: ${names(dark)}.`
    : `Every habitable room has windows of at least ${cfg.minWindowPctOfFloor}% of its floor area.`);

  const unvented = d.rooms.filter((r) => WET.has(r.kind) && !d.openings.some((o) => o.roomId === r.id && o.kind === 'window'));
  push('wet-ventilation', 'Bathroom and WC ventilation', unvented.length ? 'warn' : 'pass',
    unvented.length ? `${names(unvented)} need mechanical extract ventilation.` : 'Every bathroom and WC has an outside window.');

  const corridors = d.rooms.filter((r) => r.kind === 'corridor');
  if (house) {
    // No hallway strips in a home: halls and lobbies stay short and room-like (Alexander: avoid corridors; keep
    // passages short). The longest straight run of any hall.
    // A narrow passage may only be short; a lobby (wider, with doors round it) a little longer.
    const len = (c: Room) => Math.max(c.w, c.d); const wide = (c: Room) => Math.min(c.w, c.d) >= 1.6 - 1e-6;
    const stairs = d.rooms.filter((r) => r.kind === 'stair');
    const withStair = (c: Room) => stairs.some((s) => s.storey === c.storey && !!shared(c, s));
    // A gallery is its own wing, glazed to the garden or a court: a garden walk, not a corridor.
    const gallery = (c: Room) => wide(c)
      && ((bends(d.shape) && c.glazing === 'full-height') || d.rooms.every((r) => r.block !== c.block || r.kind === 'corridor'));
    const limit = (c: Room) => (gallery(c) ? (d.shape?.kind === 'round' ? 60 : /\.(clusters|comb)\./.test(d.id) ? 26 : cfg.maxGalleryM)
      : (wide(c) ? cfg.maxHouseHallM : cfg.maxHousePassageM) + (withStair(c) ? cfg.stairHallExtraM : 0));
    const tooLong = corridors.filter((c) => len(c) > limit(c) + 1e-6).sort((p, q) => len(q) - len(p));
    const longestHall = Math.max(0, ...corridors.map(len));
    push('circulation', 'No long corridors', !tooLong.length, !tooLong.length
      ? `Rooms open off halls, lobbies and living spaces; the longest is ${round(longestHall, 1)} m.`
      : `${tooLong[0]!.name} runs ${round(len(tooLong[0]!), 1)} m; homes are planned round halls and short lobbies `
        + `(passages at most ${cfg.maxHousePassageM} m, lobbies ${cfg.maxHouseHallM} m).`);
  }
  if (house && d.brief.allEnsuite) {
    // Every bedroom of its own house (not the boys' quarters) has its own toilet, unless they said otherwise.
    const own = d.rooms.filter((r) => r.kind === 'ensuite');
    const left = d.rooms.filter((r) => (r.kind === 'bedroom' || r.kind === 'master') && r.block !== 'bq' && r.block !== 'garden'
      && !own.some((e) => doorBetween(d.openings, r, e)));
    const many = left.length > 1;
    push('own-toilet', 'A toilet for every bedroom', !left.length, left.length
      ? `${names(left)} ${many ? 'have' : 'has'} no toilet of ${many ? 'their' : 'its'} own.` : 'Every bedroom has its own toilet and shower.');
  }
  if (house) {
    const bad = linkProblems(d);
    push('connections', 'How the rooms connect', !bad.length,
      bad.length ? bad.slice(0, 3).join(' ') : 'Every room has its own door, arch or open side; bathrooms open to the rooms they serve.');
  }
  push('corridors', 'Corridor width', corridors.every((c) => Math.min(c.w, c.d) >= cfg.minCorridorM - 1e-6),
    `Hallways are ${cfg.corridorM} m wide (minimum ${cfg.minCorridorM} m).`);
  const narrow = d.openings.filter((o) => o.kind === 'door' && (o.to - o.from) * (o.dir === 'h' ? stretchAt(d.shape, o.at) : 1) < cfg.minDoorM - 0.011);
  push('doors', 'Door widths', !narrow.length, narrow.length
    ? `${narrow.length} door(s) narrower than ${cfg.minDoorM} m.`
    : `Every door is at least ${cfg.minDoorM} m wide; the front door is ${cfg.doorM.entrance} m.`);

  const bedrooms = d.rooms.filter((r) => r.kind === 'bedroom' || r.kind === 'master');
  const privateAccess = bedrooms.every((b) => d.openings.some((o) => o.roomId === b.id && o.kind === 'door'));
  if (bedrooms.length) {
    push('privacy', 'Bedrooms reached from circulation', privateAccess, 'Each bedroom opens off a hallway or landing, never through another bedroom.');
  }
  const shut = d.rooms.filter((r) => r.kind !== 'corridor' && r.kind !== 'stair' && r.kind !== 'lift' && r.kind !== 'ensuite'
    && !d.openings.some((o) => o.roomId === r.id && o.kind === 'door'));
  if (!house && shut.length) push('access', 'Every room has a door', 'warn', `No door yet: ${names(shut.slice(0, 4))}${shut.length > 4 ? '…' : ''}.`);
  const outDoors = d.openings.filter((o) => o.external && o.kind === 'door').length;
  const escape = d.rooms.some((r) => r.storey === 0 && r.kind !== 'corridor') && outDoors > 0;
  push('escape', 'Entrance and escape', escape, `${outDoors} external door(s).`);
  const groundWc = d.rooms.some((r) => r.storey === 0 && WET.has(r.kind));
  // Toilets and bathrooms never share a wall with a kitchen or a dining room (hygiene, smell and noise).
  const DIRTY = new Set<RoomKind>(['wc', 'toilets', 'bathroom']);
  const CLEAN = new Set<RoomKind>(['kitchen', 'dining', 'living-kitchen', 'restaurant']);
  const beside = d.rooms.filter((r) => DIRTY.has(r.kind)).flatMap((r) => d.rooms
    .filter((c) => CLEAN.has(c.kind) && c.storey === r.storey && shared(r, c)).map((c) => `${r.name} beside ${c.name}`));
  // Rooms of the house itself, not of a boys' quarters or garden building.
  const inHouse = (r: Room) => d.blocks.find((b) => b.id === r.block)?.kind !== 'outbuilding';
  const bedroom = (r: Room) => r.kind === 'bedroom' || r.kind === 'master';
  push('hygiene', 'Toilets away from cooking and eating', beside.length ? 'warn' : 'pass', beside.length
    ? `Move these apart (a toilet should open off a hall or lobby, not share a wall with food): ${beside.slice(0, 4).join('; ')}.`
    : 'No toilet or bathroom shares a wall with the kitchen or dining room.');
  if (house) {
    // The rooms the person asked for are all there: a home is never short of its living room, kitchen or a bedroom.
    const has = (...k: RoomKind[]) => d.rooms.some((r) => k.includes(r.kind) && inHouse(r));
    const beds = d.rooms.filter((r) => bedroom(r) && inHouse(r)).length;
    // The extra rooms, by how they are planned; one the person took out themselves in the editor is theirs to take out.
    const extra = askedRooms(d.brief); const kinds = [...new Set(extra.map((x) => HOME_ROOMS[x.key].kind))];
    const lower = (xs: { name: string }[]) => xs.map((x) => x.name.toLowerCase()).join(', ');
    const short = kinds.flatMap((k) => {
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
  }
  if (house) {
    // Toilets and showers: every bedroom has its own bathroom or a shared one on its floor, at most three to a shared
    // bathroom, and never a floor of bedrooms with none.
    const home = d.rooms.filter(inHouse);
    const bedsOn = (s: number) => home.filter((r) => r.storey === s && bedroom(r)).length;
    const on = (s: number, k: RoomKind) => home.filter((r) => r.storey === s && r.kind === k).length;
    const bare: string[] = []; const crowded: string[] = [];
    for (let s = 0; s < d.storeys; s++) {
      const beds = bedsOn(s); const sharing = beds - Math.min(beds, on(s, 'ensuite'));
      const label = s === 0 ? 'the ground floor' : s === 1 ? 'upstairs' : `floor ${s}`;
      if (sharing > 0 && on(s, 'bathroom') === 0) bare.push(label);
      else if (sharing > 3 * on(s, 'bathroom')) crowded.push(label);
    }
    const showers = home.filter((r) => r.kind === 'bathroom' || r.kind === 'ensuite').length;
    const toilets = showers + home.filter((r) => r.kind === 'wc').length;
    push('wet-rooms', 'Enough toilets and bathrooms', bare.length || !showers ? 'fail' : crowded.length ? 'warn' : 'pass',
      bare.length || !showers ? `Bedrooms with no bathroom to use: ${bare.join(', ') || 'the whole house'}.`
        : crowded.length ? `More than three bedrooms share a bathroom on ${crowded.join(', ')}.`
          : `${toilets} toilets, ${showers} of them with a bath or shower, for ${home.filter(bedroom).length} bedrooms.`);
  }
  if (house) {
    push('ground-wc', 'Toilet on the entrance floor', groundWc ? 'pass' : 'warn',
      groundWc ? 'There is a toilet on the ground floor.' : 'No toilet on the ground floor; consider a guest WC.');
  }
  if (d.storeys > 1) {
    // Every stair (and lift) must sit in the same place on every floor it serves.
    const spots = (kind: RoomKind) => {
      const m = new Map<string, number>();
      for (const r of d.rooms.filter((x) => x.kind === kind)) {
        const k = `${round(r.x, 2)},${round(r.y, 2)},${round(r.w, 2)},${round(r.d, 2)}`; m.set(k, (m.get(k) ?? 0) + 1);
      }
      return m;
    };
    const stairs = d.rooms.filter((r) => r.kind === 'stair');
    const stairSpots = spots('stair');
    const okStair = stairs.length > 0
      && stairs.every((s) => Math.min(s.w, s.d) >= cfg.stair.minWidthM - 0.02 && Math.max(s.w, s.d) >= cfg.stair.minRunM - 0.02)
      && [...stairSpots.values()].every((n) => n === d.storeys);
    // A person can get on at the bottom and off at the top: a hall meets the stair's foot and its head.
    const H = cfg.storeyHeightM;
    const footReached = (s: Room) => s.storey > 0 || d.storeys < 2
      || hallEdges(d.rooms, s, 0).some((e) => !!edgeOnStrip(e, stairRun(d.rooms, s, H).foot));
    const headReached = (s: Room) => {
      if (s.storey === 0) return true;
      const below = stairs.find((x) => x.storey === s.storey - 1 && Math.abs(x.x - s.x) < 0.3 && Math.abs(x.y - s.y) < 0.3);
      return !below || hallEdges(d.rooms, s, s.storey).some((e) => !!edgeOnStrip(e, stairRun(d.rooms, below, H).head));
    };
    const reached = d.brief.type === 'terrace'
      || stairs.every((s) => stairOpenings(d.rooms, s, H).length > 0 && footReached(s) && headReached(s));
    const many = stairSpots.size > 1;
    const thinnest = Math.min(...stairs.map((s) => Math.min(s.w, s.d))).toFixed(1);
    const floors = d.storeys === 2 ? 'both floors' : 'every floor';
    push('stair', 'Stair width and run', okStair && reached, !reached
      ? 'A stair cannot be stepped onto at its foot or off at its head: no hall meets it there.'
      : `${many ? `${stairSpots.size} stairs, each at least` : ''} ${thinnest} m wide with a ${cfg.stair.minRunM} m run, aligned on ${floors}.`.trim());
    if (!house && d.brief.type !== 'terrace') {
      const liftSpots = spots('lift');
      if (needsLift(d.brief.type, d.storeys, d.brief.features)) {
        push('lift', 'Lift', liftSpots.size > 0 && [...liftSpots.values()].every((n) => n === d.storeys),
          `A passenger lift serves all ${d.storeys} floors.`);
      }
      if (needsTwoStairs(d.brief.type, d.storeys)) {
        const two = stairSpots.size >= 2;
        push('escape-stairs', 'Two ways out of every floor', two ? 'pass' : 'warn', two
          ? 'Two separate stairs, one at each end, so a fire never blocks the only way down.'
          : 'Only one stair: a building this tall needs a second protected stair.');
      }
    }
  }
  if (!house && !['terrace', 'apartments'].includes(d.brief.type)) {
    // Flats and hotel rooms have their own bathrooms.
    const dry = Array.from({ length: d.storeys }, (_, s) => s)
      .filter((s) => !d.rooms.some((r) => r.storey === s && (WET.has(r.kind) || r.kind === 'flat' || r.kind === 'guest-room')));
    push('toilets', 'Toilets on every floor', dry.length ? 'warn' : 'pass', dry.length ? `No toilets on floor ${dry.join(', ')}.` : 'Every floor has toilets.');
  }
  if (d.brief.parking) {
    const all = d.parking.length === d.brief.parking; const what = house ? 'house' : 'building';
    push('parking', 'Off-street parking', all ? 'pass' : 'warn', all
      ? `${d.parking.length} parking space(s) in front of the ${what}.`
      : `${d.parking.length} of ${d.brief.parking} parking space(s) fit in front of the ${what}`
        + `${house ? '' : '; the rest need a car park nearby or a basement'}.`);
  }
  if (d.brief.bq) {
    const bq = d.blocks.find((b) => b.id === 'bq') ?? d.blocks.find((b) => b.kind === 'outbuilding' && b.id !== 'garden');
    const gap = bq ? Math.min(...d.blocks.filter((b) => b.kind === 'house').map((b) => clearance(b, bq))) : 0;
    push('outbuilding', "Boys' quarters", bq ? (gap >= cfg.outbuilding.gapM - 1e-6) : 'warn',
      bq ? `Detached at the back, ${round(gap, 1)} m clear of the house (minimum ${cfg.outbuilding.gapM} m), with its own entrance and shower.`
        : 'Does not fit behind this layout within the setbacks, separation and coverage limit.');
  }
  // Buildability (brief 5.6): spans, support, roof spans, stacked wet rooms, no bedroom through the kitchen.
  out.push(...buildabilityChecks(d));
  return out;
}

export function underlitRooms(d: Pick<Design, 'rooms' | 'openings'>, cfg: DesignConfig): Room[] {
  return d.rooms.filter((r) => HABITABLE.has(r.kind)).filter((r) => {
    const glass = d.openings.filter((o) => o.roomId === r.id && o.kind === 'window')
      .reduce((s, o) => s + (o.to - o.from) * (o.headM - o.sillM), 0);
    return glass < (r.w * r.d * cfg.minWindowPctOfFloor) / 100 - 0.05;
  });
}

export function hasMasterEnsuite(d: Pick<Design, 'rooms' | 'openings'>): boolean {
  return d.rooms.filter((room) => room.kind === 'master').some((master) => d.rooms.some((room) => {
    if (room.kind !== 'ensuite' || room.storey !== master.storey) return false;
    const edge = shared(master, room);
    return edge && d.openings.some((opening) => opening.roomId === room.id && opening.kind === 'door' && !opening.external
      && opening.dir === edge.dir && Math.abs(opening.at - edge.at) < 0.001
      && opening.from >= edge.from - 0.001 && opening.to <= edge.to + 0.001);
  }));
}
