// Settle only cases for which the model already recorded decisive visible evidence.
// Keep all other uncertain scores pending for teacher review.
export function settleTimedVisibleUncertainty(scores,pages,standards){
  const questions=new Map(pages.flatMap(page=>(page.questions||[]).map((question,index)=>
    [page.sequenceNo+':'+index,question])));
  const rubric=new Map(standards.map(question=>[question.number,question]));
  const settled=[];
  const result=scores.map(score=>{
    if(score?.needsReview!==true)return score;
    if(score.crossPageNeedsReview===true)return score;
    const question=questions.get(score.sequenceNo+':'+score.questionIndex);
    const standard=rubric.get(question?.number);
    const max=Number(score.maxScore),answer=String(score.studentAnswer||'').trim();
    const basis=String(score.basis||'').trim();
    if(!question||question.isComposition||standard?.isComposition||
      (standard&&standard.maxScore!==max)||max===30||
      !(max>0)||!answer||!basis)return score;
    const simpleNumber=value=>/^\s*(\d+(?:\.\d+)?)\s*(?:元|分|米|厘米|千米|度|人|个|次)?[。.]?\s*$/.exec(
      String(value||''))?.[1];
    const answerNumber=simpleNumber(answer),standardNumber=simpleNumber(standard?.answer);
    if(standard?.maxScore===max&&answerNumber&&answerNumber===standardNumber&&
      !/(?:无法辨认|无法识别|看不清|可能|也许|不确定)/.test(answer+' '+basis)&&
      /(?:与|和)参考答案一致/.test(basis)&&
      new RegExp('(?:给|得|计|判)\\s*'+String(max).replace('.','\\.')+'\\s*分').test(basis)&&
      (score.awardedScore===null||score.awardedScore===max)){
      settled.push({sequenceNo:score.sequenceNo,questionIndex:score.questionIndex,
        reason:'visible_numeric_answer_matches_reference'});
      return {...score,awardedScore:max,needsReview:false,
        basis:basis+' 已按可见数字作答和评分标准核定，供教师复核。'};
    }
    // Choice marks may be scratch work. A final letter can be handwritten beside
    // the printed question number, and the next question's letter must not be
    // merged into this answer. Only the visual recognition pass can resolve it.
    // The teacher's rule is to count an unreadable answer or mark as wrong.
    // Preserve any independently visible correct subpart already identified by
    // the scorer; never invent credit from an unreadable part.
    if(score.awardedScore===null&&standard?.maxScore===max&&
      /(?:无法辨认|无法识别|无法确认|无法准确辨认|不能可靠辨认)/.test(answer+' '+basis)&&
      /(?:不能可靠给分|不能可靠判断|无法判断|无法准确辨认|无法确认|不能可靠核实|暂不评定|暂不给分|无法可靠给分)/.test(basis)){
      const visibleCredit=/学生.{0,100}?(?:正确|可得)\s*([0-9]+(?:\.[0-9]+)?)\s*分/.exec(basis)||
        /(?:选择正确|勾选正确)[，,，、\s]*(?:可)?得\s*([0-9]+(?:\.[0-9]+)?)\s*分/.exec(basis);
      const awarded=visibleCredit?Number(visibleCredit[1]):0;
      if(awarded>=0&&awarded<=max){
        settled.push({sequenceNo:score.sequenceNo,questionIndex:score.questionIndex,
          reason:awarded?'visible_partial_unreadable':'unreadable_zero'});
        return {...score,awardedScore:awarded,needsReview:false,
          basis:basis+' 无法辨认的部分按错别字计0分；仅保留已明确辨认的得分。'};
      }
    }
    const awarded=score.awardedScore;
    if(typeof awarded==='number'&&Number.isFinite(awarded)&&awarded>=0&&awarded<=max&&
      /(?:裁切|辨认误差|拼音|字迹模糊|笔迹不够清晰|涂改|无法辨认|不能确认|无法确认|未作答|未填写|遮挡|残留)/.test(basis)&&
      !/(?:可能|也许|待核|需核对|暂定|不确定|无法确定)/.test(basis)&&
      new RegExp('(?:给|得|计|判|酌情给)\\s*'+String(awarded).replace('.','\\.')+'\\s*分').test(basis)){
      settled.push({sequenceNo:score.sequenceNo,questionIndex:score.questionIndex,reason:'visible_score'});
      return {...score,needsReview:false,
        basis:basis+' 已按可见作答确定分数；不清处按错别字处理，供教师复核。'};
    }
    return score;
  });
  return {scores:result,settled};
}
