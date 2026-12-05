# Engine scores

Measured with the avatar runner (`pnpm avatars`, `packages/domain/bench/avatars/run.ts`): each test brief goes through the same design function the Build form uses, in the engine alone (no AI: Gemini calls are 0 on this path). "Genuinely different" counts options that pass `distinctDesigns` against every other option shown. Rule failures count failed checks, walk-through stops, and prison or access problems on what is shown.

## 2026-12-05, engine v2 (Phases 3 to 6)

The same 300 avatar briefs (seed 20261204) and the same 200-combination sweep sample at 3 seeds (600 runs), scored the same way for the engine before (commit ab59939) and after (engine-v2). "Genuinely different" is now the brief's rule: a different house at a glance (`distinctDesigns`) **and** sharing at most two of the six layout-DNA traits. A brief **passes** with 3 or more genuinely different options and no failures, or when the fallback ladder had to change it and said what it changed (and still shows options). The test briefs now use the Build form's real fields for every building type, floor-area ranges and parking positions, so these numbers are not comparable with the 2026-12-04 table below.

| Measure | Avatars before | Avatars after | Sweep before | Sweep after |
| --- | --- | --- | --- | --- |
| Passes | 11 (4%) | 101 (34%) | 34 (6%) | 184 (31%) |
| At least 3 genuinely different, no failures | 11 (4%) | 32 (11%) | 34 (6%) | 51 (9%) |
| Fallback ladder used, said what changed | 0 | 83 | 0 | 135 |
| Briefs with no options | 156 | 69 | 222 | 135 |
| Options shown (mean) | 1.1 | 2.1 | 1.8 | 2.4 |
| Layout families shown (mean) | 0.9 | 1.9 | 1.8 | 2.4 |
| Genuinely different (mean) | 0.7 | 1.2 | 0.8 | 1.3 |
| Rule failures shown | 0 | 0 | 0 | 0 |
| Bedroom count wrong / own toilets missing | 0 / 0 | 1 / 0 (fixed since: a filler guest bedroom in three-storey hub plans) | 0 / 0 | 0 / 0 |
| Time per brief, median / 95th (ms) | 28 / 324 | 95 / 6233 | 194 / 356 | 969 / 4929 |
| Gemini calls | 0 | 0 | 0 | 0 |

**What moved it:** three-storey houses; up to 14 bedrooms in clusters (Family Compound, Courts and Wings); the fallback ladder (another storey, the whole buildable area, smaller rooms, merged extras, cars outside the gate, one extra room for later, shared bathrooms, each kept only if needed); parking of any size; floor-area ranges; a page picked by DNA.

**Where it is still thin** (the gaps reports in `packages/domain/bench/avatars/out/`):
- The middle brief of the sweep, a 4-bedroom duplex on a 50 × 100 ft plot (15 × 30 m), gets 1 or 2 genuinely different options: on 12 m of buildable width every duplex has its bedrooms upstairs and its stair at the side, so options share two traits before they start. More arrangements for narrow plots (stair in the entrance hall, a courtyard on the side, a roof terrace) are the next engine work.
- Buildings other than houses (schools, clinics, worship, terraces, shops) mostly get 1 genuinely different option: the engine has few forms for them (front and rear bands, a narrow plan, courts).
- Briefs that cannot fit at all (14 bedrooms on a half plot, a 10-storey block on 9 × 18 m) say so and what would make them fit.
- Time: the ladder redraws the page per rung, so a brief that needs it takes a few seconds (95th percentile about 6 s, within the 60 s target).

## 2026-12-04, before and after Phase 1

300 avatar briefs (seed 20261204) and a 200-combination sample of the full sweep at 3 seeds each (600 runs).

| Measure | Avatars before | Avatars after | Sweep before | Sweep after |
| --- | --- | --- | --- | --- |
| At least 3 genuinely different options, no failures | 45 (15%) | 40 (13%) | 363 (61%) | 144 (24%) |
| Briefs with no options | 143 | 143 | 222 | 222 |
| Options shown (mean) | 1.8 | 1.1 | 7.2 | 1.8 |
| Layout families shown (mean) | 0.9 | 0.9 | 1.8 | 1.8 |
| Genuinely different (mean) | 1.6 | 1.1 | 6.7 | 1.7 |
| Rule failures shown | 0 | 0 | 0 | 0 |
| Bedroom count wrong / own toilets missing | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Time per brief, median / 95th (ms) | 24 / 462 | 23 / 377 | 320 / 1031 | 185 / 275 |

**What the after column means.** Before Phase 1 a page held up to 12 options, and the runner counted variants of one layout family as different when their plans differed enough. On the sweep that gave 7 options but only 1.8 families on average: the "Kitchen Yard Quiet Wing House ×3" problem. A page now shows one option per family, so the scores fall to what the engine can really offer: about 2 families for a 4-bedroom duplex on a 50 × 100 ft plot. The number of families did not change; Phase 4 (families as recipes, clusters, the fallback ladder) is what raises it.

**Where nothing comes back** (unchanged by Phase 1, Phase 4's work):
- 3-storey duplexes: the house designer draws one and two storeys only (93 sweep runs, most of the duplex "nothing" rows).
- Large households: the form allows 6 bedrooms at most; avatars ask for up to 14.
- Bungalows and duplexes with a toilet for every bedroom on smaller plots, and with a gym.
- Mixed-use and places of worship at some sizes.

**Asked for but not yet in the engine:** parking position, more than 2 cars at a home, a floor-area range, a region on the land, and resizing a chosen layout (Phases 3 and 4).
