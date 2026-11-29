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
