# Engine scores

Measured with the avatar runner (`pnpm avatars`, `packages/domain/bench/avatars/run.ts`): each test brief goes through the same design function the Build form uses, in the engine alone (no AI: Gemini calls are 0 on this path). "Genuinely different" counts options that pass `distinctDesigns` against every other option shown. Rule failures count failed checks, walk-through stops, and prison or access problems on what is shown.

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
