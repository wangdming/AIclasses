import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';

const here=path.dirname(fileURLToPath(import.meta.url));
const manifest=JSON.parse(await fs.readFile(path.join(here,'features.json'),'utf8'));
const features=new Map(manifest.features.map(item=>[item.key,item]));
const sha=/^[a-f0-9]{64}$/;

export async function readJsonl(file){
  const body=await fs.readFile(file,'utf8');
  return body.split(/\r?\n/).filter(line=>line.trim()).map((line,index)=>{
    try{return JSON.parse(line);}catch{throw new Error(`${file}:${index+1} 不是 JSON`);}
  });
}

export function validateCase(item){
  if(!item||typeof item!=='object'||!/^eval-[a-z0-9-]{8,80}$/.test(item.id||''))throw new Error('评测案例 ID 无效');
  const feature=features.get(item.feature);
  if(!feature)throw new Error(`${item.id}: 未登记的功能`);
  if(item.schemaVersion!==1||!['draft','gold'].includes(item.state))throw new Error(`${item.id}: 案例版本或状态无效`);
  if(!item.inputRef||!['synthetic','authorized_private'].includes(item.inputRef.kind)||!sha.test(item.inputRef.sha256||'')||
    typeof item.inputRef.locator!=='string'||!(/^(fixture|private):/.test(item.inputRef.locator)))throw new Error(`${item.id}: 输入引用无效`);
  if(!Array.isArray(item.checks)||!item.checks.length)throw new Error(`${item.id}: 缺少期望检查`);
  for(const check of item.checks){
    if(!feature.criteria.includes(check.criterion)||!['equals','integer','between','includes','excludes','manual'].includes(check.op)||
      typeof check.path!=='string'||!check.path.startsWith('/'))throw new Error(`${item.id}: 检查规则无效`);
    if(check.op==='between'&&(!Array.isArray(check.value)||check.value.length!==2||check.value.some(v=>!Number.isFinite(v))))throw new Error(`${item.id}: 数值区间无效`);
    if(check.op!=='manual'&&check.value===undefined&&check.op!=='integer')throw new Error(`${item.id}: 检查值缺失`);
  }
  const labels=item.teacherLabels;
  if(item.state==='gold'){
    const minimum=1;
    const checksHash=crypto.createHash('sha256').update(JSON.stringify(item.checks)).digest('hex');
    if(!Array.isArray(labels)||labels.length<minimum||new Set(labels.map(label=>label.reviewer)).size<minimum||
      labels.some(label=>!label.approved||!/^reviewer-[a-f0-9]{12,64}$/.test(label.reviewer||'')||
        !label.rubricVersion||label.checksHash!==checksHash))
      throw new Error(`${item.id}: 人工真值尚未完成教师复核`);
  }
  return feature;
}

export function readPath(value,pointer){
  return pointer.slice(1).split('/').reduce((current,key)=>current?.[key.replaceAll('~1','/').replaceAll('~0','~')],value);
}

export function gradeCheck(check,output){
  if(check.op==='manual')return 'pending';
  const actual=readPath(output,check.path);
  if(check.op==='equals')return JSON.stringify(actual)===JSON.stringify(check.value)?'pass':'fail';
  if(check.op==='integer')return Number.isInteger(actual)?'pass':'fail';
  if(check.op==='between')return typeof actual==='number'&&actual>=check.value[0]&&actual<=check.value[1]?'pass':'fail';
  if(check.op==='includes')return (typeof actual==='string'&&actual.includes(check.value))||(Array.isArray(actual)&&actual.includes(check.value))?'pass':'fail';
  if(check.op==='excludes')return (typeof actual==='string'&&!actual.includes(check.value))||(Array.isArray(actual)&&!actual.includes(check.value))?'pass':'fail';
  throw new Error('未知检查操作');
}

export function manualAssessment(item,check,output,reviews){
  const minimum=1;
  const approvedReviewers=new Set((item.teacherLabels||[]).filter(label=>label.approved).map(label=>label.reviewer));
  const outputHash=crypto.createHash('sha256').update(JSON.stringify(output)).digest('hex');
  const checksHash=crypto.createHash('sha256').update(JSON.stringify(item.checks)).digest('hex');
  const matching=reviews.filter(review=>review.caseId===item.id&&review.criterion===check.criterion&&
    review.path===check.path&&review.outputHash===outputHash&&review.checksHash===checksHash&&
    approvedReviewers.has(review.reviewer)&&['pass','fail'].includes(review.outcome));
  const reviewers=new Set(matching.map(review=>review.reviewer));
  if(reviewers.size<minimum||reviewers.size!==matching.length)return 'pending';
  return matching.every(review=>review.outcome==='pass')?'pass':
    matching.every(review=>review.outcome==='fail')?'fail':'pending';
}

export function runSuite(cases,outputs,reviews=[]){
  const byId=new Map(outputs.map(item=>[item.caseId,item.output]));
  if(byId.size!==outputs.length)throw new Error('候选结果存在重复案例 ID');
  const summary={suiteVersion:manifest.version,features:{},total:{pass:0,fail:0,pending:0,unlabeled:0}};
  const seen=new Set();
  for(const item of cases){
    const feature=validateCase(item);
    if(seen.has(item.id))throw new Error('评测集存在重复案例 ID');seen.add(item.id);
    const counts=summary.features[feature.key]??={pass:0,fail:0,pending:0,unlabeled:0};
    let result='unlabeled';
    if(item.state==='gold'){
      if(!byId.has(item.id))result='fail';
      else{const checks=item.checks.map(check=>check.op==='manual'
        ?manualAssessment(item,check,byId.get(item.id),reviews):gradeCheck(check,byId.get(item.id)));
        result=checks.includes('fail')?'fail':checks.includes('pending')?'pending':'pass';}
    }
    counts[result]++;summary.total[result]++;
  }
  return summary;
}

export function coverage(cases){
  const result=Object.fromEntries(manifest.features.map(feature=>[feature.key,{draft:0,gold:0}]));
  const seen=new Set();
  for(const item of cases){
    validateCase(item);
    if(seen.has(item.id))throw new Error('评测集存在重复案例 ID');
    seen.add(item.id);result[item.feature][item.state]++;
  }
  const semantic=manifest.features.filter(feature=>feature.kind==='semantic');
  return {features:result,semanticFeatureCount:semantic.length,
    contractFeatureCount:manifest.features.length-semantic.length,
    missingGold:semantic.filter(feature=>!result[feature.key].gold).map(feature=>feature.key),
    totalCases:cases.length,totalGold:cases.filter(item=>item.state==='gold').length};
}

export {manifest};
