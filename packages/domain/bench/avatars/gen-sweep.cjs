// Kọ́léNest — full sweep test list.
// Steps every choice from smallest to largest (one factor at a time), then tests every pair of
// choices at low / middle / high together (pairwise). Each combination is run with 20 seeds.
// A run passes only if it returns at least 3 genuinely different options that pass the rule and
// buildability checks, or an explained fallback-ladder result when the brief truly cannot fit.
//
// Usage:
//   node gen-sweep.js --summary            how many combinations and runs
//   node gen-sweep.js > sweep.jsonl        one brief per line (each line has is_test: true)
//   node gen-sweep.js --sample 200 --seeds 3 > quick.jsonl   small sample for every code change

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i === -1 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const SEEDS = parseInt(flag('--seeds', '20'), 10);
const SAMPLE = flag('--sample', null);

// Every choice on the Build form, smallest to largest. Ranges marked "no small cap" must not be capped low in the app.
const FACTORS = {
  type: ['bungalow', 'duplex', 'terrace', 'apartments', 'shops', 'office', 'mixed-use', 'warehouse', 'hotel', 'event-hall', 'school', 'clinic', 'worship'],
  who_for: ['family', 'tenants', 'both', 'exploring'],
  bedrooms: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  storeys: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  plot: ['30x60ft', '50x100ft', '60x120ft', '100x100ft', '30x40m', '25x100ft-narrow', '2acres', '5acres', '10acres', 'unknown'],
  size_m2: [60, 120, 250, 300, 400, 700, 1000, 1500],
  parking: [0, 1, 2, 4, 8, 15, 30, 60, 100, 150],                 // no small cap
  parking_position: ['front', 'side', 'back', 'under-building', 'parking-court', 'let-kolenest-decide'],
  kitchen: ['open-to-living-dining', 'all-one-room', 'own-walls'],
  look: ['simple-welcoming', 'modern-clean', 'tropical-open', 'grand-striking', 'choose-for-me'],
  placement: ['let-kolenest-place-it', 'region-whole-plot', 'region-centre', 'region-far-corner', 'region-narrow-strip', 'region-irregular'],
  shared_bathrooms: [0, 1, 2, 3, 4],
  family_lounge: [0, 1, 2, 3], visitors_lounge: [0, 1, 2], childrens_playroom: [0, 1, 2], home_office: [0, 1, 2],
  home_library: [0, 1], workshop: [0, 1], gaming_room: [0, 1], home_cinema: [0, 1], gym: [0, 1], prayer_room: [0, 1],
  store_room: [0, 1, 2], pantry: [0, 1], laundry: [0, 1, 2],
  toilet_every_bedroom: [false, true], ensuite_master: [false, true], guest_toilet: [false, true], boys_quarters: [false, true],
  lift: [false, true],
  resize_after_pick_m2: [null, -50, 50, 150]                       // keep the chosen layout, change its size
};

// The middle brief every one-factor step starts from.
const BASE = {
  type: 'duplex', who_for: 'family', bedrooms: 4, storeys: 2, plot: '50x100ft', size_m2: 300, parking: 2,
  parking_position: 'let-kolenest-decide', kitchen: 'open-to-living-dining', look: 'choose-for-me', placement: 'let-kolenest-place-it',
  shared_bathrooms: 1, family_lounge: 1, visitors_lounge: 0, childrens_playroom: 0, home_office: 0, home_library: 0, workshop: 0,
  gaming_room: 0, home_cinema: 0, gym: 0, prayer_room: 0, store_room: 1, pantry: 0, laundry: 0,
  toilet_every_bedroom: true, ensuite_master: true, guest_toilet: true, boys_quarters: false, lift: false, resize_after_pick_m2: null
};

// Pairs are tested at low / middle / high of each of these key choices.
const PAIR_KEYS = ['type', 'who_for', 'bedrooms', 'storeys', 'plot', 'size_m2', 'parking', 'parking_position', 'placement', 'look', 'family_lounge', 'boys_quarters', 'lift'];
const lmh = v => v.length <= 3 ? v : [v[0], v[Math.floor((v.length - 1) / 2)], v[v.length - 1]];

const combos = [];
const seen = new Set();
const add = (brief, kind) => {
  const key = JSON.stringify(brief);
  if (seen.has(key)) return;
  seen.add(key);
  combos.push({ kind, brief });
};

add({ ...BASE }, 'base');
for (const [k, values] of Object.entries(FACTORS)) for (const v of values) add({ ...BASE, [k]: v }, 'one-factor:' + k);
for (let i = 0; i < PAIR_KEYS.length; i++) for (let j = i + 1; j < PAIR_KEYS.length; j++) {
  const a = PAIR_KEYS[i], b = PAIR_KEYS[j];
  for (const va of lmh(FACTORS[a])) for (const vb of lmh(FACTORS[b])) add({ ...BASE, [a]: va, [b]: vb }, `pair:${a}+${b}`);
}
// Extended-family and estate extremes, always included.
add({ ...BASE, bedrooms: 14, storeys: 3, plot: '100x100ft', size_m2: 1400, family_lounge: 3, visitors_lounge: 2, childrens_playroom: 2, boys_quarters: true, parking: 15, lift: true }, 'extreme:extended-family');
add({ ...BASE, bedrooms: 10, storeys: 2, plot: '10acres', size_m2: 1500, placement: 'region-far-corner', parking: 30, parking_position: 'parking-court' }, 'extreme:estate');
add({ ...BASE, bedrooms: 14, storeys: 1, plot: '30x60ft', size_m2: 250 }, 'extreme:cannot-fit-expect-fallback');

let list = combos;
if (SAMPLE) { // deterministic sample spread across the list
  const n = parseInt(SAMPLE, 10), step = list.length / n;
  list = Array.from({ length: Math.min(n, list.length) }, (_, i) => list[Math.floor(i * step)]);
}

if (args.includes('--summary')) {
  const kinds = {};
  list.forEach(c => { const k = c.kind.split(':')[0]; kinds[k] = (kinds[k] || 0) + 1; });
  console.log(`combinations: ${list.length}`, kinds);
  console.log(`seeds each: ${SEEDS}  →  runs: ${list.length * SEEDS}`);
  console.log('pass rule: ≥3 genuinely different options passing rule + buildability checks, or an explained fallback');
} else {
  list.forEach((c, i) => {
    for (let s = 1; s <= SEEDS; s++) process.stdout.write(JSON.stringify({ id: `sweep-${i + 1}-s${s}`, is_test: true, seed: s, kind: c.kind, brief: c.brief }) + '\n');
  });
}
