/** Aggregate measurements only. No prompt, reply or failed example is emitted. */
import { statSync } from 'node:fs';
import { join } from 'node:path';
import blind from '../../test/fixtures/expert-blind.json' with { type: 'json' };
import { evaluateIntentModel, respond } from '../../src/assistant';
import { evaluateAssistant, evaluateConversations, ASSISTANT_EVAL_BLIND, type EvalReport } from '../../src/assistant-eval';
import { SEED_TESTS } from '../../src/assistant-seed';
import { BUILDING_TYPES, BUILDING_TYPE_KEYS } from '../../src/building';
import { generateDesigns } from '../../src/design';
import { walkThrough } from '../../src/design-walk';
import { linkProblems } from '../../src/links';
import { EXPERT_METHODS, expertIndex, expertModel, methodDoc, searchExpert } from '../../src/expert-entry';
import { seededRandom } from '../../src/solver';
import { remixGallery } from '../../src/remix';
import { randomCase, randomRecipe, attempt } from '../policy-data';
import { createBrain } from './brain';
import { root } from './files';

const seed = Number(process.argv[2] ?? 99);
if (!Number.isInteger(seed) || seed < 0 || seed >= 900000) throw Error('Invalid development seed');
// Match the historical expert totals harness. Sealed cases also exercise working methods.
const brain = createBrain(false);
const model = expertModel();
const bins = Array.from({length:10},()=>({n:0,right:0,sure:0}));
const times: number[] = [];
function searchSet(set: string) {
  let total=0, first=0, three=0, direct=0, correctDirect=0, replyRight=0, outside=0, outsideAnswered=0, unknown=0, unknownAnswered=0;
  for (const q of blind.filter(q=>q.set===set)) {
    const hits = brain.expert!.find(q.text,3);
    const top = hits[0];
    const sure = top?.sure ?? 0;
    const answered = sure >= model.answerAt;
    const acceptable: string[] = q.answers;
    const hit = hits.some(h=>acceptable.includes(h.doc.id));
    const start = performance.now();
    const result = respond(brain,q.text,{plot:null,brief:{}});
    times.push(performance.now()-start);
    if (acceptable.length) {
      total++;
      const right = !!top && acceptable.includes(top.doc.id);
      first+=Number(right); three+=Number(hit);
      direct+=Number(answered); correctDirect+=Number(answered && right);
      replyRight+=Number(acceptable.includes(result.knowledgeId ?? ''));
      const bin=bins[Math.min(9,Math.floor(sure*10))]!;
      bin.n++; bin.right+=Number(hit); bin.sure+=sure;
    } else if(q.discipline==='outside') { outside++; outsideAnswered+=Number(answered); }
    else {unknown++; unknownAnswered+=Number(answered);}
  }
  return {total,first,three,direct,correctDirect,replyRight,outside,outsideAnswered,unknown,unknownAnswered};
}
const lookup=searchSet('simple'), hard=searchSet('hard');
const mx = expertIndex(EXPERT_METHODS.map(methodDoc),model.net);
let methodTotal=0, methodFirst=0, methodTwo=0;
for (const q of blind.filter(q=>q.methods.length)) {
  const hits=searchExpert(mx,model,q.text,2);
  const accepted:string[]=q.methods;
  methodTotal++; methodFirst+=Number(accepted.includes(hits[0]?.doc.id ?? '')); methodTwo+=Number(hits.some(h=>accepted.includes(h.doc.id)));
}
function totals(r:EvalReport) {return {checks:r.checks,passed:r.passed};}
const buildings = Object.fromEntries(BUILDING_TYPE_KEYS.map(type=>{
  const range=BUILDING_TYPES[type].storeys;
  let cases=0,passing=0,links=0,stops=0;
  for(const [widthM,depthM] of [[12,30],[15.24,30.48],[18.29,36.58],[30,45],[40,60]] as const) {
    for(const storeys of new Set([range.min,Math.round((range.min+range.max)/2),range.max])) {
      const ds=generateDesigns({widthM,depthM},{type,storeys}).designs.filter(d=>d.checks.every(c=>c.status!=='fail'));
      cases++; passing+=Number(ds.length>0);
      for(const d of ds) {links+=linkProblems(d).length; stops+=walkThrough(d).findings.filter(f=>f.level==='stop').length;}
    }
  }
  return [type,{cases,passing,links,stops}];
}));
// Include every building type in the seeded sweep, independently of the fixed plot grid.
function sampledBuildings() {
  const rng = seededRandom(seed);
  return Object.fromEntries(BUILDING_TYPE_KEYS.map(type => {
    const limits = BUILDING_TYPES[type].storeys;
    let passed = 0, linkIssues = 0, walkStops = 0;
    const count = 12;
    for (let i = 0; i < count; i++) {
      const plot = { widthM: 12 + Math.floor(rng() * 29), depthM: 24 + Math.floor(rng() * 37) };
      const storeys = limits.min + Math.floor(rng() * (limits.max - limits.min + 1));
      const result = generateDesigns(plot, { type, storeys });
      const designs = result.designs.filter(d => d.checks.every(c => c.status !== 'fail'));
      passed += Number(designs.length > 0);
      for (const d of designs) {
        linkIssues += linkProblems(d).length;
        walkStops += walkThrough(d).findings.filter(f => f.level === 'stop').length;
      }
    }
    return [type, { count, passed, linkIssues, walkStops }];
  }));
}
function solver() {
  const rng=seededRandom(seed===99?5:seed);
  const groups:Record<string,{attempts:number;passed:number}>={};
  let passed=0;
  for(let i=0;i<4000;i++) {
    const {plot,brief}=randomCase(rng);
    const recipe=randomRecipe(rng,brief.storeys);
    const ok=attempt(plot,brief,recipe,Math.floor(rng()*1e9)).ok;
    const key=brief.storeys+'/'+recipe.arrangement;
    const g=groups[key]??={attempts:0,passed:0};
    g.attempts++; g.passed+=Number(ok); passed+=Number(ok);
  }
  return {attempts:4000,passed,groups};
}
function gallery() {
  const rng=seededRandom(seed);
  let options=0,empty=0,score=0;
  const cases=Array.from({length:30},()=>randomCase(rng));
  const start=performance.now();
  for(const [i,c] of cases.entries()) {
    const p=remixGallery(c.plot,c.brief,{}, {seed:1000+i,guide:true,budget:700});
    options+=p.options.length; empty+=Number(!p.options.length);
    for(const o of p.options) score+=o.design.review.score;
  }
  return {pages:30,optionsPerPage:options/30,empty,meanScore:score/Math.max(1,options),ms:performance.now()-start};
}
times.sort((a,b)=>a-b);
const modelBytes=(file:string)=>statSync(join(root,'packages/domain/src',file)).size;
console.log(JSON.stringify({seed,lookup,hard,methods:{total:methodTotal,first:methodFirst,two:methodTwo},
  calibrationError:bins.reduce((n,b)=>n+Math.abs(b.right-b.sure),0)/(lookup.total+hard.total),
  replyMs:{p50:times[Math.ceil(times.length*.5)-1],p95:times[Math.ceil(times.length*.95)-1]},
  intent:evaluateIntentModel(brain.model,SEED_TESTS),assistant:totals(evaluateAssistant(brain)),assistantBlind:totals(evaluateAssistant(brain,ASSISTANT_EVAL_BLIND)),conversations:totals(evaluateConversations(brain)),
  buildings,sampledBuildings:sampledBuildings(),solver:solver(),gallery:gallery(),bytes:{expert:modelBytes('expert-model.generated.json'),layout:modelBytes('layout-policy.generated.json')}
}));
