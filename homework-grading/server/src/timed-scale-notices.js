import {timedQuestionKey as key} from './answer-ink.js';

const valid=n=>Number.isFinite(n)&&n>0;
const list=value=>Array.isArray(value)?value:[];
const id=notice=>JSON.stringify([notice.documentIndex,...notice.entries.map(e=>[key(e.number),e.adopted]).sort()]);
function unique(rows){
  const map=new Map();
  for(const row of rows){
    const k=key(row.number);
    if(k)map.set(k,map.has(k)?null:row);
  }
  return map;
}

// Require two distinct, mutually unique discrepancies. A matching paper total
// or a single different number gives no evidence of a transposition.
export function detectScaleSwaps(questions,evidence,source,documentIndex=0){
  const printed=unique(evidence),diff=[];
  for(const [k,q] of unique(questions)){
    const ref=printed.get(k);
    if(!q||q.isComposition||!valid(q.maxScore)||!valid(ref?.points)||q.maxScore===ref.points)continue;
    diff.push({number:q.number,adopted:q.normalizedMaxScore??q.maxScore,raw:q.maxScore,
      observed:ref.points,ref:ref.ref??q.number});
  }
  const matches=a=>diff.filter(b=>a.raw===b.observed&&b.raw===a.observed);
  const result=[];
  for(const a of diff){
    const candidates=matches(a),b=candidates[0];
    if(candidates.length===1&&a.raw<b.raw&&matches(b).length===1)
      result.push({documentIndex,source,entries:[a,b]});
  }
  return result;
}

export function rubricSwaps(questions,printed,documentIndex){
  const evidence=[];
  for(const [ref,row] of printed){
    const scoped=row.subsection?ref[0]+'('+row.subsection+')-'+row.printedNumber:ref;
    const number=questions.some(q=>key(q.number)===key(scoped))?scoped:ref;
    evidence.push({number,points:row.headerScore,ref});
  }
  return detectScaleSwaps(questions,evidence,'reference',documentIndex);
}

export function paperSwaps(report,rubric){
  // Multiple uploaded documents can reuse the same numbers.
  if(rubric?.documents?.length!==1)return [];
  const evidence=list(report?.pages).flatMap(page=>list(page.questions).map(q=>{
    const value=String(q.visiblePoints??'').normalize('NFKC').replace(/\s/g,'').replace(/^\((.*)\)$/,'$1');
    return {number:q.number,points:/^\d+(?:\.\d+)?分?$/.test(value)?Number(value.replace(/分$/,'')):null};
  }));
  return detectScaleSwaps(list(rubric.documents[0].questions),evidence,'paper');
}

export function teacherScaleNotice(rubric,body){
  const index=body?.documentIndex,numbers=body?.numbers;
  if(!Number.isInteger(index)||!Array.isArray(numbers)||numbers.length!==2||
     !numbers.every(n=>typeof n==='string'&&n.length<=60))return null;
  const byNumber=unique(list(rubric?.documents?.[index]?.questions));
  const pair=numbers.map(n=>byNumber.get(key(n)));
  if(!pair.every(q=>q&&!q.isComposition&&valid(q.maxScore)))return null;
  const entries=pair.map(q=>({number:q.number,adopted:q.normalizedMaxScore??q.maxScore,raw:q.maxScore}));
  if(!entries.every(e=>valid(e.adopted))||entries[0].adopted===entries[1].adopted)return null;
  return {source:'teacher',documentIndex:index,entries,recordedAt:new Date().toISOString()};
}

export function uniqueScaleNotices(notices){
  const seen=new Map();
  for(const n of notices){
    if(!n||!Array.isArray(n.entries)||n.entries.length!==2||!n.entries.every(e=>e?.number&&valid(e.adopted)))continue;
    const k=id(n);
    if(seen.has(k))continue;
    const source={teacher:'教师记录',paper:'卷面识别',reference:'评分标准题首'}[n.source];
    const details=n.entries.map(e=>e.number+' 采用 '+e.adopted+' 分'+
      (e.raw!==e.adopted?'（换算前 '+e.raw+' 分）':'')+(valid(e.observed)?'，识别到 '+e.observed+' 分':'')).join('、');
    seen.set(k,{...n,message:'满分疑似互换（'+source+'） · '+details+'。本批继续按采用值批改，不重算成绩。'});
  }
  return [...seen.values()];
}

export function batchScaleNotices(batch,groups){
  if(batch.subject_code!=='chinese')return [];
  const rubric=batch.canonical_rubric;
  return uniqueScaleNotices([...list(rubric?.documents).flatMap(d=>list(d.scaleNotices)),
    ...groups.flatMap(g=>g.analysis?.scaleNotices??paperSwaps(g.analysis,rubric)),...list(batch.scale_notices)]);
}
