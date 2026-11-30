# Corrections proposed for `building.ts`

Found while studying for `building-lessons.ts`, 2026-11-30. Nothing in `building.ts` was edited. Ordered by how much harm the present wording could do. "Search" marks a source read only as a search extract, not opened. "Own check" is arithmetic, shown so it can be repeated. A registered engineer should confirm the structural items before release.

## High: unsafe or contradicts current practice

### bld-retaining
- **Wrong:** "Plain block walls should not hold back more than about 0.6 to 0.9 m of soil." 0.9 m is not safe for a common 225 mm wall.
- **Own check:** drained soil at 18 kN/m³ and Ka 0.33 gives an overturning moment of 0.33 × 18 × 0.9³ ÷ 6 = 0.72 kNm per metre. A solid 225 mm wall 0.9 m high weighs about 4.5 kN and resists about 0.50 kNm, so it tips (factor 0.7). At 0.6 m the factor is about 1.6 solid and about 1 for hollow blocks; at 0.5 m solid it is about 2.2. The usual minimum is 2, before counting water, vehicles or sloping ground.
- **Better:** "A plain 225 mm block wall should not hold back more than about 0.5 m of drained, level soil with nothing heavy on it, and its blocks must be filled solid. Anything higher, wet, sloping, near a building or carrying cars needs an engineer's design. If a wall is leaning or cracked, keep everyone clear of both sides."
- **Sources:** FAO S1250E0g (overturning factor at least 2, water adds load); GOV.UK garden walls (a plain 200 mm block wall is limited to 0.775 to 1.05 m with no soil at all, and the table is not for walls holding soil).

### bld-coastal, bld-concrete-grades, bld-cover (coastal values)
- **Wrong:** C30 or more for coastal sites. BuildWise's number is the cube strength, so C30 is only about C25/30. Water to cement ratio for salt is not stated, and bld-cover's "40 mm or more near the sea" starts too low.
- **Better:** "For reinforced concrete exposed to salt air or spray ask the engineer for a marine specification: about 45 N/mm² cube strength (C35/45) or more, free water to cement ratio about 0.40 to 0.45, blended cement where available, and about 50 mm nominal cover, more in spray or tidal water. Indoor, sheltered concrete can be less, if the engineer says so."
- **Sources:** American Concrete Institute FAQ 904 (chloride exposure C2: ratio at most 0.40, at least 34.5 N/mm² cylinder, roughly 43 to 45 cube); NRMCA guide (search, same values); Milbank exposure table (search: 50 mm nominal cover for airborne salt, 50 years, with C45/55).
- **Unresolved:** the BS 8500 table itself is paid, so exact pairs of grade and cover were not seen.

### bld-rebar-lap
- **Misleading:** "About 40 to 50 times the bar diameter is a common rule" is presented as enough anywhere. For fully stressed Grade 500 bars in C20/25 with all bars lapped together Eurocode 2 gives about 71 diameters in good bond and 101 in poor bond; in C25/30 61 and 87.
- **Better:** "40 to 50 diameters suits staggered bars, good bond and not fully stressed steel. Bars near the top of deep beams, weak concrete, crowded bars or all laps in one place may need 60 to 70 or more. Never shorten a lap shown on the schedule; ask the engineer when it is not shown."
- **Sources:** EurocodeApplied lap table; Structville lap article (basic anchorage 47 diameters good bond and 67 poor for C20/25, times up to 1.5 when more than about half are lapped); Concrete Centre detailing page (stagger, poor bond in the upper part of deep sections).

### bld-cement-grade
- **Wrong or at least against the Nigerian rule reported:** "32.5 is for plaster, mortar and blocks."
- **Better:** "Use 42.5 (N or R) for reinforced concrete and for load-bearing blocks. Keep 32.5 for plastering and non-structural mortar. 52.5 is for bridges, precast and high early strength. Check the SON mark, class, date and lumps."
- **Sources:** Global Cement and BusinessDay on the SON 2014 directive (32.5 only for plastering; 42.5 for columns, beams, slabs and block moulding; 52.5 for bridges). Conflict: Structville (2020) says SON guidance allows 32.5 for plastering, block making and light concrete. Check the current SON text before release.

## Medium: misleading, could cause loss or injury

### bld-damp-rising
- **Misleading:** it starts "Usually rising damp" for any wet, peeling wall bottom and ends at injecting a damp course. Leaks, splash, raised ground and condensation are common look-alikes; electrical meters read salts as wet; true rising damp seldom goes much above 1 m.
- **Better:** "First rule out leaks, splash, high ground outside, blocked drains and condensation. Rising damp is a fairly even low band, usually below about 1 m, often with salts. Fix the source and let the wall dry. Only if a damp course is really missing or failed, add one, then replaster with a breathable, salt-tolerant mix."
- **Sources:** Designing Buildings (rising damp); Wikipedia (structural damp); RICS Property Journal (meter readings disputed); RICS consumer guide and SPAB (search: often misdiagnosed).

### bld-columns
- **Misleading:** links "at about 200 mm" with 16 mm bars exceeds the BS 8110 limit of 12 × 16 = 192 mm, and says nothing about closer links at joints and laps. Eurocode 2 allows up to 225 mm here in mid height but multiplies by 0.6 (about 135 mm) within a column width of beams and floors, and at laps of bars over 14 mm.
- **Better:** "links at about 175 mm, closer (about 125 mm) at the top and bottom of each storey and over laps, with hooks turned in; the drawing decides."
- **Sources:** Structville column detailing (Eurocode 2); BS 8110 12 diameter rule (search: worked examples and structural guides).

### bld-site-safety
- **Misleading:** "guard rails at any drop over 2 m" and "shored below about 1.2 m" read as if lower drops and shallower trenches were safe.
- **Better:** "guard rails or covers at any drop of 1.8 m, and lower above water, machines or rods; support or slope trenches whenever the soil is loose, wet, cracked or near a load, and always from about 1.2 m; keep spoil 0.6 m back, give a ladder, inspect daily and after rain. If it moves, everyone out."
- **Sources:** OSHA 1926.501 (1.8 m, and at any height over dangerous equipment); OSHA 1926.651 and 652 (support from 1.5 m, or shallower where a competent person sees danger); HSE excavations (no ground can be relied on to stand unsupported).

### bld-formwork-safe
- **Incomplete, unsafe alone:** time only. It does not ask for strength evidence, or say the floor below may need props while the next is cast.
- **Better:** add "Remove props only on the engineer's word or after site-cured cube results, longer for long spans, blended cement or cool weather; keep or replace props on lower floors while casting above. Never adjust a single prop upward after the pour."
- **Sources:** OSHA 1926.703 (strength evidence, reshoring, no adjustment); HSE temporary works; IS 456 periods (search, several).

### bld-expansion-joint (walls)
- **Misleading:** "Long block walls need joints every 6 to 9 m" ignores height. US block guidance is the lesser of about 7.7 m and 1.5 times the wall height, and only with joint reinforcement; a plain 2.4 m fence would need about 3.6 m.
- **Better:** "Block walls need joints at about 1.5 times their height, at most about 7 m, at height changes and beside large openings, unless tied into close columns or reinforced."
- **Sources:** CMHA CMU-TEC-009; FAO S1250E0j (at most 2.5 times wall height). The two differ; use the closer unless designed.

### bld-remove-wall
- **Misleading:** "Framed buildings usually allow block infill walls to go." Where beams or slabs were cast on the block walls, or the frame is weak, infill may be carrying load or stiffening the building.
- **Better:** add "Even infill can be holding up a thin beam or bracing the frame, so do not remove any until an engineer has checked, and never take columns, beams, or a wall supporting a stair or tank."
- **Sources:** HSE demolition (know load paths and elements critical to stability); OSHA 1926.854; reasoning from common local practice, to be confirmed by a Nigerian structural engineer.

### bld-waterproof-roof
- **Misleading:** "falls of 1:80 or more" is the finished minimum, so a roof built to 1:80 on paper will pond once it sags. Also a 24 to 48 hour flood test adds weight.
- **Better:** "Design falls at 1:40 so that at least 1:80 is left after sag and site error, including gutters. Before flood-testing, confirm the slab can carry the water (50 mm is 50 kg per m²) and keep people from below."
- **Sources:** IKO and Rockwool (both quoting BS 6229:2018 practice).

### bld-fill
- **Incomplete:** layer thickness is right for small plant, but "test each layer" needs a target.
- **Better:** "test each layer to at least 95% of the laboratory density, near the best moisture; thin layers for hand plate compactors, up to 300 mm only with a heavy roller."
- **Sources:** FHWA construction control (95%, 150 to 300 mm lifts).

## Low: wording

### bld-erosion
- Slope "1:40 for 2 m" is too flat for bare soil. Say "soft ground 1:20 for 3 m; paved 1:50 or steeper". Sources: BASC final grade (about 1 in 24 over 3 m; paved 2%), ICC technical note (search: 5%).

### bld-vibrate
- "Spacing of about half a metre" only fits large pokers. Say "about 1 to 1.5 times the area the poker visibly affects: about 250 mm for a 40 mm head and up to 450 mm for a big one; go into the layer below by 100 mm". Sources: The Constructor (influence is 4 times head diameter; spacing 1 to 1.5 times that; 15 to 20 s), ACI 309 extracts (search). FAO still says up to 500 mm.

### bld-fire-structure
- "Bare steel fails within minutes" is fair for small loaded sections (about 12 minutes) but not all (up to about 50 minutes for heavy sections under a slab). Source: SteelConstruction.info, fire and steel construction.

### bld-laterite
- "5 to 8% cement" is right for sandy soil only. Add "clayey soil may do better with lime, about 4 to 6% or more; test soaked samples; cure about four weeks". Sources: Auroville Earth Institute; FAO S1250E06.

### bld-retaining / bld-collapse / bld-cantilever
- Every answer that may be read during an emergency should end "If it has moved or is making noise, get everyone out, stay out and call an engineer." bld-collapse already does; bld-retaining and bld-cantilever do not. Source: NIST Champlain Towers (small signs, such as a jammed gate and water at a column, came hours to weeks before).
