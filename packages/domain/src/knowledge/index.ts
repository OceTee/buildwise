import { ARCHITECTURE_KNOWLEDGE } from './architecture';
import { BUILDING_KNOWLEDGE } from './building';
import { MEP_KNOWLEDGE } from './mep';
import type { ExpertDoc } from './types';

export type { Discipline, ExpertDoc } from './types';
export { ARCHITECTURE_KNOWLEDGE, BUILDING_KNOWLEDGE, MEP_KNOWLEDGE };

/** The expert library: architecture, building and structure, and MEP and HVAC. */
export const EXPERT_KNOWLEDGE: ExpertDoc[] = [...ARCHITECTURE_KNOWLEDGE, ...BUILDING_KNOWLEDGE, ...MEP_KNOWLEDGE];
