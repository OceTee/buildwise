import { ARCHITECTURE_KNOWLEDGE } from './architecture';
import { ARCHITECTURE_LESSONS, ARCHITECTURE_METHODS, ARCHITECTURE_STUDIED } from './architecture-lessons';
import { BUILDING_KNOWLEDGE } from './building';
import { BUILDING_LESSONS, BUILDING_METHODS, BUILDING_STUDIED } from './building-lessons';
import { MEP_KNOWLEDGE } from './mep';
import { MEP_LESSONS, MEP_METHODS, MEP_STUDIED } from './mep-lessons';
import type { ExpertDoc, ExpertMethod, Studied } from './types';

export type { Discipline, ExpertDoc, ExpertMethod, Studied } from './types';
export { ARCHITECTURE_KNOWLEDGE, ARCHITECTURE_LESSONS, BUILDING_KNOWLEDGE, BUILDING_LESSONS, MEP_KNOWLEDGE, MEP_LESSONS };

/** The expert library: architecture, building and structure, and MEP and HVAC, with the lessons studied from free courses. */
export const EXPERT_KNOWLEDGE: ExpertDoc[] = [...ARCHITECTURE_KNOWLEDGE, ...BUILDING_KNOWLEDGE, ...MEP_KNOWLEDGE, ...ARCHITECTURE_LESSONS, ...BUILDING_LESSONS, ...MEP_LESSONS];
/** How an expert goes about a task, step by step. */
export const EXPERT_METHODS: ExpertMethod[] = [...ARCHITECTURE_METHODS, ...BUILDING_METHODS, ...MEP_METHODS];
/** Every course, manual and page the lessons were learned from (docs/training/sources.md lists them). */
export const STUDIED: Studied[] = [...ARCHITECTURE_STUDIED, ...BUILDING_STUDIED, ...MEP_STUDIED];
