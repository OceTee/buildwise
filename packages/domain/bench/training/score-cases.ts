import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { respond, type AssistantState } from '../../src/assistant';
import { generateDesigns, type DesignBrief, type Plot } from '../../src/design';
import { type DesignEdit } from '../../src/design-edit';
import { walkThrough } from '../../src/design-walk';
import { linkProblems } from '../../src/links';
import { remixGallery } from '../../src/remix';
import { nudge, readFollowUp, readRoomRequests, tryRoomRequest, type RoomRequest } from '../../src/room-request';
import { createBrain } from './brain';
import { atomicJson, caseFiles, normalize, readRows, root, stateDir } from './files';
type Expectation = {minDesigns?:number;maxDesigns?:number;zeroLinkProblems?:boolean;zeroWalkStops?:boolean;
  storeys?:number;type?:string;minBedrooms?:number;brief?:Partial<DesignBrief>};
type Case = {id:string;area:number;kind:string;turns:string[];must:string[][];mustNot:string[];seed?:number;plot?:Plot;brief?:Partial<DesignBrief>;expect?:Expectation};
const set=process.argv[2] ?? 'dev';
if(!['dev','A','V'].includes(set)) throw Error('Choose dev, A or V');
if(set==='V' && !['setup','consolidation'].includes(process.argv[3]??'')) throw Error('Vault is reserved for baseline and consolidation');
const brain=createBrain();
function matches(text:string,c:Case) {
  const words=' '+normalize(text)+' ';
  const has=(s:string)=>normalize(s) ? words.includes(' '+normalize(s)+' ') : text.includes(s);
  return c.must.every(group=>group.some(has)) && !c.mustNot.some(has);
}
function roomText(c:Case) {
  const base=generateDesigns(c.plot??{widthM:30,depthM:45},c.brief??{type:'bungalow',bedrooms:3}).designs[0];
  if(!base) return '';
  let design = base;
  let edits: DesignEdit[] = [];
  let last: { before: typeof design; edits: DesignEdit[]; requests: RoomRequest[]; name: string } | undefined;
  let result = '';
  for (const text of c.turns) {
    const follow = last ? readFollowUp(text) : null;
    if (last && follow === 'undo') {
      design = last.before;
      edits = last.edits;
      result = last.name + ' is back as it was.';
      last = undefined;
      continue;
    }
    let requests: RoomRequest[];
    if (last && follow) {
      requests = last.requests.map(q => nudge(q, follow === 'more'));
    } else {
      const reading = readRoomRequests(text, design, last?.requests.at(-1)?.rooms[0]);
      if (reading.kind === 'which') {
        result = 'Which room do you mean? ' + reading.options.map(o => o.name).join(', ');
        continue;
      }
      // Nothing to change, or a whole-house request (the house tools answer that, not a room change).
      if (reading.kind !== 'change') {
        result = '';
        continue;
      }
      requests = reading.requests;
    }
    // BuildWizard undoes a complete message, including all its successful wall moves.
    const before = design;
    const previousEdits = edits;
    const messages: string[] = [];
    for (const request of requests.slice(0, 6)) {
      const change = tryRoomRequest(base, edits, request);
      messages.push(change.message);
      if (change.ok) {
        edits = [...edits, ...change.edits];
        design = change.design;
        last = { before, edits: previousEdits, requests, name: change.name };
      }
    }
    result = messages.join(' ');
  }
  return result;
}
function score(c:Case):boolean {
  if(c.kind==='design') {
    if(!c.plot || !c.brief || !Number.isInteger(c.seed) || (set!=='dev' && c.seed!<900000) || !c.expect) throw Error('Invalid design input');
    const ds=remixGallery(c.plot,c.brief,{}, {seed:c.seed!}).options.map(o=>o.design);
    const e=c.expect;
    return ds.length>=(e.minDesigns??0) && ds.length<=(e.maxDesigns??Infinity) && ds.every(d=>
      d.checks.every(ch=>ch.status!=='fail') && (!e.zeroLinkProblems || linkProblems(d).length===0) &&
      (!e.zeroWalkStops || walkThrough(d).ok) && (e.storeys===undefined || d.storeys===e.storeys) &&
      (e.type===undefined || d.brief.type===e.type) &&
      d.rooms.filter(r=>r.kind==='bedroom'||r.kind==='master').length>=(e.minBedrooms??0));
  }
  if(c.kind==='room') return matches(roomText(c),c);
  let state:AssistantState={plot:c.plot??null,brief:c.brief??{}}, reply='', route='';
  for(const turn of c.turns) {
    const r=respond(brain,turn,state);
    const features=[...new Set([...(state.brief.features??[]),...(r.brief.features??[])])];
    state={plot:r.plot??state.plot,brief:{...state.brief,...r.brief,...(features.length?{features}:{})}};
    reply=r.reply; route=r.route;
  }
  return Object.entries(c.expect?.brief??{}).every(([k,v])=>state.brief[k as keyof DesignBrief]===v) &&
    matches(c.kind==='route'?route+' '+reply:reply,c);
}
const dir=join(stateDir,...(set==='dev'?['dev']:['sealed',set]));
const tmp=join(stateDir,'candidates');mkdirSync(tmp,{recursive:true});
const previousFile=join(stateDir,'paired-'+set+'.json');
const previous:Record<string,{ok:boolean}>=existsSync(previousFile)?JSON.parse(readFileSync(previousFile,'utf8')):{};
const paired:Record<string,{ok:boolean;area:number;honesty:boolean}>={};
const totals:Record<string,{total:number;right:number;honesty:number;honestRight:number;fixes:number;breaks:number;honestyBreaks:number}>={};
if (set !== 'dev') {
  const tree = execFileSync('git', ['rev-parse', 'HEAD:training-state/sealed/' + set], {cwd:root,encoding:'utf8'}).trim();
  const ledger = join(stateDir, 'sealed-reads.jsonl');
  const count = existsSync(ledger) ? readRows<{tree:string}>(ledger).filter(r=>r.tree===tree).length : 0;
  if (set === 'A' && count >= 10) throw Error('Retire active set A before scoring again');
  appendFileSync(ledger, JSON.stringify({set,tree,read:count+1,time:new Date().toISOString()})+'\n');
}
for(const file of caseFiles(dir)) for(const c of readRows<Case>(file)) {
  if(!c.turns.length || !Array.isArray(c.must) || !Array.isArray(c.mustNot) || (!c.must.length&&!c.expect)) throw Error('Invalid case structure');
  const key=createHash('sha256').update(JSON.stringify(c)).digest('hex');
  if(key in paired) throw Error('Duplicate case');
  const ok=score(c), honesty=c.kind==='ask'||c.kind==='refuse';
  paired[key]={ok,area:c.area,honesty};
  const t=totals[c.area]??={total:0,right:0,honesty:0,honestRight:0,fixes:0,breaks:0,honestyBreaks:0};
  t.total++;t.right+=Number(ok);t.honesty+=Number(honesty);t.honestRight+=Number(honesty&&ok);
  if(previous[key]) {
    t.fixes+=Number(ok&&!previous[key].ok);t.breaks+=Number(!ok&&previous[key].ok);t.honestyBreaks+=Number(!ok&&previous[key].ok&&honesty);
  }
}
if(set!=='dev' && (Object.keys(totals).length!==31 || Object.values(totals).some(t=>t.total<10 || t.honesty<t.total/5))) throw Error('Sealed set lacks coverage');
atomicJson(join(tmp,'paired-'+set+'.json'),paired);
console.log(JSON.stringify(totals));
