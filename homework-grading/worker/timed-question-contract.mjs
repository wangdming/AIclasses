import {rubricIdentities} from '../server/src/timed-question-identity.js';
import {createHash} from 'node:crypto';
import {timedQuestionKey} from '../server/src/answer-ink.js';
import {withAnswerRegion} from './timed-answer-region.mjs';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const scoreKey=r=>JSON.stringify([r.sequenceNo,r.questionIndex,timedQuestionKey(r.questionNumber)]);
export function fixedQuestionPage(page,rubric,prompt){
  const identities=rubricIdentities(rubric);
  if(!page?.questions?.length||!identities)return null;
  const {version,items}=identities,targets=new Map();
  for(const row of page.questions){
    const {question:q,questionId}=items.get(timedQuestionKey(row.number))||{};
    if(!q||q.isComposition||!(q.maxScore>0)||!Number.isFinite(q.maxScore))return null;
    if(targets.has(questionId))return null;
    targets.set(questionId,{...row,questionId,adoptedMaximum:q.maxScore});
  }
  const located=withAnswerRegion(prompt);
  if(!located)return null;
  const contract=located.outputContract,item=contract.properties.questions.items;
  if(!item.properties.maxScore||!item.properties.awardedScore)return null;
  delete item.properties.maxScore;
  item.properties.questionId={type:'string'};
  item.required=item.required.filter(k=>k!=='maxScore').concat('questionId');
  const text=located.text+'\n评分协议 v2。逐题回传原 questionId，题号和序号保持原值。每题上限以 adoptedMaximum 为准，禁止调整。只输出约定字段，无须回传 maxScore。';
  const digest=hash([text,contract]);
  function restore(result,requested=targets){
    const found=new Map();
    for(const row of result.questions||[]){
      const q=requested.get(row.questionId);
      if(!q||found.has(row.questionId)||row.sequenceNo!==page.sequenceNo||
         row.questionIndex!==q.questionIndex||timedQuestionKey(row.questionNumber)!==timedQuestionKey(q.number)||
         row.isComposition||row.maxScore!=null||row.awardedScore!=null&&(!Number.isFinite(row.awardedScore)||
         row.awardedScore<0||row.awardedScore>q.adoptedMaximum))throw Object.assign(Error('评分候选身份或分值无效'),{code:'invalid_output'});
      found.set(row.questionId,{...row,questionNumber:q.number,maxScore:q.adoptedMaximum});
    }
    return {...result,questions:[...requested.keys()].map(id=>found.get(id)).filter(Boolean)};
  }
  return {version,targets,prompt:{...located,text,outputContract:contract,sha256:digest},restore};
}
