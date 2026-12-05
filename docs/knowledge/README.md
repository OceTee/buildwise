# MEP, HVAC and building knowledge

Put the owner's course notes here (MEP, HVAC, plumbing, electrical, fire, structure), one file per subject, e.g. `hvac.md`, `plumbing.md`, `electrical.md`.

These notes were produced with ChatGPT. They are **not** treated as truth. Turn them into three things (see PROMPT.md, Section 5.10):

1. **Rules** for the rule and buildability checkers, with numbers in `packages/domain/src/config/buildability.json`.
2. **Quantity formulas** for the materials list (cable, pipes, fittings, AC units, light and socket points).
3. **Reference notes** that Gemini may quote when explaining MEP choices to a customer.

Every number taken from these notes is marked `"verified": false` in config until an MEP or structural engineer signs it off, with their name and the date. Quantities that use unverified numbers are shown to customers as estimates.

## Where this stands (5 December 2026)

No course notes have been added yet. Until they are, the buildability and MEP numbers in
`packages/domain/src/config/buildability.json` are cautious, widely used starting values, each marked
`"verified": false` with where it came from. They drive:

- the buildability checker (`packages/domain/src/buildability-check.ts`): spans, upper floors standing on the floor below, truss spans, stacked wet rooms, no bedroom only through the kitchen;
- the parking generator (`parking.ts`): bay, aisle, driveway and entrance sizes and accessible bays;
- the materials list's electrical and plumbing lines (`billOfMaterials` in `design.ts`): light and socket points per room, cable per point, pipe per wet room and kitchen. These lines say "estimate: MEP values not yet checked by an engineer".

The launch-gate page (`/moderation/launch`) lists every value still unverified. An engineer signs a value off by setting
`verified: true` with `reviewedBy` and `reviewedAt` beside it.
