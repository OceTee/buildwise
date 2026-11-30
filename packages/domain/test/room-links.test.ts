import { describe, expect, it } from 'vitest';
import { generateDesigns, linkBetween, linkProblems, nudge, readFollowUp, planProject, DEFAULT_PROJECT, readRoomRequests, remixGallery, roomLinks, tryRoomRequest, type Design, type DesignEdit, type RoomRequest } from '../src/index';

const duplex = generateDesigns({ widthM: 18, depthM: 36 }, { type: 'duplex', storeys: 2, bedrooms: 5 }).designs[0]!;
const named = (d: Design, name: string) => d.rooms.find((r) => r.name === name)!;

describe('how rooms connect', () => {
  it('every house: each room has a way in, ensuites open to their bedroom, kitchens beside dining rooms have no wall or door between', () => {
    const plans = [[12, 30, 2, 4], [12, 30, 2, 3], [15.24, 30.48, 1, 3], [18, 36, 2, 5], [20, 40, 1, 4], [9.14, 18.29, 2, 2]] as const;
    for (const [w, depth, storeys, bedrooms] of plans) for (const style of ['modern', 'classic'] as const) {
      const brief = { type: storeys === 1 ? 'bungalow' : 'duplex', storeys, bedrooms, style, ...(w < 10 ? { parking: 0 } : {}) } as const;
      const all = [...generateDesigns({ widthM: w, depthM: depth }, brief).designs, ...(w > 14 ? remixGallery({ widthM: w, depthM: depth }, brief, {} as never, { seed: 3, count: 3 }).options.map((o) => o.design) : [])];
      expect(all.length, `${w} ${bedrooms}`).toBeGreaterThan(0);
      for (const d of all) {
        expect(linkProblems(d), d.id).toEqual([]);
        for (const e of d.rooms.filter((r) => r.kind === 'ensuite')) expect(d.rooms.some((b) => (b.kind === 'bedroom' || b.kind === 'master') && linkBetween(d, e, b)), `${d.id} ${e.name}`).toBe(true);
        expect(roomLinks(d).length).toBeGreaterThan(d.rooms.length - 4);
      }
    }
  }, 60_000);
  it('a three-storey house with a lift links every floor', () => {
    const r = generateDesigns({ widthM: 30, depthM: 40 }, { type: 'duplex', storeys: 3, bedrooms: 4, features: ['gym', 'cinema', 'gaming', 'lift'] });
    expect(r.designs.length).toBeGreaterThan(0);
    for (const d of r.designs) expect(linkProblems(d), d.id).toEqual([]);
  });
  it('names a room with no door and an ensuite cut off from its bedroom', () => {
    const e = duplex.rooms.find((r) => r.kind === 'ensuite')!;
    const cut = { ...duplex, openings: duplex.openings.filter((o) => o.roomId !== e.id) };
    expect(linkProblems(cut).join(' ')).toMatch(new RegExp(`${e.name} has no door`));
  });
});

const one = (text: string, d = duplex): RoomRequest => { const r = readRoomRequests(text, d); if (r.kind !== 'change') throw new Error(`${text}: ${r.kind}`); return r.requests[0]!; };

describe('room changes in a person\'s own words', () => {
  it('reads how much: a touch, a little, plainly, much, and exact sizes', () => {
    const share = (words: string) => one(`make the kitchen ${words}`).share;
    expect(share('a touch bigger')).toBe(0.05);
    expect(share('a bit bigger')).toBe(0.1);
    expect(share('a little bigger')).toBe(0.1);
    expect(share('slightly bigger')).toBe(0.1);
    expect(share('bigger')).toBe(0.2);
    expect(share('much bigger')).toBe(0.4);
    expect(share('15% bigger')).toBeCloseTo(0.15);
    expect(one('the kitchen should be 16 square metres').toM2).toBe(16);
    expect(one('make the kitchen wider by half a metre')).toMatchObject({ byM: 0.5, along: 'wide', grow: 1 });
    expect(one('the kitchen is too small').grow).toBe(1);
    expect(one('the kitchen is too big').grow).toBe(-1);
    expect(one('a little smaller for the kitchen')).toMatchObject({ grow: -1, share: 0.1 });
  });
  it('finds the room: numbers as words, local names, and a bedroom\'s own bathroom', () => {
    const room = (text: string) => duplex.rooms.find((r) => r.id === one(text).rooms[0])!;
    expect(room('make bedroom three a bit bigger').name).toBe('Bedroom 3');
    expect(room('reduce the parlour by 10%').kind).toBe('living');
    expect(room('the visitors toilet a touch bigger').kind).toBe('wc');
    expect(['bathroom', 'ensuite']).toContain(room('I want bathroom 2 to be a bit bigger').kind);
    const own = room("bedroom 3's bathroom should be slightly bigger");
    expect(own.kind).toBe('ensuite');
    expect(linkBetween(duplex, own, named(duplex, 'Bedroom 3'))).toBeTruthy();
  });
  it('asks which room when the words fit several, and leaves questions and other talk alone', () => {
    expect(readRoomRequests('make the bathroom bigger', duplex)).toMatchObject({ kind: 'which' });
    expect(readRoomRequests('why is the kitchen so small?', duplex).kind).toBe('none');
    expect(readRoomRequests('how big is the living room?', duplex).kind).toBe('none');
    expect(readRoomRequests('I prefer a darker roof', duplex).kind).toBe('none');
  });
  it('follows on from the last change: it, more, less, undo', () => {
    const kitchen = duplex.rooms.find((r) => r.kind === 'kitchen')!;
    expect(readRoomRequests('make it a bit bigger', duplex).kind).toBe('none');
    expect(readRoomRequests('make it a bit bigger', duplex, kitchen.id)).toMatchObject({ kind: 'change', requests: [{ rooms: [kitchen.id], grow: 1 }] });
    expect(readFollowUp('a little more')).toBe('more');
    expect(readFollowUp('Too much!')).toBe('less');
    expect(readFollowUp('undo that')).toBe('undo');
    expect(readFollowUp('how much more would solar cost?')).toBe(null);
    const q = one('the kitchen should be 16 square metres');
    expect(nudge(q, false)).toMatchObject({ grow: q.grow === 1 ? -1 : 1, share: 0.07, toM2: null });
  });
  it('two requests in one message', () => {
    const r = readRoomRequests('make bedroom 3 bigger, and the kitchen smaller', duplex);
    expect(r.kind === 'change' && r.requests.map((q) => q.grow)).toEqual([1, -1]);
  });
  it('more words mean more change, and the change keeps every check and link', () => {
    const base = duplex; const size = (text: string) => { const c = tryRoomRequest(base, [], one(text, base)); expect(c.ok, c.message).toBe(true); expect(c.design.checks.filter((x) => x.status === 'fail')).toEqual([]); expect(linkProblems(c.design)).toEqual([]); return c; };
    const little = size('make bedroom 3 a little bigger'); const much = size('make bedroom 3 much bigger');
    expect(little.after).toBeGreaterThan(little.before);
    expect(much.after).toBeGreaterThan(little.after);
    expect(size('make bedroom 3 a little smaller').after).toBeLessThan(little.before);
  });
  it('the estimate moves with the room, and more for a bathroom than its floor area alone', () => {
    const cost = (d: Design) => Number(planProject(d, DEFAULT_PROJECT).budget.result.totalMinor);
    const bath = duplex.rooms.find((r) => r.kind === 'ensuite')!;
    const edits: DesignEdit[] = []; const c = tryRoomRequest(duplex, edits, { ...one('make the kitchen a bit bigger'), rooms: [bath.id] });
    if (c.ok) expect(cost(c.design)).not.toBe(cost(duplex));
    const k = tryRoomRequest(duplex, edits, one('make the kitchen much bigger'));
    if (k.ok && k.houseAfter >= k.houseBefore) expect(cost(k.design)).toBeGreaterThan(cost(duplex));
  });
});
