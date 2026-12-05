// Kọ́léNest — nightly avatar brief generator.
// Makes test briefs that match the real Build form (steps 1–4).
// Every brief is marked is_test: true. Keep these out of real stats and public pages.
//
// Usage:  node gen-briefs.js [count] [seed] > briefs.json
//   count  how many briefs (default 200)
//   seed   any number; the same seed always gives the same briefs (default: today's date)

const fs = require("fs");
const path = require("path");

const spec = JSON.parse(fs.readFileSync(path.join(__dirname, "avatars.json"), "utf8"));
const count = parseInt(process.argv[2] || "200", 10);
const seed = parseInt(process.argv[3] || new Date().toISOString().slice(0, 10).replace(/-/g, ""), 10);

// Small seeded random number generator, so a night's run can be repeated exactly.
let s = seed >>> 0;
const rand = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const between = ([lo, hi]) => lo + Math.floor(rand() * (hi - lo + 1));
const chance = (p) => rand() < p;

const HOMES = new Set(spec.form.types.homes);
const presetByLabel = Object.fromEntries([...spec.form.plot_presets, ...(spec.form.large_plots || [])].map((p) => [p.label, p]));

function plotFor(avatar) {
  // About 1 in 5 briefs use a custom size near one of the avatar's presets.
  const pool = avatar.large_plots && chance(0.4) ? avatar.large_plots : avatar.plots;
  const base = presetByLabel[pick(pool)];
  if (chance(0.2)) {
    const f = 0.8 + rand() * 0.4;
    return { w: Math.round(base.w * f), d: Math.round(base.d * f), unit: base.unit, preset: null };
  }
  return { w: base.w, d: base.d, unit: base.unit, preset: base.label };
}

function makeBrief(i) {
  const a = pick(spec.avatars);
  const type = pick(a.types);
  const storeyRange = a.storeys || spec.form.storeys[type];
  const placeRoll = rand();

  const brief = {
    id: `avatar-${seed}-${String(i).padStart(4, "0")}`,
    is_test: true,
    avatar: a.id,
    step1_what: {
      type,
      who_for: pick(a.who_for),
      sentence: chance(0.35) ? pick(a.says) : ""
    },
    step2_where: {
      plot: plotFor(a),
      // ~15% leave location blank, ~85% give a Nigerian town.
      place: placeRoll < 0.15 ? null : { ...pick(spec.places), country: "Nigeria" }
    },
    step3_make_it_yours: {
      storeys: Math.max(spec.form.storeys[type][0], Math.min(spec.form.storeys[type][1], between(storeyRange))),
      look: pick(a.look),
      priorities: (a.priorities || []).filter(() => chance(0.6)),
      budget_naira: a.budget_naira_m && chance(0.5) ? between(a.budget_naira_m) * 1e6 : null,
      reference_picture: chance(0.1) ? "a house photo the customer likes" : null
    },
    step4_place_it: pick(["suggested-size", "let-kolenest-place-it", "custom"])
  };
  if (brief.step4_place_it === "custom") {
    // Custom box given as shares of the buildable area, so it fits any plot size.
    const w = +(0.45 + rand() * 0.5).toFixed(2), d = +(0.45 + rand() * 0.5).toFixed(2);
    brief.step4_place_it = { custom_share: { w, d, left: +((1 - w) * rand()).toFixed(2), street: +((1 - d) * rand()).toFixed(2) } };
  }

  const s3 = brief.step3_make_it_yours;
  // Budget and finish (optional section): finish level when the budget is given or by chance.
  if (s3.budget_naira || chance(0.3)) s3.finish = pick(spec.form.budget_finish.finish);
  // Other building types: their units counter and extra features, as on the form (form.type_fields).
  const tf = spec.form.type_fields && spec.form.type_fields[type];
  if (tf) {
    if (tf.units) { const u = tf.units; s3.units = chance(0.4) ? u.default : Math.min(u.max, u.min + Math.round(((u.max - u.min) * rand()) / u.step) * u.step); }
    if (tf.features.length) s3.features = tf.features.filter((f) => tf.default_features.includes(f) ? chance(0.8) : chance(0.35));
  }
  if (HOMES.has(type) && a.bedrooms) {
    s3.bedrooms = between(a.bedrooms);
    if (a.shared_bathrooms) s3.shared_bathrooms = between(a.shared_bathrooms);
    if (a.kitchen) s3.kitchen = pick(a.kitchen);
    s3.ticks = Object.fromEntries(Object.entries(a.ticks || {}).map(([k, p]) => [k, chance(p)]));
    s3.rooms = Object.fromEntries(Object.entries(a.rooms || {}).map(([k, r]) => [k, between(r)]));
    s3.extras = Object.entries(a.extras || {}).filter(([, p]) => chance(p)).map(([k]) => k);
  }
  if (a.parking) { s3.parking = between(a.parking); s3.parking_position = pick(spec.form.parking_positions); }
  if (a.size_m2) { const lo = between(a.size_m2); s3.size_m2 = [lo, Math.round(lo * (1 + rand() * 0.3))]; }
  if (a.region) brief.step4_place_it = { region: a.region };

  // Deliberately awkward briefs, to find where the engine breaks.
  if (chance(spec.awkward_cases._share)) {
    const c = pick(spec.awkward_cases.cases);
    brief.awkward = c.id;
    const ch = c.change;
    if (ch.plot === "unknown") brief.step2_where.plot = "unknown";
    else if (ch.plot) brief.step2_where.plot = { ...ch.plot, preset: null };
    if (ch.plot_label) { const p = presetByLabel[ch.plot_label]; brief.step2_where.plot = { w: p.w, d: p.d, unit: p.unit, preset: p.label }; }
    if (ch.type) brief.step1_what.type = ch.type;
    if (ch.bedrooms) s3.bedrooms = ch.bedrooms;
    if (ch.storeys) s3.storeys = ch.storeys;
    if (ch.kitchen) s3.kitchen = ch.kitchen;
    if (ch.budget_naira_m) s3.budget_naira = ch.budget_naira_m * 1e6;
    if ("place" in ch) brief.step2_where.place = ch.place;
    if (ch.placement) brief.step4_place_it = { custom: ch.placement };
    if (ch.parking) s3.parking = ch.parking;
    if (ch.region) brief.step4_place_it = { region: ch.region };
    if (ch.size_m2) s3.size_m2 = ch.size_m2;
    if (ch.then_resize_to) brief.then_resize_to_m2 = ch.then_resize_to;
    if (c.says) brief.step1_what.sentence = c.says;
    if (ch.sentence_only) { brief.step3_make_it_yours = { look: "choose-for-me" }; brief.step4_place_it = "let-kolenest-place-it"; }
  }
  return brief;
}

const briefs = Array.from({ length: count }, (_, i) => makeBrief(i + 1));
process.stdout.write(JSON.stringify({ seed, count, is_test: true, briefs }, null, 2));
