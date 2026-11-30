# Corrections proposed for mep.ts

From the study behind `mep-lessons.ts`. Nothing in `mep.ts` was edited. "Opened" means the page itself was read; "search extract" means only the search result text was seen, so confirm before quoting a figure.

## Unsafe or wrong: fix first

### mep-generator
- **Wrong:** "at least 3 m or more from windows". CDC says at least 20 ft (about 6 m) from doors, windows and vents; CPSC says the same (search extract). Carbon monoxide kills, so this is the most important correction.
- **Better:** "Put it outdoors in a ventilated, rain-covered place on a plinth, at least 6 m from any door, window or vent (yours and the neighbour's), exhaust pointing away and downwind, never in a garage, balcony or corridor. Fit carbon monoxide alarms near bedrooms."
- **Also:** aim to run at about 50 to 75%; a diesel below about half load wet-stacks. Agree with the existing range.
- **Sources:** https://www.cdc.gov/natural-disasters/psa-toolkit/use-a-generator-safely.html (opened); https://www.cdc.gov/natural-disasters/psa-toolkit/avoiding-carbon-monoxide-poisoning.html (opened); https://www.cpsc.gov/s3fs-public/468_WhattoKnowGenerators_2022_v5.pdf (search extract); https://en.wikipedia.org/wiki/Wet_stacking (opened).

### mep-changeover
- **Misleading:** "with neutral switched and earth solid" leaves out the neutral-earth bond. Many portable generators (and inverters in backup mode) have a floating neutral, so an RCD or breaker may not clear an earth fault.
- **Better:** "A changeover or automatic transfer switch lets only one source feed a circuit at a time, switching live and neutral, with earth continuous. Each source needs exactly one neutral-earth bond when it is running, made as the maker says, so that RCDs and breakers work on generator and inverter too. An electrician tests the RCD on every source. Never back-feed through a socket."
- **Sources:** IET Wiring Matters, Mythbusters 6 (opened: floating generators need an RCD and conditions); HSE OC 482/2 (search extract; the page itself returned 404); https://en.wikipedia.org/wiki/Earthing_system (opened).

### mep-tripping
- **Unsafe:** "Unplug all, reset, then add loads one by one" with no stop rule, although the asks include "socket sparks".
- **Better:** start with "Burning smell, heat, sparks, water or shock: switch off the main, keep away and call an electrician. Otherwise unplug everything and reset once only. If it trips with nothing plugged in, leave it off and call an electrician." Keep "Never fit a bigger breaker", and add "never remove the RCD".
- **Sources:** https://www.hse.gov.uk/electricity/faq.htm (opened); https://en.wikipedia.org/wiki/Residual-current_device (opened).

### mep-fire-detect
- **Misleading:** "a 6 kg powder or CO2 extinguisher by the kitchen exit" can read as the answer to an oil fire. The jet can throw burning oil, and the oil can re-ignite; water is never used. A lid is preferred to a blanket for hot oil. "On every floor and by bedrooms" is also short: USFA says inside every bedroom, outside each sleeping area and on every level, about 3 m from the cooker, tested monthly and replaced at 10 years.
- **Better:** "Homes: linked smoke alarms inside every bedroom, outside sleeping areas and on every floor (about 3 m from the cooker), a lid to slide over a pan fire (never water, never move the pan), an extinguisher by the exit for other small fires, wet chemical for commercial fryers, and two ways out."
- **Sources:** USFA smoke alarms, cooking and extinguishers pages (opened); https://en.wikipedia.org/wiki/Fire_class (opened). Note USFA says multipurpose extinguishers handle most home fires; the splash warning rests on the Fire class page and a fire department guide (search extract).

### mep-exits
- **Wrong:** "stairs about 5 to 6 mm per person wide". In the International Building Code the stair factor is 7.6 mm (0.3 in) per person; about 5.1 mm (0.2 in) applies only with sprinklers and an emergency voice alarm (and to other exit parts without them).
- **Better:** "Stairs about 7.6 mm a person (US code), 5.1 mm only with sprinklers and voice alarm, and never under about 1.1 m (0.9 m under 50 people)."
- **Sources:** https://upsideinnovations.com/ibc-stair-width-calculation/ (opened); New York City and Massachusetts code text (search extracts). The national code and fire service decide.

### mep-septic-design
- **Wrong and inconsistent:** "roughly 2,000 litres for up to 4 people plus 180 a person above that" gives 2,000 for four people, below its own minimum of 2,700 to 3,000, and it clashes with "persons × 120 to 180 × 2". The UK rule is 2,000 litres plus 180 for every person, or equivalently 2,700 for up to 4 plus 180 for each extra.
- **Better:** "About 2,000 litres plus 180 for every person, with a minimum of 2,700: four people 2,720, six 3,080, ten 3,800." Add "never enter or lean into a tank" (gas).
- **Sources:** council and calculator summaries of Approved Document H (search extracts); SSWM septic tank factsheet (opened: 80 to 100 litres per person, two chambers, first about two thirds, emptied every 2 to 5 years); https://www.osha.gov/confined-spaces (opened). Tropical sludge and water use differ: engineer to confirm.

### mep-soakaway-design and mep-borehole
- **Too weak:** "15 to 30 m or more" and "15 m or more (30 m better)". 15 m is the US minimum for tanks and some soils; leach fields are commonly 30 m, Scotland asks 50 m, and distance must rise in sand, downhill or shallow aquifers.
- **Better:** "30 m or more from any well or borehole (yours and neighbours), more in sand, fractured rock or where the soakaway is uphill; 15 m is a bare minimum that some rules allow for watertight tanks. 5 m from buildings and boundaries. Pipe bottoms 1 m above groundwater." "3 to 5 m from buildings" should read "5 m".
- **Sources:** https://www.cdc.gov/drinking-water/safety/index.html (opened, 50 ft); New York fact sheet 6 (opened, 100 ft field, 50 ft tank); Scottish handbook 3.8 and 3.9 (opened, 50 m, 5 m, 1 m); https://epa.gov/septic/septic-systems-and-drinking-water (opened).

## Should be improved

### mep-earthing
- **Misleading:** "the RCD covers small houses with higher" understates it. Even a 10 ohm local earth passes only about 23 A at 230 V, so it will not trip a 20 A or 32 A breaker fast. On a TT (own rod) earth, an RCD is needed at any resistance.
- **Better:** "With your own rod, a 30 mA RCD is essential; the rod alone rarely trips a breaker. Below 200 ohms is a minimum for reliability, under about 10 a good target; test in the dry season." Getting a shock from a tap or fridge: switch off at the main and call an electrician.
- **Sources:** IET Wiring Matters TT earthing (opened); https://en.wikipedia.org/wiki/Earthing_system (opened).

### mep-hot-water
- **Too low:** "set 55 to 60°C". HSE says store at 60°C or more and reach 50°C at taps within a minute, with mixing valves at no more than 44°C for baths and showers of vulnerable people.
- **Better:** "Store at 60°C and blend down at the shower to about 41 to 44°C. Never block the safety valve."
- **Sources:** HSE hot and cold water pages (opened, OGL).

### mep-gas
- **Missing:** what to do when gas is smelt. Add: no switches or phones inside, close the valve if safe, open up, get out, call from outside, stay out of low places (LPG sinks).
- **Sources:** HSE LPG page (opened); several gas suppliers and Hong Kong EMSD (search extracts).

### mep-water-quality
- **Missing safety:** "wash and disinfect twice a year" without a confined-space warning. Add "clean from outside; never enter a tank alone; a trained crew tests the air". Dose if given: about 50 mg/l, roughly one litre of 5% bleach per 1,000 litres, then drain and rinse.
- **Sources:** OSHA confined spaces (opened); Minnesota Department of Health and Northern Health (search extracts).

### mep-battery
- **Weak:** "off bedroom walls" is about noise, not fire. Lithium banks should not be in bedrooms, living rooms, ceilings, under stairs or on escape routes; lead-acid vents hydrogen.
- **Sources:** Australian and UK guidance (search extracts, pages not openable); https://en.wikipedia.org/wiki/Lithium_iron_phosphate_battery (opened).

### mep-ev
- **Incomplete:** "its own RCD" should say the RCD type must suit smooth DC (type B, or type A with the charger's built-in DC detection), because DC can blind a basic RCD.
- **Source:** https://en.wikipedia.org/wiki/Residual-current_device (opened); check the charger maker and local rules.

### mep-solar-design
- **Optimistic for the coast:** the example uses 4.8 sun hours. Lagos June to August is nearer 4.4 to 4.5 (estimated). Use the worst month: 10 kWh gives about 3.0 kWp at 4.4, not 2.8. Add the cold Voc string check and DC shock warning.
- **Sources:** https://profilesolar.com/locations/Nigeria/Lagos/ (opened; estimates from NASA POWER data); Penn State AE 868 string sizing (opened).

### mep-inverter-ac
- **Too confident:** "saving roughly 30 to 50%". Tested savings ranged from about 18 to 47% in Riyadh (about 29% over the season) and 36 to 52% in Seoul, highest at part load, lowest when always flat out. Say "often 20 to 45%, most at part load".
- **Source:** https://www.mdpi.com/1996-1073/12/8/1489/htm (opened, CC BY).

### mep-testing
- **Add:** megger testing with electronics, inverters and RCDs disconnected, on an isolated circuit, by an electrician; nitrogen (never oxygen) for refrigerant pressure tests.
- **Source:** IET Wiring Matters insulation testing (opened, confirms 1 MΩ; gives no precautions). The precautions are general practice, not found on an opened page.

### mep-breaker
- **Add:** 2.5 mm² is only for a 32 A *ring*, never a 32 A radial; an RCD does not stop overload; pick breaking capacity (kA) above the fault level near a transformer.
- **Sources:** https://en.wikipedia.org/wiki/Ring_circuit and https://en.wikipedia.org/wiki/Circuit_breaker (opened).

## Checked and left alone
Arithmetic in mep-pump-size, mep-max-demand, mep-rainwater, mep-airflow and mep-duct-size is right; R32 as mildly flammable and LPG sinking agree with the sources.

## Not verified
- mep-sockets "0.6 m from sinks" and bathroom socket distances: only one (truncated) source on zones was read.
- mep-lift dimensions, mep-pool turnover, mep-med-gas, mep-server, mep-kitchen-vent: not studied this time.
