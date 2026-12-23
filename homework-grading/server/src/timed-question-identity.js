import {createHash} from 'node:crypto';
import {timedQuestionKey} from './answer-ink.js';

// jsonb may reorder keys between the first and the subsequent submissions.
function hash(value){
  return createHash('sha256').update(JSON.stringify(value,(_,v)=>
    v&&typeof v==='object'&&!Array.isArray(v)?
      Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest('hex');
}
export function rubricIdentities(rubric){
  const doc=rubric?.documents?.[0];
  if(rubric?.documents?.length!==1||!doc?.normalization||doc.unresolved?.length||
    !Array.isArray(doc.questions)||!doc.questions.length)return null;
  const version=hash([doc.sourceFile,doc.questions,doc.normalization]);
  const items=new Map();
  for(const q of doc.questions){
    const key=timedQuestionKey(q?.number);
    if(!key||items.has(key))return null;
    items.set(key,{question:q,questionId:hash([version,key]).slice(0,16)});
  }
  return {version,items};
}
export function identifyScores(rows,rubric){
  const identities=rubricIdentities(rubric);
  if(!identities)return;
  const counts=new Map();
  for(const row of rows){
    const key=timedQuestionKey(row.questionNumber);
    counts.set(key,(counts.get(key)||0)+1);
  }
  for(const row of rows){
    const key=timedQuestionKey(row.questionNumber);
    const item=identities.items.get(key);
    if(item&&counts.get(key)===1)row.questionId=item.questionId;
  }
  return identities.version;
}
