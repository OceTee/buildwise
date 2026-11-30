import type { KnowledgeDoc } from '../assistant';

/** The fields of expertise the assistant draws on. */
export type Discipline = 'architecture' | 'building' | 'mep';

/** A knowledge answer with other ways people ask it: the asks train the question search, and are never shown. */
export interface ExpertDoc extends KnowledgeDoc { discipline: Discipline; asks: string[] }

/** id, question, answer, tags (comma separated), other ways of asking (| separated). */
export type Row = [id: string, question: string, answer: string, tags: string, asks: string];

export const expertDocs = (discipline: Discipline, rows: Row[]): ExpertDoc[] => rows.map(([id, question, answer, tags, asks]) => ({
  id, question, answer, tags: tags.split(',').map((t) => t.trim()), source: 'seed', discipline, asks: asks.split('|').map((a) => a.trim()).filter(Boolean),
}));

/** Where a lesson was learned: studied for its principles and written here in our own words, never copied. */
export interface Studied { title: string; by: string; url: string; licence: string }

/**
 * A working method: how an expert goes about a task, step by step, with the checks that catch mistakes. The assistant
 * reasons through these instead of answering from one fact.
 */
export interface ExpertMethod {
  id: string;
  discipline: Discipline;
  title: string;
  /** When to use it, and how people ask for it (trains the search, never shown). */
  asks: string[];
  /** What to find out first. */
  needs: string[];
  steps: string[];
  /** How to know the answer is right. */
  checks: string[];
  /** The mistakes people make. */
  mistakes: string[];
  studied: Studied[];
}
