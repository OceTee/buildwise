import { buildBrain, trainIntentModel } from '../../src/assistant';
import { SEED_EXAMPLES, SEED_KNOWLEDGE } from '../../src/assistant-seed';
import { EXPERT_KNOWLEDGE, EXPERT_METHODS, methodDoc, methodText, expertIndex, expertModel, searchExpert } from '../../src/expert-entry';

export function createBrain(includeMethods = true) {
  const model = expertModel();
  const docs = [...SEED_KNOWLEDGE, ...EXPERT_KNOWLEDGE];
  const index = expertIndex(docs, model.net);
  const brain = buildBrain(trainIntentModel(SEED_EXAMPLES, '2026-11-30'), [], docs);
  brain.expert = { answerAt: model.answerAt, find: (text, limit) => searchExpert(index, model, text, limit) };
  if (includeMethods) {
    const methods = expertIndex(EXPERT_METHODS.map(methodDoc), model.net);
    const byId = new Map(EXPERT_METHODS.map(method => [method.id, method]));
    brain.expert.methods = (text, limit = 1) => searchExpert(methods, model, text, limit)
      .map(h => ({ title: h.doc.question, text: methodText(byId.get(h.doc.id)!), prob: h.prob }));
  }
  return brain;
}
