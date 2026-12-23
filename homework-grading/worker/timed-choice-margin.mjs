const choiceStem=/(?:选择|选出|选项|哪一项|一项是|一项为)/;
const marginLetter=/(?:题号|题干)(?:的)?(?:左侧|旁边|旁|上方).{0,10}?(?:手写|写有|写了|标注|填写|填了|为|是)?\s*([A-D])(?=[^A-Za-z]|$)/i;

export const timedChoiceMarginContract={
  type:'object',additionalProperties:false,required:['letter','evidence'],properties:{
    letter:{anyOf:[{type:'string',enum:['A','B','C','D']},{type:'null'}]},
    evidence:{type:'string'}
  }
};

export function timedMarginChoice(answer){
  const matches=[...String(answer||'').matchAll(new RegExp(marginLetter,'gi'))];
  return matches.length===1?matches[0][1].toUpperCase():null;
}

export function timedChoiceMarginTarget(question,standard,outlinePage,alignedPage){
  if(!choiceStem.test(String(question?.prompt||''))||
    !/^[A-D]$/i.test(String(standard?.answer||'').trim())||
    !(Number(standard?.maxScore)>0))return null;
  const answer=String(question?.studentAnswer||'').trim();
  const explicit=timedMarginChoice(answer);
  if(explicit)return {choice:explicit,source:'recognized_margin'};
  const entry=outlinePage?.entries?.find(item=>item.number===question.number);
  const pdfWidth=Number(outlinePage?.pdfWidth),pdfHeight=Number(outlinePage?.pdfHeight);
  const pdfX=Number(entry?.pdfX),pdfY=Number(entry?.pdfY);
  const size=alignedPage?.templateSize,matrix=alignedPage?.templateToPhoto;
  const scale=Number(alignedPage?.sourceScale);
  if(!Number.isFinite(pdfWidth)||!Number.isFinite(pdfHeight)||
    !Number.isFinite(pdfX)||!Number.isFinite(pdfY)||
    pdfWidth<=0||pdfHeight<=0||pdfX<=0||pdfX>=pdfWidth||pdfY<=0||pdfY>=pdfHeight||
    !Array.isArray(size)||size.length!==2||!Array.isArray(matrix)||matrix.length!==3||
    matrix.some(row=>!Array.isArray(row)||row.length!==3||row.some(v=>!Number.isFinite(v)))||
    !(scale>0))return null;
  const x=pdfX/pdfWidth*size[0],y=(1-pdfY/pdfHeight)*size[1];
  const z=matrix[2][0]*x+matrix[2][1]*y+matrix[2][2];
  if(!Number.isFinite(z)||Math.abs(z)<.001)return null;
  const photoX=(matrix[0][0]*x+matrix[0][1]*y+matrix[0][2])/z/scale;
  const photoY=(matrix[1][0]*x+matrix[1][1]*y+matrix[1][2])/z/scale;
  if(!Number.isFinite(photoX)||!Number.isFinite(photoY))return null;
  return {photoX,photoY,source:'template_margin_crop'};
}

export function applyTimedMarginChoiceScores(scores,reviews,standards){
  const byPosition=new Map((reviews||[]).filter(item=>/^[A-D]$/.test(item.choice||''))
    .map(item=>[item.sequenceNo+':'+item.questionIndex,item]));
  const changed=[];
  const result=(scores||[]).map(score=>{
    const review=byPosition.get(score.sequenceNo+':'+score.questionIndex);
    if(!review||review.questionNumber!==score.questionNumber)return score;
    const matches=(standards||[]).filter(item=>item.number===review.questionNumber&&
      /^[A-D]$/i.test(String(item.answer||'').trim())&&item.maxScore===score.maxScore);
    if(matches.length!==1||!(score.maxScore>0))return score;
    const correct=matches[0].answer.trim().toUpperCase();
    const awarded=review.choice===correct?score.maxScore:0;
    const bracket=review.source==='bracket_revision';
    const description=review.inside?'括号内唯一有效选择 '+review.choice:bracket?(review.shape==='L'?'括号外手写近似 L，印刷选项无 L，按 C 计，待核对':'括号外有效改选 '+review.choice):
      '题号旁明确手写 '+review.choice;
    changed.push({sequenceNo:score.sequenceNo,questionIndex:score.questionIndex,
      questionNumber:score.questionNumber,source:review.source});
    return {...score,studentAnswer:review.choice,referenceAnswer:correct,
      awardedScore:awarded,needsReview:bracket&&review.shape==='L',
      basis:`${description}；评分标准答案 ${correct}，满分 ${score.maxScore} 分，按单选规则计 ${awarded} 分。`};
  });
  return {scores:result,changed};
}
