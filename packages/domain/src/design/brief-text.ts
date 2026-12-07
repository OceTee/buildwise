/** Reading a brief from plain words (no AI needed). */

import { BUILDING_TYPES, type BuildingType, type FeatureKey } from '../building';
import { cleanCounts, type HomeRoomKey, type RoomCounts } from '../home-rooms';
import { parsePlotSize } from './brief';
import type { DesignBrief, Plot, RoofFinish, RoofKind } from './types';

/** Extra rooms in a person's own words, beyond those read as features of any building. */
const HOME_WORDS: [FeatureKey, RegExp][] = [
  ['studio', /(?:podcast|content|recording|photo|youtube|music) (?:studio|room)/], ['workshop', /workshop|craft room|sewing room|hobby room/],
  ['playroom', /play ?room|kids'? room/], ['visitors-lounge', /ante ?-?room|visitors'? ?(?:lounge|parlou?r|sitting room)/], ['pantry', /pantry/],
  ['meeting', /(?:client )?meeting room/],
];
const DROP_WORDS = "(?:remove|drop|delete|take out|lose|skip|no|without|don'?t (?:need|want)|do not (?:need|want)|not (?:need|want))";
const COUNT_WORDS: [HomeRoomKey, string][] = [
  ['study', 'studies|study rooms?|home offices|offices'], ['store', 'stores|store ?rooms'], ['studio', 'studios'], ['workshop', 'workshops'],
  ['family-lounge', 'family lounges|lounges'],
];

export type BuildIntent = 'build_home' | 'other_project' | 'shopping' | 'unclear';
export interface BriefReading { intent: BuildIntent; plot: Plot | null; brief: Partial<DesignBrief> }

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, twenty: 20,
};
const NUM = `(\\d+|${Object.keys(NUMBER_WORDS).join('|')})`;

/** "All ensuite", "every room with its own toilet", "one bathroom per room": a bathroom for each bedroom. */
const EVERY_ROOM_ENSUITE = [
  /\b(?:all|every|each)(?: the| of the)?(?: (?:bed)?rooms?)?(?: (?:is|are|be|to be|should be|must be|being|get|gets|has|have|having|with))?(?: (?:its|their|his|her) own)? (?:en-?suites?|en suite)\b/,
  /\ben-?suites? (?:all through|throughout|for (?:all|every|each))\b/,
  /\b(?:all|every|each) (?:bed)?rooms? (?:with|has|have|having|get|gets|to have|should have|must have)(?: (?:its|their|an?|his|her))?(?: own)? (?:toilets?|bathrooms?|baths?)\b/,
  /\b(?:one|1|a) (?:toilet|bathroom|bath)s? (?:per|for each|for every|in each|in every) (?:bed)?rooms?\b/,
];
/** Bathrooms to share, or only the master ensuite. */
const SHARED_BATHROOMS = [
  /\bshar(?:e|ed|ing) (?:an? |one |the |\d )?(?:bath ?rooms?|toilets?|baths?)\b/,
  /\bonly (?:the )?(?:master|main)(?: bed ?room)? (?:is |to be |should be )?(?:an? )?(?:en-?suite|self[- ]contained)\b/,
  /\b(?:en-?suite|toilet|bath ?room) (?:for|in) (?:the )?(?:master|main)(?: bed ?room)? only\b/,
];
/** A kitchen behind its own walls. */
const CLOSED_KITCHEN = [
  /\b(?:closed|enclosed|separate|walled)(?:[- ]off)? kitchen\b/,
  /\bkitchen (?:closed off|behind (?:its own )?walls?|separate(?:d)? from|with (?:its own )?(?:walls?|door))/,
];

/** Building types recognised in plain words, most specific first. */
const TYPE_WORDS: [BuildingType, RegExp][] = [
  ['mixed-use', /\b(mixed[- ]use|shops? (?:below|downstairs|on the ground floor)|(?:flats|apartments|offices) (?:above|upstairs|on top of) (?:the )?shops)\b/],
  ['hotel', /\b(hotel|guest ?house|motel|hostel|lodge|inn|short[- ]let)\b/],
  ['event-hall', /\b(event (?:centre|center|hall)|events? centre|wedding hall|banquet hall|multi-?purpose hall|town hall)\b/],
  ['worship', /\b(church|mosque|chapel|cathedral|parish|place of worship|worship centre)\b/],
  ['school', /\b(school|college|nursery|creche|crèche|academy|classrooms?)\b/],
  ['clinic', /\b(clinic|hospital|health ?cent(?:re|er)|maternity|medical cent(?:re|er))\b/],
  ['warehouse', /\b(warehouse|factory|depot|storage facility|cold room|godown)\b/],
  ['office', /\b(office (?:block|building|complex|space|tower)|offices|head ?office|corporate (?:hq|headquarters))\b/],
  ['shops', /\b(plaza|shopping (?:complex|centre|center|mall)|shops|lock[- ]?up shops?|mall|stalls)\b/],
  ['terrace', /\b(terraced? (?:houses?|duplex(?:es)?|bungalows?)|townhouses?|town houses?|row houses?)\b/],
  ['apartments', /\b(block of (?:flats|apartments)|apartment (?:block|building|complex)|blocks? of \d+ flats|\d+ flats|apartments|\d+ units)\b/],
];

/** What the units of each type are called, and whether a total is shared between floors. */
const UNIT_WORDS: Partial<Record<BuildingType, [string, boolean]>> = {
  hotel: ['(?:guest )?rooms?|keys|suites', true], apartments: ['flats|apartments|units', true], shops: ['shops|stores|lock[- ]?ups|stalls', true],
  'mixed-use': ['shops|stores|lock[- ]?ups', false], school: ['classrooms?', true], clinic: ['consulting rooms?|wards?', false],
  office: ['office suites|suites', true], terrace: ['(?:terraced? )?(?:houses|homes|units|townhouses|duplexes)', false],
  'event-hall': ['seats?|seater|people|guests|worshippers|capacity', false], worship: ['seats?|seater|people|guests|worshippers|capacity', false],
  warehouse: ['m2|m²|sqm|square met(?:re|er)s', false],
};
const FEATURE_WORDS: [FeatureKey, RegExp][] = [
  ['gym', /\b(gym|fitness)\b/], ['cinema', /\b(cinema|movie room|theatre room|theater room)\b/],
  ['gaming', /\b(gaming|game room|games room|playstation)\b/], ['laundry', /\blaundry\b/], ['prayer', /\bprayer room\b/],
  ['family-lounge', /\bfamily (?:lounge|room)\b/], ['lift', /\b(lift|elevator)\b/], ['conference', /\b(conference|boardroom)\b/],
  ['restaurant', /\b(restaurant|bar and restaurant)\b/], ['canteen', /\b(canteen|cafeteria)\b/], ['library', /\blibrary\b/],
  ['lab', /\b(lab|labs|laboratory)\b/], ['pharmacy', /\bpharmacy\b/], ['upper-offices', /\boffices (?:above|upstairs)\b/],
];

/** A rule-based reading of what someone typed (no AI, or as a cross-check): it fills only what the words clearly say. */
export function readBriefText(text: string): BriefReading {
  const t = ` ${text.toLowerCase().replace(/[‐–—]/g, '-')} `;
  const brief: Partial<DesignBrief> = {};
  const has = (re: RegExp) => re.test(t);
  /** The value of the first row whose words appear. */
  const firstOf = <T>(rows: [RegExp, T][]) => rows.find(([re]) => has(re))?.[1];
  const without = (what: string) => has(new RegExp(`\\b${DROP_WORDS} (?:the |a |an )?(?:${what})\\b`));
  const num = (s: string) => NUMBER_WORDS[s] ?? Number(s);
  const beds = t.match(/(\d|one|two|three|four|five|six)\s*-?\s*(?:bed(?:room)?s?|br)\b/);
  if (beds) brief.bedrooms = num(beds[1]!);
  const everyRoom = EVERY_ROOM_ENSUITE.some(has);
  if (everyRoom) { brief.allEnsuite = true; brief.ensuite = true; }
  const noWc = has(/\b(?:no|without|remove|drop|don'?t (?:need|want))(?: the| an?)? (?:guest|visitors?'?s?) (?:toilet|wc)\b/);
  if (noWc) brief.guestWc = false;
  else if (has(/\b(?:guest|visitors?'?s?|down ?stairs?) (?:toilet|wc|convenience|cloakroom)\b|\btoilet (?:for (?:guests?|visitors?)|down ?stairs)\b/)) {
    brief.guestWc = true;
  }
  // "5 toilets" counts them all: the ensuites and the guest toilet first, the rest shared.
  const baths = t.match(/(\d|one|two|three|four)\s*-?\s*bath(?:room)?s?\b(?! (?:per|for each|for every|in each|in every))/);
  const toilets = t.match(/(\d|one|two|three|four|five|six)\s*-?\s*(?:toilets?|wcs?)\b(?! (?:per|for each|for every|in each|in every|down|up))/);
  // Fewer bathrooms than bedrooms, or bathrooms to share, says that not every bedroom has its own.
  if (baths && !everyRoom) {
    const n = num(baths[1]!);
    if (brief.bedrooms && n >= brief.bedrooms) { brief.allEnsuite = true; brief.ensuite = true; }
    else { brief.bathrooms = n; if (brief.bedrooms) brief.allEnsuite = false; }
  } else if (toilets && !everyRoom) {
    const n = num(toilets[1]!); const rooms = brief.bedrooms ?? 3;
    if (n > rooms) { brief.allEnsuite = true; brief.ensuite = true; brief.guestWc = true; }
    else { brief.bathrooms = Math.max(1, Math.min(4, n - 1 - (noWc ? 0 : 1))); brief.allEnsuite = false; }
  }
  const type = TYPE_WORDS.find(([, re]) => has(re))?.[0];
  if (type) brief.type = type;
  // Storeys: "4-storey", "four floors", or the Nigerian "G+3" (ground plus three = four storeys).
  const gplus = t.match(/\bg\s*\+\s*(\d{1,2})\b/);
  const floors = t.match(new RegExp(`\\b${NUM}[- ]?(?:stor(?:e)?y|stories|storeys|floors?|levels?)\\b`));
  if (gplus) brief.storeys = Math.min(10, num(gplus[1]!) + 1);
  else if (floors && num(floors[1]!) >= 1 && num(floors[1]!) <= 10) brief.storeys = num(floors[1]!);
  else if (has(/\b(duplex|storey building|upstairs)\b/)) brief.storeys = 2;
  else if (has(/\b(bungalow|single[- ]stor(?:e)?y)\b/)) brief.storeys = 1;
  if (!type && has(/\bbungalow\b/)) brief.type = 'bungalow';
  if (!type && has(/\bduplex\b/)) brief.type = 'duplex';
  // How big: rooms, flats, shops, classrooms, seats or floor area, as the type counts it.
  const count = (re: string) => { const m = t.match(new RegExp(`\\b${NUM}\\s*-?\\s*(?:${re})\\b`)); return m ? num(m[1]!) : undefined; };
  const [words, shared] = (type && UNIT_WORDS[type]) || [];
  let units = words === undefined ? undefined : count(words);
  if (shared && units !== undefined) units = Math.ceil(units / Math.max(1, brief.storeys ?? BUILDING_TYPES[type ?? 'bungalow'].storeys.default));
  const capacity = t.match(/capacity (?:of )?(\d+)/);
  if (units === undefined && capacity && (type === 'event-hall' || type === 'worship')) units = Number(capacity[1]);
  if (units !== undefined && units > 0) brief.units = units;
  const found = FEATURE_WORDS.filter(([, re]) => has(re)).map(([f]) => f);
  const dropped = (what: string) => has(new RegExp(`\\b${DROP_WORDS} (?:the |a |an |any )?(?:${what})`));
  for (const [k, re] of HOME_WORDS) if (has(re) && !dropped(re.source)) found.push(k);
  if (found.length) brief.features = [...new Set(found)];
  // "Two studies", "3 home offices": how many, when more than one.
  const counts: RoomCounts = {};
  for (const [k, words] of COUNT_WORDS) { const n = count(words) ?? 0; if (n > 1) counts[k] = n; }
  if (Object.keys(counts).length) brief.counts = cleanCounts(counts);
  if (counts.store || has(/\bstore ?rooms?\b/)) brief.store = true;
  if (has(/\bopen[- ]plan\b/)) brief.kitchen = 'open';
  else if (CLOSED_KITCHEN.some(has)) { brief.kitchen = 'closed'; brief.kitchenWalls = true; }
  // "Remove the study", "no study", "we don't need a study" take it out; otherwise naming it asks for one.
  if (without('study|home office')) brief.study = false;
  else if (has(/\b(study|studies|home offices?)\b/) || (!type && has(/\boffice\b/))) brief.study = true;
  if (SHARED_BATHROOMS.some(has) && !everyRoom) brief.allEnsuite = false;
  if (has(/\b(no|without) (an? )?ensuite\b/)) { brief.ensuite = false; brief.allEnsuite = false; }
  else if (has(/\b(ensuite|en-suite|master bath)\b/)) brief.ensuite = true;
  if (without("bq|boys'? ?quarters?|staff quarters?")) brief.bq = false;
  else if (has(/\b(bq|boys'? ?quarters?|staff quarters?|servants'? quarters?|domestic quarters?)\b/)) brief.bq = true;
  const roof = firstOf<RoofKind>([
    [/\b(parapet|concealed|hidden) roof\b/, 'hidden'], [/\bflat roof\b/, 'flat'], [/\bdutch gable\b/, 'dutch'], [/\bmansard\b/, 'mansard'],
    [/\bbutterfly\b/, 'butterfly'], [/\b(shed|skillion|mono[- ]?pitch(ed)?|lean[- ]to) roof\b/, 'shed'], [/\bgable\b/, 'gable'], [/\bhip(ped)? roof\b/, 'hip'],
  ]);
  if (roof) brief.roof = roof;
  const finish = firstOf<RoofFinish>([
    [/\bstone[- ]coated\b/, 'stone-coated'], [/\b(concrete|clay) (roof )?tiles?\b/, 'concrete-tile'], [/\bstanding[- ]seam\b/, 'standing-seam'],
    [/\b(long[- ]?span|aluminium|aluminum) (roof|roofing|sheets?)\b/, 'aluminium'],
  ]);
  if (finish) brief.roofFinish = finish;
  const cars = t.match(/(\d|one|two)\s*-?\s*(?:car|parking)/);
  if (cars) brief.parking = num(cars[1]!);
  else if (has(/\b(garage|parking|car port|carport)\b/)) brief.parking = 1;
  const style = firstOf<DesignBrief['style']>([
    [/\b(modern|contemporary|minimalist)\b/, 'modern'], [/\b(classic|traditional|colonial)\b/, 'classic'], [/\b(tropical|veranda|verandah|breezy)\b/, 'tropical'],
  ]);
  if (style) brief.style = style;
  const plot = parsePlotSize(t);
  const building = has(/\b(build|house|home|bungalow|duplex|bedroom|bed\b|flat|apartment|storey)/)
    || brief.bedrooms !== undefined || !!type;
  const shopping = has(/\b(buy|shop|shopping|price|prices|cost of|where can i get|supplier|order)\b/);
  const other = has(/\b(fence|fencing|shop front|renovat|extension|borehole|swimming pool)\b/);
  const intent: BuildIntent = building && !shopping ? 'build_home'
    : other ? 'other_project' : shopping ? 'shopping' : plot ? 'build_home' : 'unclear';
  return { intent, plot, brief };
}
