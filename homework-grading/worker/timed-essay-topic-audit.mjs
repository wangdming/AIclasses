export function timedEssayTopicAuditTarget(row,standard,schoolRubric,fixedScore){
  const content=Number(schoolRubric?.dimensions?.content),total=Number(schoolRubric?.total);
  const cap=Number.isFinite(fixedScore)?fixedScore:total>0&&content>0&&content<total?
    Math.round(30*(total-content)/total*100)/100:null;
  const instructions=String(standard?.answer||'')+' '+String(standard?.criteria||'');
  if(!row?.isComposition||row.maxScore!==30||standard?.isComposition!==true||
    cap===null||row.awardedScore===null||!(row.awardedScore>cap)||row.offTopic===true||
    !/栏目.{0,120}(?:任选|选择|选一个)/.test(instructions))return null;
  if(/(?:符合|选定|选择|属于|围绕).{0,20}栏目[一二三四五六七八九十\d]/.test(
    String(row.basis||'')))return null;
  return {sequenceNo:row.sequenceNo,questionIndex:row.questionIndex,
    questionNumber:row.questionNumber,cap};
}

export function acceptTimedEssayTopicAudit(candidate,target){
  if(!candidate||candidate.sequenceNo!==target.sequenceNo||
    candidate.questionIndex!==target.questionIndex||candidate.maxScore!==30||
    !Number.isFinite(candidate.awardedScore)||candidate.awardedScore<0||
    candidate.awardedScore>30||!String(candidate.studentAnswer||'').trim())return null;
  const basis=String(candidate.basis||'').trim();
  if(candidate.offTopic===true&&candidate.awardedScore<=target.cap&&
    /题意核对[:：].*(?:不属于|不符合|偏离).{0,30}栏目/.test(basis))
    return {offTopic:true,score:candidate.awardedScore,basis,
      marginalNotes:candidate.marginalNotes||[]};
  if(candidate.offTopic===false&&
    /题意核对[:：].*(?:符合|属于|选择|选定).{0,30}栏目[一二三四五六七八九十\d]/.test(basis))
    return {offTopic:false,basis};
  return null;
}
