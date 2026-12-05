/** Trains the expert search (encoder + ranker) and writes src/expert-model.generated.json. Run: pnpm train:ai */
import { writeModel } from './training/write-model';
import { SEED_EXAMPLES, SEED_KNOWLEDGE } from '../src/assistant-seed';
import { EXPERT_KNOWLEDGE } from '../src/knowledge';
import { OFF_TOPIC } from '../src/knowledge/offtopic';
import { trainExpert } from '../src/expert-train';
import { packMlp, packNet } from '../src/neural';
import type { SearchDoc } from '../src/expert';
const docs: SearchDoc[] = [...SEED_KNOWLEDGE, ...EXPERT_KNOWLEDGE]; const t0 = Date.now();
const seed = process.argv[3] === undefined ? undefined : Number(process.argv[3]);
if (seed !== undefined && (!Number.isSafeInteger(seed) || seed < 0 || seed >= 900000)) throw Error('Invalid development seed');
const { model, report } = trainExpert(docs, SEED_EXAMPLES, { encoder: seed === undefined ? undefined : { seed }, folds: [0, 1, 2, 3, 4], offTopic: [...SEED_EXAMPLES.filter((e) => e.intent === 'out_of_scope').map((e) => e.text), ...OFF_TOPIC], version: 'expert.v2', log: (m) => console.log(m, `${Math.round((Date.now() - t0) / 1000)}s`) });
console.log(report);
writeModel(new URL('../src/expert-model.generated.json', import.meta.url), { version: model.version, answerAt: model.answerAt, mean: model.mean, std: model.std, net: packNet(model.net), ranker: packMlp(model.ranker) }, process.argv[2]);
