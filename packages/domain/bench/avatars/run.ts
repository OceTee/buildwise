/**
 * The avatar runner (PROMPT.md, Phase 2): test briefs from `gen-briefs.cjs` (or the sweep, `gen-sweep.cjs`) put through
 * the same design function the Build form uses (`remixGallery`, as the wizard's worker calls it), and scored.
 *
 *   pnpm avatars [count] [seed]            avatar briefs (default 300, today's date)
 *   pnpm avatars --sweep [sample] [seeds]  the full sweep, or a sample of it
 *
 * Every brief and result is test data: nothing is written to the database or to any stats; results go to
 * `bench/avatars/out/` (not committed) and a summary to standard output.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COMMON_PLOTS, LIBRARY_PATTERNS, STARTING_BRIEF, accessProblems, askFor, buildingLines, distinctDesigns, doorBetween, ideaOf, institutionalProblems,
  designPage, genuinelyDifferent, isHouse, layoutDna, layoutFamily, normaliseBrief, readBriefText, recipeFromKey, remixGallery, walkThrough, type Design, type DesignBrief, type HomeRoomKey, type Plot, type Preferences,
} from '../../src/index';
import {
  DEFAULT_DESIGN_CONFIG, DEFAULT_PROJECT, billOfMaterials, conceptMetrics, engineeringPlans, furnishFloor, linkProblems, physicalScene, planLandscape, planProject, roofPlanes,
  roofRunoff, solidsFor, structurePlan, sunHours, worldFor,
} from '../../src/index';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2); const selfTest = argv.includes('--self-test'); const updateBaseline = argv.includes('--update-baseline');
const onlyArg = argv.find((a) => a.startsWith('--only='))?.slice(7); const only = onlyArg ? new Set(onlyArg.split(',')) : null;
const args = argv.filter((a) => !a.startsWith('--') || a === '--sweep'); const sweep = args[0] === '--sweep';
// Golden output (--golden=<file> writes, --golden-check=<file> compares): a fingerprint of every page and of everything
// drawn from each design, so a rewrite can be shown to change nothing at all.
const goldenOut = argv.find((a) => a.startsWith('--golden='))?.slice(9); const goldenCheck = argv.find((a) => a.startsWith('--golden-check='))?.slice(15);
const golden = new Map<string, Record<string, string>>();
const fp = (v: unknown) => createHash('sha256').update(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x)) ?? 'undefined').digest('hex').slice(0, 16);
function goldenOf(page: ReturnType<typeof designPage>): Record<string, string> {
  const out: Record<string, string> = { page: fp(page) };
  page.options.forEach((o, i) => {
    const d = o.design; const plans = planProject(d, DEFAULT_PROJECT); const land = planLandscape(d, {});
    const part = (k: string, f: () => unknown) => { try { out[`${i}:${k}`] = fp(f()); } catch (e) { out[`${i}:${k}`] = `throws ${String((e as Error).message).slice(0, 60)}`; } };
    part('materials', () => billOfMaterials(d, DEFAULT_DESIGN_CONFIG)); part('plans', () => plans); part('landscape', () => land);
    part('furniture', () => Array.from({ length: d.storeys }, (_, s) => furnishFloor(d, s))); part('walk', () => walkThrough(d)); part('links', () => linkProblems(d));
    part('metrics', () => conceptMetrics(d)); part('dna', () => layoutDna(d)); part('solids', () => solidsFor(d)); part('roof', () => roofPlanes(d));
    part('structure', () => structurePlan(d)); part('engineering', () => engineeringPlans(d, DEFAULT_PROJECT, plans));
    part('scene', () => physicalScene(d, { landscape: land })); part('world', () => worldFor(d, land)); part('sun', () => sunHours(d, 0, 6.5, 172, null)); part('runoff', () => roofRunoff(d));
  });
  return out;
}

// ---------------------------------------------------------------- briefs into the engine's terms

const FT = 0.3048;
const ROOM: Record<string, HomeRoomKey> = {
  home_office: 'study', home_library: 'library', workshop: 'workshop', family_lounge: 'family-lounge', visitors_lounge: 'visitors-lounge',
  childrens_playroom: 'playroom', gaming_room: 'gaming', home_cinema: 'cinema', gym: 'gym', prayer_room: 'prayer', store_room: 'store', pantry: 'pantry', laundry: 'laundry',
};
const LOOK: Record<string, Preferences['taste']> = { 'simple-welcoming': 'simple', 'modern-clean': 'modern', 'tropical-open': 'tropical', 'grand-striking': 'grand', 'choose-for-me': null };
const PRIORITY: Record<string, 'garden' | 'privacy' | 'host'> = { bigger_garden: 'garden', more_privacy: 'privacy', room_to_host: 'host' };
const PLOTS: Record<string, Plot> = {
  '30x60ft': { widthM: 9.14, depthM: 18.29 }, '50x100ft': { widthM: 15.24, depthM: 30.48 }, '60x120ft': { widthM: 18.29, depthM: 36.58 }, '100x100ft': { widthM: 30.48, depthM: 30.48 },
  '30x40m': { widthM: 30, depthM: 40 }, '25x100ft-narrow': { widthM: 7.62, depthM: 30.48 }, '2acres': { widthM: 90, depthM: 90 }, '5acres': { widthM: 142, depthM: 142 }, '10acres': { widthM: 201, depthM: 201 },
};

/** What the engine is asked, and what the form could not say to it yet (later phases add those). */
interface Asked { plot: Plot; brief: Partial<DesignBrief>; prefs: Partial<Preferences>; unsupported: string[] }

const PARK: Record<string, string> = { front: 'front', side: 'side', back: 'back', 'under-building': 'under', 'parking-court': 'court', 'let-kolenest-decide': 'auto' };
function kitchen(k?: string): Partial<DesignBrief> { return k === 'all-one-room' ? { kitchen: 'open' } : k === 'own-walls' ? { kitchen: 'closed', kitchenWalls: true } : { kitchen: 'closed' }; }

/** An avatar brief (gen-briefs) as the form would send it. */
function fromAvatar(b: any): Asked {
  const s3 = b.step3_make_it_yours ?? {}; const unsupported: string[] = [];
  const p = b.step2_where.plot; const plotUnknown = p === 'unknown';
  const plot: Plot = plotUnknown ? COMMON_PLOTS[0]!.plot : { widthM: p.w * (p.unit === 'ft' ? FT : 1), depthM: p.d * (p.unit === 'ft' ? FT : 1) };
  let brief: Partial<DesignBrief> = { ...STARTING_BRIEF, type: b.step1_what.type, storeys: s3.storeys ?? 1 };
  // The sentence is read the way the form reads it without the online model.
  if (b.step1_what.sentence) brief = { ...brief, ...readBriefText(b.step1_what.sentence).brief, type: b.step1_what.type };
  if (s3.bedrooms) brief.bedrooms = s3.bedrooms;
  if (s3.shared_bathrooms !== undefined) brief.bathrooms = s3.shared_bathrooms;
  if (s3.kitchen) Object.assign(brief, kitchen(s3.kitchen));
  const t = s3.ticks ?? {};
  if ('toilet_every_bedroom' in t) brief.allEnsuite = t.toilet_every_bedroom; if ('ensuite_master' in t) brief.ensuite = t.ensuite_master;
  if ('guest_toilet' in t) brief.guestWc = t.guest_toilet; if ('boys_quarters' in t) brief.bq = t.boys_quarters;
  let n = normaliseBrief(brief);
  for (const [k, v] of Object.entries(s3.rooms ?? {})) { const key = ROOM[k]; if (key) n = normaliseBrief({ ...n, ...askFor(n, key, Number(v)) }); else unsupported.push(`room ${k}`); }
  if ((s3.extras ?? []).includes('lift')) n = normaliseBrief({ ...n, features: [...n.features, 'lift'] });
  if (s3.units !== undefined) n = normaliseBrief({ ...n, units: s3.units });
  if (Array.isArray(s3.features)) n = normaliseBrief({ ...n, features: [...new Set([...n.features, ...s3.features])] as DesignBrief['features'] });
  if (s3.parking !== undefined) { n = normaliseBrief({ ...n, parking: s3.parking }); if (n.parking < s3.parking) unsupported.push(`parking ${s3.parking} (capped at ${n.parking})`); }
  if (s3.parking_position) n = normaliseBrief({ ...n, parkingPosition: PARK[s3.parking_position] as DesignBrief['parkingPosition'] });
  if (s3.size_m2) n = normaliseBrief({ ...n, areaM2: Array.isArray(s3.size_m2) ? s3.size_m2 : [s3.size_m2 * 0.9, s3.size_m2 * 1.1] });
  // Budget and finish feed the cost plan, not the layout, so the engine is not asked them.
  const place = b.step4_place_it;
  if (place?.custom_share) { const L = buildingLines(plot); const c = place.custom_share; n = normaliseBrief({ ...n, site: { x: L.x + c.left * L.w, y: L.y + c.street * L.d, w: c.w * L.w, d: c.d * L.d } }); }
  if (place?.custom) { const c = place.custom; n = normaliseBrief({ ...n, site: { x: c.left, y: c.street, w: c.w, d: c.d } }); }
  if (place?.region) unsupported.push('region');
  if (b.then_resize_to_m2) unsupported.push('resize after picking');
  const look = LOOK[s3.look ?? 'choose-for-me'] ?? null;
  return { plot, brief: n, prefs: { purpose: b.step1_what.who_for, taste: look, priorities: (s3.priorities ?? []).map((x: string) => PRIORITY[x]).filter(Boolean), plotUnknown }, unsupported };
}

/** A sweep brief (gen-sweep) as the form would send it. */
function fromSweep(b: any): Asked {
  const unsupported: string[] = [];
  const plotUnknown = b.plot === 'unknown'; const plot = plotUnknown ? COMMON_PLOTS[0]!.plot : PLOTS[b.plot]!;
  let n = normaliseBrief({ ...STARTING_BRIEF, type: b.type, storeys: b.storeys, bedrooms: b.bedrooms, bathrooms: b.shared_bathrooms, ...kitchen(b.kitchen),
    allEnsuite: b.toilet_every_bedroom, ensuite: b.ensuite_master, guestWc: b.guest_toilet, bq: b.boys_quarters, parking: b.parking });
  if (n.bedrooms !== b.bedrooms && isHouse(n.type)) unsupported.push(`bedrooms ${b.bedrooms} (capped at ${n.bedrooms})`);
  if (n.storeys !== b.storeys) unsupported.push(`storeys ${b.storeys} for ${b.type} (form allows ${n.storeys})`);
  if (n.parking < b.parking) unsupported.push(`parking ${b.parking} (capped at ${n.parking})`);
  for (const [k, key] of Object.entries(ROOM)) if (b[k]) n = normaliseBrief({ ...n, ...askFor(n, key, b[k]) });
  if (b.lift) n = normaliseBrief({ ...n, features: [...n.features, 'lift'] });
  n = normaliseBrief({ ...n, parkingPosition: PARK[b.parking_position] as DesignBrief['parkingPosition'] });
  if (b.placement !== 'let-kolenest-place-it') unsupported.push('region');
  if (b.size_m2) n = normaliseBrief({ ...n, areaM2: [b.size_m2 * 0.9, b.size_m2 * 1.1] });
  if (b.resize_after_pick_m2) unsupported.push('resize after picking');
  return { plot, brief: n, prefs: { purpose: b.who_for, taste: LOOK[b.look] ?? null, priorities: [], plotUnknown }, unsupported };
}

// ---------------------------------------------------------------- scoring

const BEDS = (d: Design) => d.rooms.filter((r) => (r.kind === 'bedroom' || r.kind === 'master') && r.block !== 'bq' && r.block !== 'garden');
function problems(d: Design): string[] {
  const out = d.checks.filter((c) => c.status === 'fail').map((c) => `check ${c.code}`);
  if (isHouse(d.brief.type)) out.push(...walkThrough(d).findings.filter((f) => f.level === 'stop').map((f) => `walk ${f.room}: ${f.text}`));
  else out.push(...institutionalProblems(d).map((p) => `prison: ${p.slice(0, 60)}`), ...accessProblems(d).map((p) => `access: ${p.slice(0, 60)}`));
  return out;
}

interface Score { id: string; kind: string; type: string; label: string; ladder: string | null; options: number; families: number; distinct: number; failures: number; bedsOk: boolean; toiletsOk: boolean; ms: number; gemini: number; unsupported: string[]; note: string | null; failing: string[] }

/** A brief in a few words, so gaps group into fixable rows ("4-bed duplex, 2 storeys, on a 15 m-wide plot"). */
function labelOf(a: Asked, brief: DesignBrief): string {
  const w = Math.round(a.plot.widthM), d = Math.round(a.plot.depthM);
  const plot = a.prefs.plotUnknown ? 'an unknown plot' : `a ${w} × ${d} m plot`;
  const what = isHouse(brief.type) && brief.type !== 'terrace' ? `${brief.bedrooms}-bed ${brief.type}` : `${brief.type} (${brief.units} units)`;
  return `${what}, ${brief.storeys} storey${brief.storeys > 1 ? 's' : ''}, on ${plot}`;
}

function score(id: string, kind: string, a: Asked, seed: number): Score {
  const t0 = performance.now();
  // What the Build flow shows: the page with its floor-area range and, when too few fit, the fallback ladder.
  const page = designPage(a.plot, a.brief, a.prefs as Preferences, { patterns: LIBRARY_PATTERNS, seed, avoidIds: [], count: Number(process.env.PAGE ?? 6) });
  if (goldenOut || goldenCheck) golden.set(id, goldenOf(page));
  const ms = Math.round(performance.now() - t0);
  // Counted against the brief the page was drawn for: the ladder may have changed it, and says so.
  const ds = page.options.map((o) => o.design); const brief = normaliseBrief({ ...a.brief, ...(page.adjusted?.patch ?? {}) });
  // Genuinely different (brief 3.4, 5.3): a different house at a glance and at most two of the six DNA traits shared.
  // Genuinely different (dna.ts `genuinelyDifferent`): houses by the six-trait DNA rule, other buildings at a glance.
  const distinct: Design[] = []; for (const d of ds) if (distinct.every((x) => distinctDesigns(x, d) && genuinelyDifferent(x, d))) distinct.push(d);
  const failing = ds.flatMap((d) => problems(d).map((p) => `${d.id}: ${p}`));
  const house = isHouse(brief.type) && brief.type !== 'terrace';
  return {
    id, kind, type: brief.type, label: labelOf(a, brief), options: ds.length, families: new Set(ds.map(layoutFamily)).size, distinct: distinct.length, failures: failing.length,
    bedsOk: !house || ds.every((d) => BEDS(d).length === brief.bedrooms),
    toiletsOk: !house || !brief.allEnsuite || ds.every((d) => BEDS(d).every((r) => d.rooms.some((e) => e.kind === 'ensuite' && doorBetween(d.openings, e, r)))),
    ms, gemini: 0, unsupported: a.unsupported, note: page.note ?? null, failing: failing.slice(0, 5), ladder: page.adjusted?.steps.map((x) => x.key).join('+') ?? (page.alternatives ? `more-choice:${page.alternatives.steps.map((x) => x.key).join('+')}` : null),
  };
}

// ---------------------------------------------------------------- the run

const scores: Score[] = [];
if (sweep) {
  const sample = Number(args[1] ?? 200), seeds = Number(args[2] ?? 3);
  const lines = execFileSync('node', [join(here, 'gen-sweep.cjs'), '--sample', String(sample), '--seeds', String(seeds)], { maxBuffer: 1 << 28 }).toString().trim().split('\n');
  for (const l of lines) { const x = JSON.parse(l); scores.push(score(x.id, x.kind, fromSweep(x.brief), x.seed)); }
} else {
  const count = args[0] ?? '300', seed = args[1] ?? new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const set = JSON.parse(execFileSync('node', [join(here, 'gen-briefs.cjs'), count, seed], { maxBuffer: 1 << 28 }).toString());
  set.briefs.forEach((b: any, i: number) => {
    if (only && !only.has(b.id)) return;
    const asked = fromAvatar(b);
    if (only && only.size === 1) console.log('brief', JSON.stringify(b.step3_make_it_yours), JSON.stringify(b.step4_place_it), '\nengine brief', JSON.stringify(asked.brief), 'plot', JSON.stringify(asked.plot));
    scores.push(score(b.id, b.awkward ? `awkward:${b.awkward}` : `avatar:${b.avatar}`, asked, set.seed + i));
    if (only && only.size === 1) console.log('score', JSON.stringify(scores.at(-1)));
  });
}

const pct = (k: number) => `${Math.round((100 * k) / Math.max(1, scores.length))}%`;
const at3 = scores.filter((s) => s.distinct >= 3 && s.failures === 0).length;
const sorted = scores.map((s) => s.ms).sort((p, q) => p - q);
const summary = {
  briefs: scores.length,
  'at least 3 genuinely different, no failures': `${at3} (${pct(at3)})`,
  'fallback ladder used (an explained change)': scores.filter((s) => s.ladder && !s.ladder.startsWith('more-choice')).length,
  'more choice offered with one change (own brief kept)': scores.filter((s) => s.ladder?.startsWith('more-choice')).length,
  'passes (3 genuinely different, or an explained fallback with options)': (() => { const k = scores.filter((s) => s.failures === 0 && (s.distinct >= 3 || (s.ladder && s.options > 0))).length; return `${k} (${pct(k)})`; })(),
  'no options': scores.filter((s) => !s.options).length,
  'options shown (mean)': +(scores.reduce((t, s) => t + s.options, 0) / scores.length).toFixed(1),
  'layout families shown (mean)': +(scores.reduce((t, s) => t + s.families, 0) / scores.length).toFixed(1),
  'genuinely different (mean)': +(scores.reduce((t, s) => t + s.distinct, 0) / scores.length).toFixed(1),
  'rule failures shown': scores.reduce((t, s) => t + s.failures, 0),
  'bedroom count wrong': scores.filter((s) => !s.bedsOk).length,
  'own toilets missing': scores.filter((s) => !s.toiletsOk).length,
  'time per brief, median / 95th (ms)': `${sorted[Math.floor(sorted.length / 2)]} / ${sorted[Math.floor(sorted.length * 0.95)]}`,
  'Gemini calls': 0,
  'briefs asking for what the form cannot yet say': scores.filter((s) => s.unsupported.length).length,
};
// Gaps: briefs with fewer than three genuinely different options, grouped.
const gaps = new Map<string, number>();
const example = new Map<string, string>();
for (const s of scores.filter((x) => x.distinct < 3 || x.failures)) {
  const k = `${s.label}: ${s.options ? `${s.distinct} genuinely different` : 'nothing'}${s.failures ? ', failures shown' : ''}`;
  gaps.set(k, (gaps.get(k) ?? 0) + 1); if (!example.has(k)) example.set(k, s.id);
}
const out = join(here, 'out'); mkdirSync(out, { recursive: true });
writeFileSync(join(out, sweep ? 'sweep.json' : 'avatars.json'), JSON.stringify({ summary, scores }, null, 1));
console.log(JSON.stringify(summary, null, 2));
console.log('\nGaps (fewer than 3 genuinely different, or failures shown):');
for (const [k, v] of [...gaps].sort((p, q) => q[1] - p[1]).slice(0, 25)) console.log(`  ${v} × ${k}`);
// The full gaps report, every row with an example brief id to rerun.
writeFileSync(join(out, sweep ? 'sweep-gaps.md' : 'avatar-gaps.md'), `# Gaps (${new Date().toISOString().slice(0, 10)})\n\nBriefs with fewer than 3 genuinely different options, or with failures shown.\n\n| Runs | Brief | Example |\n| --- | --- | --- |\n${[...gaps].sort((p, q) => q[1] - p[1]).map(([k, v]) => `| ${v} | ${k} | ${example.get(k)} |`).join('\n')}\n`);
const unsup = new Map<string, number>(); for (const s of scores) for (const u of s.unsupported) { const k = u.replace(/\d+/g, '#'); unsup.set(k, (unsup.get(k) ?? 0) + 1); }
console.log('\nAsked for but not in the engine yet:'); for (const [k, v] of [...unsup].sort((p, q) => q[1] - p[1])) console.log(`  ${v} × ${k}`);

// ---------------------------------------------------------------- the self-test (brief section 7: nightly, and on every change)
// The same fixed briefs every time, scored against a stored baseline: if the engine gets worse, this run fails, the old
// version stays live (nothing is deployed from a failing run) and GitHub tells the owner.
if (goldenOut) { writeFileSync(goldenOut, JSON.stringify(Object.fromEntries(golden), null, 1) + '\n'); console.log(`\nGolden output for ${golden.size} briefs written to ${goldenOut}: ${fp([...golden])}`); }
if (goldenCheck) {
  const was: Record<string, Record<string, string>> = JSON.parse(readFileSync(goldenCheck, 'utf8')); const diffs: string[] = [];
  for (const [id, now] of golden) { const w = was[id]; if (!w) { diffs.push(`${id}: not in the golden file`); continue; } for (const k of new Set([...Object.keys(w), ...Object.keys(now)])) if (w[k] !== now[k]) diffs.push(`${id} ${k}`); }
  if (diffs.length) { console.error(`\nGOLDEN CHECK FAILED, ${diffs.length} outputs differ:\n${diffs.slice(0, 40).join('\n')}`); process.exitCode = 1; } else console.log(`\nGolden check passed: ${golden.size} briefs, every output identical.`);
}
if (selfTest || updateBaseline) {
  const base = join(here, 'self-test-baseline.json');
  const mine = {
    passes: scores.filter((s) => s.failures === 0 && (s.distinct >= 3 || (s.ladder && s.options > 0))).length,
    noOptions: scores.filter((s) => !s.options).length,
    distinctMean: +(scores.reduce((t, s) => t + s.distinct, 0) / scores.length).toFixed(2),
    failures: scores.reduce((t, s) => t + s.failures, 0),
    wrongCounts: scores.filter((s) => !s.bedsOk || !s.toiletsOk).length,
  };
  if (updateBaseline) { writeFileSync(base, JSON.stringify({ briefs: scores.length, args, ...mine }, null, 2) + '\n'); console.log('\nBaseline written:', mine); }
  else {
    const was = JSON.parse(readFileSync(base, 'utf8'));
    const worse = [
      mine.failures > 0 ? `rule failures shown: ${mine.failures}` : '',
      mine.wrongCounts > 0 ? `bedroom or toilet counts wrong: ${mine.wrongCounts}` : '',
      mine.passes < was.passes - 1 ? `passing briefs ${mine.passes} (was ${was.passes})` : '',
      mine.noOptions > was.noOptions + 1 ? `briefs with no options ${mine.noOptions} (was ${was.noOptions})` : '',
      mine.distinctMean < was.distinctMean - 0.2 ? `genuinely different per brief ${mine.distinctMean} (was ${was.distinctMean})` : '',
    ].filter(Boolean);
    console.log('\nSelf-test against the baseline:', { now: mine, was });
    if (worse.length) { console.error(`\nSELF-TEST FAILED, the engine got worse: ${worse.join('; ')}. Keep the live version; fix before deploying.`); process.exitCode = 1; }
    else console.log('Self-test passed.');
  }
}
