import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const root=fileURLToPath(new URL('../',import.meta.url));
export const stages={
  standard:['server:rubric-risks reference-coverage scale-notices reference-images','worker:rubric-review'],
  map:['worker:map-arbitration sheet-evidence pair-contract template-question-map template-question-pages'],
  read:['worker:choice-revision cross-page column-check paired row-ink ambiguous-zero'],
  score:['worker:score-conflict score-recovery local-review conflicting-reads','server:score working-score essay-absence'],
  mark:['worker:mark-budget answer-region answer-zones','server:column-views visual-review'],
  save:['server:manual-review review-gate homework performance-report','worker:save-recovery final-gates'],
  provider:['worker:@agent-provider']
};
const digest=path=>createHash('sha256').update(readFileSync(root+path)).digest('hex');
export function runStage(stage){
  if(!Object.hasOwn(stages,stage))throw Error('未知阶段');
  const files=stages[stage].flatMap(list=>{
    const [base,tests]=list.split(':');
    return tests.split(' ').map(name=>base+'/test/'+(name.startsWith('@')?name.slice(1):'timed-'+name)+'.test.'+(base==='server'?'js':'mjs'));
  });
  const result=spawnSync(process.execPath,['--test','--test-concurrency=2',...files],{cwd:root,encoding:'utf8'});
  const fields=Object.fromEntries([...String(result.stdout).matchAll(/^# (tests|pass|fail|skipped|cancelled|todo) (\d+)$/gm)].map(m=>[m[1],Number(m[2])]));
  return {stage,files:files.length,testsHash:createHash('sha256').update(files.map(digest).join()).digest('hex'),...fields,
    passed:result.status===0&&fields.tests>0&&fields.tests===fields.pass};
}
const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function same(a,b){
  const x=a.source,y=b.source;
  return x&&y&&a.full&&b.full&&x.photos===y.photos&&x.photos>0&&
    sha(x.pdf)&&x.pdf===y.pdf&&sha(x.blank?.sha256)&&x.blank.sha256===y.blank?.sha256&&
    x.standards?.length>0&&x.standards.every(sha)&&x.standards.join()===y.standards?.join();
}
export function compare(a,b){
  if(!same(a,b))throw Error('作业、底稿、标准或范围缺少同源证据');
  const ready=[a,b].every(d=>d.status==='ready'&&d.groups>0&&d.items>0&&d.groups===a.groups);
  const paired=ready&&sha(a.source.order)&&a.source.order===b.source.order;
  function index(d){
    const byId=new Map();
    for(const g of d.byGroup||[])for(const row of g.rows){
      const key=JSON.stringify([g.no,row[2]]);
      byId.set(key,byId.has(key)?null:row);
    }
    return byId;
  }
  let comparable=0,different=0;
  if(paired){
    const prior=index(a);
    for(const [k,r] of index(b)){
      const p=prior.get(k);
      if(!p||!r||!Number.isFinite(p[3])||p[3]!==r[3]||![p[4],r[4]].every(Number.isFinite))continue;
      comparable++;
      if(p[4]!==r[4])different++;
    }
  }
  const metric=d=>{
    const c=d.calls,known=c?.count>0&&[c.input,c.output].every(v=>v?.known===c.count&&v.unknown===0&&Number.isFinite(v.sum));
    return {models:d.models,workers:d.workers,status:d.status,gate:d.gate,serverMs:d.serverMs??null,
      webMs:d.teacherSubmit?d.wallMs:null,peakHostMiB:d.memory?.peak_host_used_mib??null,
      workerMiB:d.memory?.peak_worker_rss_mib??null,calls:c?.count??null,tokens:known?c.input.sum+c.output.sum:null,
      scoredRate:ready?d.scored/d.items:null,totals:ready?d.totalled:null,pending:ready?d.reviewCount:null,
      teacherAgreement:ready&&d.truth>0&&Number.isInteger(d.agreements)?d.agreements/d.truth:null};
  };
  return {before:metric(a),after:metric(b),ready,paired,comparable:paired?comparable:null,
    different:paired?different:null,machineAgreement:comparable?(comparable-different)/comparable:null};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [command='all',...args]=process.argv.slice(2);
  if(command==='compare'){
    const read=(file,id)=>{
      const data=readFileSync(file);
      return JSON.parse(file.endsWith('.gz')?gunzipSync(data):data).batches.find(v=>v.id===id);
    };
    console.log(JSON.stringify(compare(read(args[0],args[1]),read(args[2],args[3]))));
  }else{
    const versions=['worker/domestic-worker.mjs','worker/agent-provider.mjs','worker/timed-rubric-review.mjs',
      'worker/timed-template-question-map.mjs','server/src/timed-rubric.js','server/src/timed-rubric-findings.js',
      'worker/prompts/timed-rubric-v7.txt','worker/timed-rubric-v5.schema.json'];
    console.log(JSON.stringify({local:Object.fromEntries(versions.map(f=>[f,digest(f)]))}));
    for(const key of command==='all'?Object.keys(stages):[command]){
      const report=runStage(key);console.log(JSON.stringify(report));
      if(!report.passed)process.exitCode=1;
    }
  }
}
