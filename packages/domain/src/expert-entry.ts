/**
 * Expert knowledge and its trained search, for the server only: the library and the weights are too heavy for a page,
 * so they are not part of the main entry.
 */
import { unpackMlp, unpackNet, type PackedMlp, type PackedTextNet } from './neural';
import type { ExpertModel, SearchDoc } from './expert';
import type { ExpertMethod } from './knowledge';
import packed from './expert-model.generated.json' with { type: 'json' };

export * from './knowledge';
export * from './expert';

/** A working method as a searchable document. */
export const methodDoc = (m: ExpertMethod): SearchDoc => ({ id: m.id, question: m.title, answer: m.steps.join(' '), tags: [m.discipline, ...m.needs.slice(0, 3)], source: 'seed', asks: m.asks, discipline: m.discipline });
/** The method an expert would follow, as short numbered text. */
export const methodText = (m: ExpertMethod) => `${m.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\nCheck: ${m.checks.join('; ')}.`;

let model: ExpertModel | null = null;
/** The trained model, unpacked once. */
export function expertModel(): ExpertModel {
  if (!model) {
    const p = packed as unknown as { version: string; answerAt: number; mean: number[]; std: number[]; net: PackedTextNet; ranker: PackedMlp };
    model = { version: p.version, answerAt: p.answerAt, mean: p.mean, std: p.std, net: unpackNet(p.net), ranker: unpackMlp(p.ranker) };
  }
  return model;
}
