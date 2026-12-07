/**
 * The design engine's public face (the engine lives in `design/`, one module per stage): plot → brief → designs → 3D →
 * bill of materials. Pure and deterministic, so the browser and the server get identical results. Metres; x runs along
 * the frontage, y from the front boundary (y = 0) to the rear. Designs are CONCEPT designs, checked against the rules an
 * architect checks first but never stamped drawings. Rule values live in the market pack's DesignConfig; the defaults
 * are [Proposed] until a registered architect confirms the market's code.
 */

import { finish } from './design/assemble';
import { arrange, bandLength, baseWidth, layBand } from './design/bands';
import { cmInside, roundRect, shared } from './design/geometry';
import { HOME_FILLER, breakRow, item, liftItem, pauseItem, programme, programmeFor, type Filler, type Item } from './design/programme';
import { siteFrame } from './design/site';
import type { Placed } from './design/types';
import { openLivingBoundary } from './design/walls';

export {
  HABITABLE, WET, DEFAULT_DESIGN_CONFIG, DEFAULT_BRIEF, STARTING_BRIEF, ROOF_OPTIONS, ROOF_FINISHES, ROOF_COLOURS, roofHex, MATERIALS,
} from './design/types';
export type {
  RoomKind, RuledKind, RoomRule, DesignConfig, MaterialFactors, Plot, DesignBrief, RoofKind, RoofFinish, RoofColour, Rect, Room, Glazing,
  ElementKind, MaterialKey, ArchElement, BlockFinish, Block, ArchitectReview, Wall, PassageStyle, Opening, Roof, DesignCheckStatus, DesignCheck,
  DesignPlanning, Design, DesignResult,
} from './design/types';
export { FT, parsePlotSize, validPlot, suggestedBathrooms, normaliseBrief, typeOf } from './design/brief';
export { pointInPolygon, rectInPolygon } from './design/geometry';
export { flatAreaM2, requiredRooms } from './design/programme';
export { ensuiteName } from './design/bands';
export { buildingLines, sizedConfig, scaleRooms, siteFrame, siteLimits } from './design/site';
export { loggias } from './design/architecture';
export { checkDesign, underlitRooms, hasMasterEnsuite } from './design/checks';
export { reviewDesign } from './design/review';
export { conceptFor, designDigest, applyAiReview, type AiArchitectReview, type DesignConcept } from './design/concept';
export { assembleFromRooms, storeyWord, describeBuilding, rebuildDesign } from './design/assemble';
export {
  MAX_DESIGNS, generateDesigns, candidateDesigns, tooMuch, CONCEPT_FORMS, CONCEPT_EMPHASES, directionalCandidates, type ConceptDirection,
} from './design/generate';
export { loggiaColumns, PORCH_DROP_M, solidsFor, type Solid } from './design/solids';
export { isVerticalPlane, planeArea, roofPitchDeg, roofParts, roofPlanes, type RoofPlane } from './design/roofs';
export { billOfMaterials, type MaterialLine } from './design/materials';
export { readBriefText, type BuildIntent, type BriefReading } from './design/brief-text';

/** Bumped whenever the generator changes what it produces, so cached AI reviews of old designs are not reused. */
export const DESIGN_ENGINE_VERSION = 'design-2026.12zd';

/** @internal What the free-form solver (`solver.ts`) builds with. Not a public API. */
export const ENGINE = {
  item, programme, layBand, arrange, siteFrame, cmInside, finish, bandLength, baseWidth, HOME_FILLER, roundRect, liftItem, shared,
  openLivingBoundary, programmeFor, breakRow, pauseItem,
};
/** @internal */ export type EngineItem = Item;
/** @internal */ export type EngineFiller = Filler;
/** @internal */ export type EnginePlaced = Placed;
