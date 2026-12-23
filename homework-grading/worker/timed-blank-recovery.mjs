const compact=value=>String(value??'').normalize('NFKC')
  .replace(/[\s·:：.．、（）()\-—_]/g,'');

export const timedVisualMarkQuestion=question=>
  /(?:画出|划出|圈画|圈出|用.{0,12}画|在.{0,18}画[横下]?线|给.{0,18}画[横下]?线)/
    .test(String(question?.prompt||''));

export const timedUnderlineSentenceQuestion=question=>{
  const prompt=String(question?.prompt||'');
  return /至少\s*(?:2|两)处/.test(prompt)&&
    /横线|下划线|用.{0,12}_{2,}.{0,8}画/.test(prompt);
};

// A circle around a phrase and two stroke segments under one wrapped sentence
// must not be accepted as two separately underlined sentences.
export function validTimedUnderlineRecovery(candidate){
  if(!candidate||candidate.needsReview!==false||candidate.maxScore!==2||
    !Number.isFinite(candidate.awardedScore)||candidate.awardedScore<0||
    candidate.awardedScore>2||!String(candidate.basis||'').trim())return false;
  const answer=String(candidate.studentAnswer||'').trim();
  if(candidate.awardedScore===0)return /未填写|没有|未见|无.{0,5}横线|仅有圈画/.test(answer+' '+candidate.basis);
  if(!validTimedBlankRecovery(candidate,{visualMarks:true}))return false;
  const lines=[...answer.matchAll(/横线[①②③④1-4]?\s*[：:]\s*([^；;]+)/g)]
    .map(match=>compact(match[1])).filter(Boolean);
  return new Set(lines).size>=(candidate.awardedScore===2?2:1);
}

export const timedUnderlineFocusInstruction=(sequenceNo,questionNumber)=>
  '\n只复核原作业第'+sequenceNo+'页的'+questionNumber+'。题目要求用横线画出至少两处完整句子。'+
  '这不是请你找文章里两句正确的话，而是核实学生实际画了横线的句子。'+
  '先逐个分辨学生笔迹形态：完整句子下方的横线才算；闭合的圈词、圈句、手写序号和印刷线都不算。'+
  '一句话即使跨印刷两行、横线分成两段，也只算一处。不要把线段数当句子数。'+
  '第一张是原照片，第二张是同版空白底稿对齐后的蓝色笔迹差异图，后续是同页局部放大。'+
  'studentAnswer 仅逐句记录实际有横线的完整句子，格式为“横线①：……；横线②：……”，'+
  '没有横线写“未填写”；basis 写清横线句数、圈画为何不计、每句是否符合题意。'+
  '只有两句各有真实横线且均符合题意才得2分；仅一句符合得1分；无法判断笔迹形态时 needsReview=true。'+
  '只返回 sequenceNo='+sequenceNo+'、questionIndex 与原清单一致、questionNumber='+questionNumber+' 的一题，不要猜测学生可能想画的句子。';

export const needsTimedVisualRecovery=(question,score)=>
  timedVisualMarkQuestion(question)&&Number(score?.maxScore)>0&&
  (/^(?:无法辨认|无法识别)[。.!！]?$/.test(String(question?.studentAnswer||'').trim())||
    score?.awardedScore===null||score?.awardedScore===undefined||
    score?.needsReview===true||Number(score.awardedScore)===0);

export function matchTimedBlankCandidate(candidate,targets,sequenceNo){
  if(candidate?.sequenceNo!==sequenceNo)return null;
  const number=compact(candidate.questionNumber);
  if(!number)return null;
  const matches=targets.filter(target=>{
    const expected=compact(target.question?.number);
    return expected===number||
      /^[一二三四五六七八九十]\d+$/.test(expected)&&expected.slice(1)===number;
  });
  return matches.length===1?matches[0]:null;
}

export function validTimedBlankRecovery(candidate,{visualMarks=false}={}){
  const answer=String(candidate?.studentAnswer||'').trim();
  return !!answer&&!/^(?:未填写|未作答|无作答|无法辨认|无法识别)[。.!！]?$/.test(answer)&&
    (!visualMarks||answer.length>=12)&&
    Number.isFinite(candidate?.maxScore)&&candidate.maxScore>0&&
    Number.isFinite(candidate.awardedScore)&&candidate.awardedScore>=0&&
    candidate.awardedScore<=candidate.maxScore&&candidate.needsReview===false&&
    !!String(candidate.basis||'').trim();
}

export function reconcileTimedVisualPartialCredit(candidate,{criteria='',regionCount=0}={}){
  if(regionCount<1||candidate?.maxScore!==2||candidate.awardedScore!==0||
    candidate.needsReview!==false||
    !/(?:仅|只).{0,12}(?:1|一)处有效证据/.test(String(candidate.basis||''))||
    !/至少(?:2|两)处/.test(String(criteria))||
    !/只有(?:1|一)处.{0,20}酌情扣分/.test(String(criteria))||
    !validTimedBlankRecovery(candidate,{visualMarks:true}))return candidate;
  return {...candidate,awardedScore:1,basis:String(candidate.basis).trim()
    .replace(/(?:，|,)?按未完成要求计0分[。.]?$/,'').replace(/[，,；;]$/,'')+
    '；经局部画线复核确有一处有效证据，按两处满分的标准给部分分1分。'};
}

export function timedBlankRecoveryRejection(candidate,targets,sequenceNo,{visualMarks=false}={}){
  if(!matchTimedBlankCandidate(candidate,targets,sequenceNo))return 'question_mismatch';
  const answer=String(candidate?.studentAnswer||'').trim();
  if(!answer||/^(?:未填写|未作答|无作答|无法辨认|无法识别)[。.!！]?$/.test(answer))return 'blank_answer';
  if(visualMarks&&answer.length<12)return 'answer_too_short';
  if(!Number.isFinite(candidate.maxScore)||candidate.maxScore<=0||
    !Number.isFinite(candidate.awardedScore)||candidate.awardedScore<0||
    candidate.awardedScore>candidate.maxScore)return 'invalid_score';
  if(candidate.needsReview!==false)return 'needs_review';
  if(!String(candidate.basis||'').trim())return 'missing_basis';
  return null;
}
