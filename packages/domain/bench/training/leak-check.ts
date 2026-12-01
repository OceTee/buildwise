import { join } from 'node:path';
import { SEED_EXAMPLES, SEED_KNOWLEDGE } from '../../src/assistant-seed';
import { EXPERT_KNOWLEDGE, EXPERT_METHODS } from '../../src/knowledge';
import { OFF_TOPIC } from '../../src/knowledge/offtopic';
import { caseFiles, normalize, readRows, stateDir } from './files';
type Item = {id: string; turns: string[]};
function grams(s: string) {
  const t = ' ' + normalize(s) + ' ';
  return new Set(Array.from({length: Math.max(1,t.length-2)}, (_,i) => t.slice(i,i+3)));
}
const training: {id:string; grams:Set<string>}[] = [];
function add(id: string, text: string) { training.push({id, grams: grams(text)}); }
for (const d of SEED_KNOWLEDGE) add(d.id,d.question);
for (const d of EXPERT_KNOWLEDGE) [d.question,...d.asks].forEach((v,i)=>add(d.id+'/'+i,v));
for (const d of EXPERT_METHODS) [d.title,...d.asks].forEach((v,i)=>add(d.id+'/'+i,v));
SEED_EXAMPLES.forEach((e,i)=>add('intent/'+i,e.text));
OFF_TOPIC.forEach((t,i)=>add('outside/'+i,t));
for (const file of caseFiles(join(stateDir,'dev'))) for (const c of readRows<Item>(file)) c.turns.forEach((v,i)=>add(c.id+'/'+i,v));
const ids = new Set<string>();
let hits = 0;
for (const file of caseFiles(join(stateDir,'sealed'))) for (const c of readRows<Item>(file)) for (const turn of c.turns) {
  const q = grams(turn);
  for (const t of training) {
    if (Math.min(t.grams.size,q.size) <= 0.6*Math.max(t.grams.size,q.size)) continue;
    let common = 0;
    for (const g of q) if (t.grams.has(g)) common++;
    if (common / (q.size + t.grams.size - common) > 0.6) { hits++; ids.add(t.id); }
  }
}
console.log(JSON.stringify({hits,trainingIds:[...ids].sort()}));
if (hits) process.exitCode=1;
