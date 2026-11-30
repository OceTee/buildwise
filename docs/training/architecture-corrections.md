# Corrections to architecture.ts

Findings from study. "Opened" sources were read; "search" means only the search summary was seen, so check before quoting. Ordered by harm.

## Wrong or misleading

1. `arch-cost-form`: "A compact two-storey plan ... is the cheapest per m²." Not supported. On firm ground a two-storey house adds a suspended slab, columns, beams and a stair; a bungalow usually has the lower structural cost per m² but uses more land, roof and foundation. I found no rigorous Nigerian comparison (local cost guides lean to the bungalow being cheaper).
   Better: "A compact, regular plan on a 3.5 to 4.5 m grid is the cheapest shape. On firm ground a bungalow usually costs less per m² because it has no suspended slab; two storeys pay off where land is dear, the plot is small or the ground needs costly foundations. Have both priced."
   Sources: search (multischolar.com/how-to-build-a-house, structville.com/cost-of-duplex-construction-in-nigeria). Weak sources, so state it as a rule of thumb.

2. `arch-stack-vent`: says a high outlet "draws cooler air in at low level even without wind". By day in the humid south the inside to outside difference is small and the incoming air is not cooler, so the effect is weak. It also implies the stack cools by itself.
   Better: "High outlets let hot air leave and help on still nights. In the humid south the pull is weak by day because inside is barely hotter than outside, so count on shade, wind and fans first and treat the stack as a bonus."
   Sources: opened legacy.wbdg.org/node/3365 (stack does not work in summer) and Wikipedia Passive cooling (night flushing limited in humid climates); search: MATEC Conf. 2014 hot-humid stack study.

3. `arch-cross-vent`: two points. (a) "One-sided rooms only air to about 2.5 times their height": the usual rule is 2 times with one opening and at most 2.5; researchers are still testing both limits. Say "about 2 to 2.5 times". (b) "Openable area of 5 to 10% of the floor is a good start" is a fresh-air minimum, not a cooling size; some codes ask only about 1/30 to 1/25 for fresh air. For breeze cooling, climate tables give openings of 20 to 40% of the wall (a mid category). Also say that insect screens cut flow by about half.
   Better: "... work to about 2 to 2.5 times their height; opposite walls to about 5. Use the larger of 10% of the floor and what shade and security allow; insect nets halve the flow, so enlarge the frame."
   Sources: opened cbe.berkeley.edu, essexdesignguide.co.uk, basc.pnnl.gov, gov.scot 3.14, Wikipedia Mahoney tables.

4. `arch-accessible`: "ramp no steeper than 1:12" alone lets designers use 1:12 for long rises. The Scottish standard limits 1:12 to about 2 m of run (166 mm rise), 1:15 to 5 m, 1:20 to 10 m; the US rule allows 1:12 with at most 760 mm rise per run but advises gentler.
   Better: "a ramp of 1:15 or gentler where space allows, 1:12 only for short rises, with level landings."
   Sources: opened access-board.gov (ramps), gov.scot 4.3.

5. `arch-prayer`: "qibla (roughly north-east to east ...)" is too wide. The great-circle bearing works out at about 59 to 71 degrees (Port Harcourt 59, Lagos 63, Abuja 65, Maiduguri 66, Kano 68, Sokoto 71).
   Better: "about east-north-east, 60 to 70 degrees from true north depending on the city; confirm on site (a phone compass needs correction)." Source: own great-circle calculation.

6. `arch-shading`: "A shaded window can admit a quarter or less of the heat" is optimistic as a general statement. US DOE figures for awnings are reductions up to 65% on south and 77% on west (about a quarter to a third still gets in). Better: "good outside shade can cut two thirds to three quarters". Source: search (energy.gov window treatments, repeated by Consumer Reports).

## Incomplete or outdated

7. `arch-penthouse`: "falls of at least 1:80" should say the finished roof must be 1:80 after tolerances and deflection, so design at about 1:40. Source: search (RICS/Bauder, LRWA Guidance Note 7; BS 6229 now in a 2025 edition, not checked).
8. `arch-doors`: bathroom doors of 0.75 to 0.8 m leaf give only about 0.68 to 0.73 m clear, below the 0.81 m an accessible door needs. Add: "use a 0.9 m door for at least one ground-floor bathroom." Source: opened access-board.gov (doors).
9. `arch-school`: 30 to 35 pupils is an aspiration; Nigeria's national ceiling is 40 a class, which needs about 60 m² at 1.5 m² each (7 × 8 m gives 1.4 m²). Say so. Sources: search (JICA evaluations quoting 40).
10. `arch-proportion`: "close to the golden ratio" presented as a rule; evidence for it is weak and disputed. Better to say it is one useful ratio among several. Source: opened Wikipedia Golden ratio.
11. `arch-orientation`: say shade outranks wind: a house can be up to about 60 degrees off the breeze and still ventilate. Source: opened basc.pnnl.gov.
12. `arch-security` is right; `arch-stairs` should add: gaps no bigger than a 100 mm ball, no climbable bars. Source: opened gov.scot 4.4.

## Outside this file (for the owner of mep.ts)

- `mep-generator`: "at least 3 m or more from windows". US CDC advises at least 20 feet (about 6 m) from doors, windows and vents (written for portable sets; do not go below it without a vented engineered exhaust). Source: opened cdc.gov generator page; CPSC agrees (search).

## Not settled (kept out of the lessons)

- Nigerian window area rule: sources give 1/8 (a law blog), 4% (a paper citing the National Building Code) and 1/10 (other countries). The 2006 code text was not read.
- Lagos setbacks and coverage: not verified, no figure used.
- The London limit on flats per core was not confirmed, so no number is used.
