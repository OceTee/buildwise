import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { readRows, root, stateDir } from './files';

const git=(...args:string[])=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
if(git('rev-parse','--show-toplevel')!=='/home/tenix/wt/kolenest-training' ||
   git('branch','--show-current')!=='ai-training' || git('remote','get-url','--push','origin')!=='no-push') throw Error('Wrong clone, branch or push URL');
const state=JSON.parse(readFileSync(join(stateDir,'state.json'),'utf8'));
for(const file of ['expert-model.generated.json','layout-policy.generated.json']) {
  const data=readFileSync(join(root,'packages/domain/src',file));
  JSON.parse(data.toString('utf8'));
  if(createHash('sha256').update(data).digest('hex')!==state.modelSha256[file]) throw Error('Model hash mismatch: '+file);
}
for(const file of ['journal','scoreboard','claims','rejected']) readRows(join(stateDir,file+'.jsonl'));
if(state.lastGoodTag) {
  if(git('rev-parse','train-good')!==git('rev-parse',state.lastGoodTag)) throw Error('Good tags disagree');
  if(state.lastGoodCommit && git('rev-parse',state.lastGoodTag)!==state.lastGoodCommit) throw Error('Good tag and commit disagree');
}
console.log(JSON.stringify({step:state.step,phase:state.phase,pause:existsSync(join(stateDir,'PAUSE')),integrity:'passed'}));
