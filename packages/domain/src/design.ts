/**
 * AI-first build flow: plot → brief → generated designs → 3D geometry → bill of materials.
 *
 * Everything here is pure and deterministic so it runs in the browser (live 3D as the user types) and on the
 * server (sourcing, saved projects) with identical results. Units are metres. Plan coordinates: x runs along the
 * plot frontage (left to right seen from the street), y runs from the front boundary (y = 0) to the rear.
 *
 * Generated designs are CONCEPT designs. They are checked against the planning and building rules an architect
 * checks first (setbacks, coverage, room sizes, light and ventilation, circulation, stairs), but they are not
 * stamped construction drawings; the user is always told so and offered an architect.
 *
 * All rule values live in DesignConfig, which belongs to the market pack. The defaults below are [Proposed]
 * placeholders until a market's code (for Nigeria, the National Building Code and state planning rules) is
 * confirmed by a registered architect.
 */

import { finish } from './design/assemble';
import { arrange, bandLength, baseWidth, layBand } from './design/bands';
import { cmInside, roundRect, shared } from './design/geometry';
import { HOME_FILLER, breakRow, item, liftItem, pauseItem, programme, programmeFor, type Filler, type Item } from './design/programme';
import { siteFrame } from './design/site';
import type { Placed } from './design/types';
import { openLivingBoundary } from './design/walls';

export { HABITABLE, WET, DEFAULT_DESIGN_CONFIG, DEFAULT_BRIEF, STARTING_BRIEF, ROOF_OPTIONS, ROOF_FINISHES, ROOF_COLOURS, roofHex, MATERIALS } from './design/types';
export type { RoomKind, RuledKind, RoomRule, DesignConfig, MaterialFactors, Plot, DesignBrief, RoofKind, RoofFinish, RoofColour, Rect, Room, Glazing, ElementKind, MaterialKey, ArchElement, BlockFinish, Block, ArchitectReview, Wall, PassageStyle, Opening, Roof, DesignCheckStatus, DesignCheck, DesignPlanning, Design, DesignResult } from './design/types';
export { FT, parsePlotSize, validPlot, suggestedBathrooms, normaliseBrief, typeOf } from './design/brief';
export { pointInPolygon, rectInPolygon } from './design/geometry';
export { flatAreaM2, requiredRooms } from './design/programme';
export { ensuiteName } from './design/bands';
export { buildingLines, sizedConfig, scaleRooms, siteFrame, siteLimits } from './design/site';
export { loggias } from './design/architecture';
export { checkDesign, underlitRooms, hasMasterEnsuite } from './design/checks';
export { reviewDesign } from './design/review';
export { conceptFor, designDigest, applyAiReview } from './design/concept';
export type { AiArchitectReview, DesignConcept } from './design/concept';
export { assembleFromRooms, storeyWord, describeBuilding, rebuildDesign } from './design/assemble';
export { MAX_DESIGNS, generateDesigns, candidateDesigns, tooMuch, CONCEPT_FORMS, CONCEPT_EMPHASES, directionalCandidates } from './design/generate';
export type { ConceptDirection } from './design/generate';
export { loggiaColumns, PORCH_DROP_M, solidsFor } from './design/solids';
export type { Solid } from './design/solids';
export { isVerticalPlane, planeArea, roofPitchDeg, roofParts, roofPlanes } from './design/roofs';
export type { RoofPlane } from './design/roofs';
export { billOfMaterials } from './design/materials';
export type { MaterialLine } from './design/materials';
export { readBriefText } from './design/brief-text';
export type { BuildIntent, BriefReading } from './design/brief-text';

/** Bumped whenever the generator changes what it produces, so cached AI reviews of old designs are not reused. */
export const DESIGN_ENGINE_VERSION = 'design-2026.12zd';

/**
 * @internal The parts the free-form solver (`solver.ts`) builds with: the room programme, band layout, site frame and
 * the shared finishing pipeline (walls, openings, checks, review). Not a public API.
 */
export const ENGINE = { item, programme, layBand, arrange, siteFrame, cmInside, finish, bandLength, baseWidth, HOME_FILLER, roundRect, liftItem, shared, openLivingBoundary, programmeFor, breakRow, pauseItem };
/** @internal */ export type EngineItem = Item;
/** @internal */ export type EngineFiller = Filler;
/** @internal */ export type EnginePlaced = Placed;
