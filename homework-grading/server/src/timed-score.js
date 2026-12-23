import {validAnchor,sameTimedQuestion} from './answer-ink.js';
const round=value=>Math.round((value+Number.EPSILON)*100)/100;
const finiteScore=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1000?value:null;
// Recognition and grading may describe the same empty answer differently.
// Require an explicit absence statement; a description of partial handwriting
// must not be silently turned into an unanswered question.
export const timedNoVisibleAnswer=value=>{
  const answer=String(value||'').trim().replace(/^[（(]|[）)]$/g,'');
  return /^(?:无法辨认|无法识别|未填写|未作答|无作答|无可见(?:完整)?(?:学生)?作答(?:内容)?|未见(?:学生)?作答)[。.!！]?$/.test(answer)||
    /^(?:本页仅(?:显示|展示).{1,100}[，,])?无可见(?:完整)?(?:学生)?作答(?:内容)?[。.!！]?$/.test(answer)||
    /^.{1,100}无对应作答区域[，,]未见(?:学生)?作答[。.!！]?$/.test(answer)||
    /^.{0,30}本页未见(?:有效)?(?:学生)?作答[。.!！]?$/.test(answer);
};
// Match the entire recognition status, never a substring of a student's essay.
export function explicitEssayAbsence(value){
  const text=String(value??'').normalize('NFKC').replace(/\s+/g,'').replace(/[。.!！]$/u,'');
  return /^(?:未填写|未作答|无作答|未写|空白|没有写作文|无正文|未提交作文)$/.test(text)||
    /^(?:本页|该页)?(?:未填写|未写|未见|无)(?:学生)?(?:作文|习作)(?:(?:标题|题目)或)?正文$/.test(text)||
    /^未填写\((?:本页|该页)?(?:(?:仅见|只见|仅有|仅显示)(?:作文|习作)(?:题目与要求|题目|题干|要求),)?(?:未见|无)(?:学生)?(?:作文|习作)?正文\)$/.test(text);
}
const markedWrongAnswer=timedNoVisibleAnswer;
const describesNoAnswerForThisQuestion=value=>{
  const answer=String(value||'').trim();
  return /^(?:本[页张]|该[页张])?未(?:可见|见到)(?:学生)?作答(?:内容)?[。.!！]?$/.test(answer)||
    /^(?:本[页张]|该[页张]|本题)?未(?:能)?(?:辨认出|识别出|见)(?:具体|明确|任何|清晰|明显|可辨认的|可识别的)?(?:手写|手工)?(?:修改)?作答[。.!！]?$/.test(answer)||
    /本题.{0,18}(?:无|未见)(?:可见)?(?:学生)?作答/.test(answer)||
    /该题答题区域无可见.{0,18}作答/.test(answer)||
    /^无可见正文作答[。.!！]?$/.test(answer);
};
const comparableAnswer=value=>String(value||'').normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu,'')
  .replace(/存疑|看不清|不确定/g,'');
export function timedScoreAnswerMismatch(question,candidate,siblings=[]){
  const source=comparableAnswer(question?.studentAnswer),proposed=comparableAnswer(candidate?.studentAnswer);
  if(!source||!proposed)return false;
  if(markedWrongAnswer(question?.studentAnswer)&&markedWrongAnswer(candidate?.studentAnswer))return false;
  if(candidate?.awardedScore===0&&markedWrongAnswer(candidate?.studentAnswer)&&
    describesNoAnswerForThisQuestion(question?.studentAnswer))return false;
  // Equivalent explicit statuses agree on the visible answer only. This is
  // neither a declaration of non-submission nor a reason to exempt an essay.
  if(candidate?.awardedScore===0&&markedWrongAnswer(candidate.studentAnswer)){
    const status=String(question?.studentAnswer||'').normalize('NFKC').replace(/\s+/g,'');
    if(candidate.isComposition&&question?.printed?.kind==='essay'&&question.printed.headingOnly===true&&
      /^(?:本|该)[页张]未写作答[。.!！]?$/.test(status))return false;
    if(!candidate.isComposition&&question?.printed?.kind==='revision'&&
      /^未见(?:到)?清晰可辨的手写作答[、,或和及与/]修改符号[。.!！]?$/.test(status))return false;
  }
  if(candidate?.isComposition===true&&candidate?.awardedScore===0&&
    String(question?.studentAnswer||'').trim()==='无'&&markedWrongAnswer(candidate?.studentAnswer))
    return false;
  if(candidate?.awardedScore===0&&String(question?.studentAnswer||'').trim()==='无'&&
    markedWrongAnswer(candidate?.studentAnswer)&&
    /(?:选择|选出|选项|哪一项|一项是|一项为)/.test(String(question?.prompt||'')))
    return false;
  // Overlap with characters in a status (e.g. 未 / 写) is not evidence
  // that an actual transcription and an empty response mean the same thing.
  if(markedWrongAnswer(candidate?.studentAnswer)&&!source.includes(proposed))return true;
  if(siblings.some(sibling=>{
    const other=comparableAnswer(sibling?.studentAnswer);
    return other.length>=5&&other!==source&&proposed.includes(other)&&proposed.length>source.length+3;
  }))return true;
  // A line-drawing answer may be transcribed in the page observation even when
  // the first studentAnswer field says it could not be read. Accept only the
  // exact passage already observed as marked on this same page.
  if(markedWrongAnswer(question?.studentAnswer)&&
    !markedWrongAnswer(candidate?.studentAnswer)&&proposed.length>=12&&
    /下划线|画线|划线|圈画|圈出|标注/.test(String(question?.uncertainty||''))&&
    comparableAnswer(question.uncertainty).includes(proposed))return false;
  if(source.includes(proposed)||proposed.includes(source))return false;
  const chars=new Set(source),overlap=[...new Set(proposed)].filter(char=>chars.has(char)).length;
  return overlap/Math.min(chars.size,new Set(proposed).size)<.45;
}
function integerWeights(weights,target){
  const base=weights.length<=target?1:0;
  const remaining=target-base*weights.length;
  const sum=weights.reduce((a,b)=>a+b,0);
  const quotas=weights.map(weight=>remaining*weight/sum);
  const scores=quotas.map(quota=>base+Math.floor(quota));
  const leftover=target-scores.reduce((a,b)=>a+b,0);
  const order=quotas.map((quota,index)=>({index,fraction:quota-Math.floor(quota)}))
    .sort((a,b)=>b.fraction-a.fraction||a.index-b.index);
  for(let index=0;index<leftover;index++)scores[order[index].index]++;
  return scores;
}
export const cleanMarginalNotes=(value,studentAnswer=null)=>(Array.isArray(value)?value:[]).map(note=>({
  excerpt:String(note?.excerpt||'').trim().slice(0,240),
  comment:String(note?.comment||'').trim().slice(0,500)
})).filter(note=>note.excerpt&&note.comment&&
  (studentAnswer===null||String(studentAnswer).includes(note.excerpt))).slice(0,5);
export function diagnoseTimedMarginalNotes(value,studentAnswer){
  const candidates=Array.isArray(value)?value:[],rejected={};
  let accepted=0;
  for(const note of candidates){
    const excerpt=String(note?.excerpt||'').trim().slice(0,240);
    const comment=String(note?.comment||'').trim().slice(0,500);
    const reason=!excerpt?'empty_excerpt':!comment?'empty_comment':
      !String(studentAnswer??'').includes(excerpt)?'excerpt_not_in_recognized_answer':
      accepted>=5?'over_limit':null;
    if(reason)rejected[reason]=(rejected[reason]||0)+1;
    else accepted++;
  }
  return {candidateCount:candidates.length,acceptedCount:accepted,rejected};
}
export function timedCorrectness(item){
  if(item?.needsReview||item?.maxScore===null||item?.awardedScore===null)return '待核实';
  if(markedWrongAnswer(item.studentAnswer)&&item.awardedScore===0)return '错误';
  if(item.maxScore===0)return '不计分';
  if(item?.isComposition)return '作文评分';
  if(item.awardedScore===item.maxScore)return '正确';
  if(item.awardedScore===0)return '错误';
  return '部分正确';
}

export function normalizeTimedScores(pages,proposed,{hasReference=false,completePaper=false,omitted=null}={}){
  const sourceType=hasReference?'uploaded_reference':'model_inference';
  const candidates=new Map(),duplicates=new Set();
  for(const item of Array.isArray(proposed)?proposed:[]){
    const key=item?.sequenceNo+':'+item?.questionIndex;
    if(candidates.has(key))duplicates.add(key);
    else candidates.set(key,item);
  }
  const finalPageNo=Math.max(0,...(pages||[]).map(page=>Number(page.sequenceNo)||0));
  const issues=[],items=[];
  for(const page of pages||[])for(const [questionIndex,question] of (page.questions||[]).entries()){
    const key=page.sequenceNo+':'+questionIndex;
    const source=candidates.get(key);
    // A legacy record may omit the label entirely. A supplied label must agree.
    const mismatch=source&&Object.hasOwn(source,'questionNumber')&&question.number!=null&&
      !sameTimedQuestion(source.questionNumber,question.number);
    const mismatchKind=duplicates.has(key)?'duplicate':mismatch?'number_mismatch':null;
    if(mismatchKind)issues.push('第 '+page.sequenceNo+' 张题 '+question.number+
      (mismatchKind==='duplicate'?' 返回了重复评分项':' 的评分题号与识别题号不一致'));
    const candidate=mismatchKind?null:source;
    if(hasReference&&completePaper&&candidate&&candidate===omitted){
      items.push({sequenceNo:page.sequenceNo,questionIndex,questionNumber:String(question.number),
        prompt:String(question.prompt||'').slice(0,1000),studentAnswer:'未填写',essayOmitted:true,
        referenceAnswer:String(candidate.referenceAnswer||'').slice(0,5000),
        basis:'整卷仅有作文题干，无正文区，确认未交作文，计 0 分，免旁批和定位。',
        maxScore:30,awardedScore:0,needsReview:false,isComposition:true,offTopic:false,
        category:candidate.category||'表达类',marginalNotes:[],sourceType});
      continue;
    }
    const answerMismatch=candidate?.crossPageNeedsReview!==true&&Number(candidate?.maxScore)>0&&
      timedScoreAnswerMismatch(question,candidate,page.questions.filter(
      (_,index)=>index!==questionIndex));
    if(answerMismatch)issues.push(`第 ${page.sequenceNo} 页题 ${question.number} 的评分作答与原题不对应`);
    const maxScore=finiteScore(candidate?.maxScore);
    const awardedScore=finiteScore(candidate?.awardedScore);
    const invalidAward=awardedScore!==null&&(maxScore===null||awardedScore>maxScore);
    const isComposition=/作文|习作|写一篇|创编.{0,12}故事/.test(String(question.prompt||''))||
      candidate?.isComposition===true||hasReference&&Number(candidate?.maxScore)===30&&
      /^(?:五|作文正文|习作正文|无)$/.test(String(question.number||'').trim());
    const rawAnswer=String(candidate?.studentAnswer||question.studentAnswer||'').slice(0,5000);
    const finalBlankEssay=hasReference&&isComposition&&maxScore===30&&
      page.sequenceNo===finalPageNo&&candidate?.isComposition===true&&
      ![...candidates.values()].some(other=>other!==candidate&&other?.isComposition===true&&
        Number(other.maxScore)>0)&&
      /^(?:本页仅显示习作题目[，,]无学生习作作答内容|本页未显示学生习作内容)[。.!！]?$/.test(rawAnswer.trim());
    const explicitEmptyEssay=isComposition&&maxScore===30&&awardedScore===0&&
      /^(?:无|本页仅显示作文题目[，,]无可见学生作答内容)$/.test(rawAnswer.trim());
    const statusOnly=completePaper&&hasReference&&candidate?.isComposition===true&&maxScore===30&&
      awardedScore===0&&page.sequenceNo===finalPageNo&&!page.missing&&!page.unreadable&&
      !candidate.offTopic&&!candidate.answerNeedsReview&&!candidate.crossPageNeedsReview&&
      !candidate.marginalNotes?.length&&explicitEssayAbsence(rawAnswer)&&
      (!String(question.studentAnswer||'').trim()||explicitEssayAbsence(question.studentAnswer))&&
      !/缺页|漏拍|截断|跨页|续写|续页|另页|下(?:一)?页|可能|模糊|无法辨认|看不清|另纸/.test(
        [candidate.basis,question.uncertainty].join(' '))&&
      ![...candidates.values()].some(other=>other!==candidate&&other?.isComposition===true)&&
      !pages.some(p=>p!==page&&p.questions?.some(q=>q.isComposition||/作文正文|习作正文/.test(q.number)));
    const studentAnswer=finalBlankEssay||explicitEmptyEssay||statusOnly?'未填写':rawAnswer;
    // Preserve a genuine mismatch through rubric reconciliation. Otherwise a
    // scorer's '未填写' can override an observed answer and silently clear review.
    const answerNeedsReview=answerMismatch||candidate?.essayConflictReview===true||(candidate?.answerNeedsReview===true||candidate?.crossPageNeedsReview===true)&&!isComposition;
    const wrongAnswer=!answerNeedsReview&&candidate?.choiceNeedsReview!==true&&(markedWrongAnswer(studentAnswer)||finalBlankEssay)&&maxScore!==null;
    const marginalNotes=isComposition?cleanMarginalNotes(candidate?.marginalNotes,studentAnswer):[];
    const offTopic=isComposition&&candidate?.offTopic===true;
    const category=['语言基础类','阅读类','表达类','积累与拓展类'].includes(candidate?.category)?
      candidate.category:null;
    const offTopicNote=marginalNotes.findIndex(note=>/^不符合题意/.test(note.comment));
    if(offTopicNote>0)marginalNotes.unshift(...marginalNotes.splice(offTopicNote,1));
    const decidedFromContext=awardedScore!==null&&String(candidate?.basis||'').trim()&&
      (offTopic||/字形|字迹|拼音|上下文/.test(String(candidate?.basis||'')));
    const area=candidate?.answerRegion;
    const located=validAnchor(area)&&area.confidence>=.8&&area.w*area.h<=.2&&area.w<=.96&&area.h<=.55&&
      !candidate.crossPageNeedsReview&&!answerMismatch&&sameTimedQuestion(candidate.questionNumber,question.number)&&
      candidate.sequenceNo===page.sequenceNo&&candidate.questionIndex===questionIndex;
    const reason=mismatchKind||(!source?'missing_candidate':maxScore===null?'missing_max':
      invalidAward?'invalid_award':null);
    items.push({...(reason?{scoreDiagnostic:{reason,providedMax:finiteScore(source?.maxScore),
      providedAward:finiteScore(source?.awardedScore)}}:{}),sequenceNo:page.sequenceNo,questionIndex,questionNumber:String(question.number||''),
      ...(candidate?.choiceNeedsReview===true?{choiceNeedsReview:true}:{}),
      ...(answerNeedsReview?{answerNeedsReview:true}:{}),
      ...(located?{answerRegion:{x:area.x,y:area.y,w:area.w,h:area.h,confidence:area.confidence}}:{}),
      prompt:String(question.prompt||'').slice(0,1000),
      studentAnswer,
      referenceAnswer:String(candidate?.referenceAnswer||
        (isComposition?question.prompt||'符合题意、内容具体、结构完整、语言通顺。':'')).slice(0,5000),
      basis:wrongAnswer?'作答未填写或无法辨认，按错误计 0 分。':String(candidate?.basis||'').slice(0,2000),maxScore,
      awardedScore:answerMismatch?null:wrongAnswer?0:invalidAward?null:awardedScore,isComposition,offTopic,category,marginalNotes,
      needsReview:answerNeedsReview||candidate?.choiceNeedsReview===true||candidate?.crossPageNeedsReview===true||answerMismatch?true:wrongAnswer?false:
        !candidate||candidate.needsReview!==false&&!decidedFromContext||
        maxScore===null||awardedScore===null||invalidAward,
      sourceType});
  }
  if(!items.length)issues.push('未识别到可对应的题目，无法评分');
  if(candidates.size>items.length)issues.push('模型返回了无法对应作业题目的评分项，已忽略');
  if(!hasReference){
    for(const [composition,target] of [[false,70],[true,30]]){
      const group=items.filter(item=>item.isComposition===composition&&item.maxScore!==0);
      if(!group.length){issues.push(composition?'没有识别到作文题，作文 30 分待核实':'没有识别到其他题目，70 分待核实');continue;}
      const weights=group.map(item=>item.maxScore&&item.maxScore>0?item.maxScore:1);
      const maxima=integerWeights(weights,target);
      if(maxima.includes(0))issues.push('题目数量超过可分配的整数分值，请教师核对零分题');
      for(let index=0;index<group.length;index++){
        const item=group[index],originalMax=item.maxScore,originalAward=item.awardedScore;
        const scaledMax=maxima[index];
        item.maxScore=scaledMax;
        item.awardedScore=originalMax&&originalAward!==null?Math.min(scaledMax,Math.round(scaledMax*originalAward/originalMax)):null;
        if(originalMax===null||originalMax===0)item.needsReview=true;
        if(scaledMax===0)item.needsReview=true;
        if(originalAward!==null&&originalAward>0&&originalAward<originalMax&&
          (item.awardedScore===0||item.awardedScore===scaledMax))item.needsReview=true;
      }
    }
  }
  const fullScore=hasReference?(items.every(item=>item.maxScore!==null)?round(items.reduce((sum,item)=>sum+item.maxScore,0)):null):100;
  // An absent grade is unknown, not a zero. Never publish a misleading 0 total.
  const provisionalScore=items.length&&items.every(item=>item.awardedScore!==null)?
    round(items.reduce((sum,item)=>sum+item.awardedScore,0)):null;
  const complete=items.length>0&&!issues.length&&items.every(item=>!item.needsReview&&item.awardedScore!==null)&&fullScore!==null;
  return {items,issues,summary:{sourceType,fullScore,awardedScore:complete?provisionalScore:null,
    provisionalScore,needsReview:!complete}};
}
