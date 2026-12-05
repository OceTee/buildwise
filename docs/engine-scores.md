# Engine scores

Measured with the avatar runner (`pnpm avatars`, `packages/domain/bench/avatars/run.ts`): each test brief goes through the same design function the Build form uses, in the engine alone (no AI: Gemini calls are 0 on this path). "Genuinely different" counts options that pass `distinctDesigns` against every other option shown. Rule failures count failed checks, walk-through stops, and prison or access problems on what is shown.

## 2026-12-05 (evening), third round: a split-level house on narrow plots, and the page keeps what makes it different

Same briefs, sample and scoring as the next section.

| Measure | Avatars (second round) | Avatars now | Sweep (second round) | Sweep now |
| --- | --- | --- | --- | --- |
| Passes | 267 (89%) | 263 (88%) | 291 (49%) | 473 (79%) |
| 3+ genuinely different as asked | 93 (31%) | 102 (34%) | 74 (12%) | 262 (44%) |
| Briefs with no options | | 15 | | 36 |
| Rule failures shown | 0 | 0 | 0 | 0 |
| Time per brief, median / 95th (ms) | | 348 / 11228 | | 1245 / 6571 |

What changed:
- **Split-level houses fit a 12 m-wide buildable strip.** The sleeping wing used to be pushed past the plot's side to line its lobby up with the hall; it now stays inside, and the gallery stair runs across the court from the hall to the lobby (at most 4.8 m wide, meeting each by 1.2 m), with the flight where it meets the lobby. A rounding error that left the lobby 3 mm short of the hall is gone. On the 4-bedroom duplex on 50 × 100 ft, split levels now pass 5 seeds in 8 instead of 1, and give that brief its third genuinely different layout (a different stair).
- **The wider search tries every kind of house.** When the first rounds draw too few different layouts, each arrangement is first scouted for a recipe that works on this plot (its plainest that draws a house), then drawn with every knob, instead of the first recipe of each kind only.
- **The floor-area filter keeps the different layouts.** A page's genuinely different options may be up to 20% outside the asked floor-area range (the rest 10%), and the count is taken after filtering. Before, the filter could quietly drop one of the three and the page still said three.
- **Mixed-use on narrow plots:** when the flats over the shops do not fit, smaller flats (fewer bedrooms each) are tried before fewer shops, and the note says so. A 4-shop mixed-use on 15 × 30 m now gets a design instead of nothing.
- **Room fixes:** a round house no longer names a playroom "Family lounge", and a duplex with a family lounge asked for gets no second, filler lounge upstairs.

Still thin: 3-storey duplexes on 15 × 30 m (2 different; split levels stay at two storeys), very large households on 15 × 30 m, 2-bedroom duplexes on 9 × 18 m, and places of worship on plots under about 14 m buildable width (the hall and stair do not fit across; a narrow-plot layout for halls is the next work).

## 2026-12-06, second engine round (variety, fit and the closest design)

Same 300 avatar briefs and the same 600-run sweep sample as the table below, scored the same way, except that "genuinely different" for buildings other than houses now uses the brief's at-a-glance test (5.7: at least two of outline, roof form, entrance and outdoor side differ, and never near twins); houses keep the six-trait DNA rule. A brief **passes** with 3 or more genuinely different options for the brief as asked, or with an explained change: the fallback ladder (it did not fit as asked; the page says what changed and offers to undo it) or a "more choice with one change" offer beside the person's own options.

| Measure | Avatars (12-05) | Avatars now | Sweep (12-05) | Sweep now |
| --- | --- | --- | --- | --- |
| Passes | 101 (34%) | 267 (89%) | 184 (31%) | 291 (49%) |
| 3+ genuinely different as asked | 32 (11%) | 93 (31%) | 51 (9%) | 74 (12%) |
| Fallback ladder, said what changed | 83 | 201 | 135 | 152 |
| More choice offered with one change | – | 9 | – | 69 |
| No options at all | 69 | 17 | 135 | 69 |
| Options shown (mean) | 2.1 | 3.0 | 2.4 | 2.8 |
| Genuinely different (mean) | 1.2 | 2.1 | 1.3 | 1.5 |
| Rule failures / wrong counts | 0 / 1 | 0 / 0 | 0 / 0 | 0 / 0 |
| Time per brief, median / 95th (ms) | 95 / 6233 | 342 / 8323 | 969 / 4929 | 4578 / 13243 |

**What moved it:** two blocks round a court and seen-at-a-glance variants for other buildings; an exact search for the largest genuinely different set; a ladder for other buildings and the closest design when nothing fits; one flat per floor; plots to 500 m; the narrow house's stair; the more-choice offer.

**Honest reading:** most passes are explained changes, not three options for the brief exactly as asked (31% of avatars, 12% of the sweep). The sweep is harder than the avatars (its middle brief is a 4-bedroom duplex with every bedroom ensuite on a 50 × 100 ft plot, stepped through extremes), and the slowest briefs take 8–13 s because the ladder redraws the page per rung (inside the 60 s target). Where nothing comes back (17 avatars): flats on 9 × 18 m half plots and a few extreme briefs.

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
