// Validate again on approval, including results saved by an older client.
const conflict=message=>{throw Object.assign(new Error(message),{status:409});};
const hundredths=value=>Math.round(value*100);
export function validatePaperScale(group,rows,subject,{approve=false}={}){
  if(!rows.length)conflict('没有可审定的逐题分数');
  const original=group.analysis.questionScores;
  const key=r=>JSON.stringify([r.sequenceNo,r.questionIndex,r.questionNumber]);
  const base=new Map(original.map(r=>[key(r),r]));
  if(subject==='english'){
    const totals=group.analysis.englishSections?.map(()=>0);
    if(!totals||original.length!==rows.length||base.size!==rows.length||new Set(rows.map(key)).size!==rows.length)
      conflict('英语题目清单已变化');
    for(const row of rows){
      const fixed=base.get(key(row));
      if(!fixed||!Number.isFinite(row.maxScore)||row.maxScore<=0||
        fixed.rawMaxScore!==null&&row.maxScore!==fixed.maxScore)conflict('英语题号或原卷题分已变化');
      totals[fixed.section]+=hundredths(row.maxScore);
    }
    if(totals.some((v,i)=>v!==hundredths(group.analysis.englishSections[i].total)))
      conflict('英语每大题的满分合计须与原卷一致');
  }
  let max=0,essay=0,earned=0,complete=true;
  for(const row of rows){
    const fixed=base.get(key(row));
    if(subject==='chinese'&&Number.isFinite(fixed?.maxScore)&&row.maxScore!==fixed.maxScore)
      conflict('题 '+row.questionNumber+' 满分与原评分记录不一致，请核对评分标准');
    if(row.maxScore==null||row.awardedScore==null)complete=false;
    if(row.maxScore==null)continue;
    if(!Number.isFinite(row.maxScore)||row.maxScore<0||
      (row.awardedScore!=null&&(!Number.isFinite(row.awardedScore)||row.awardedScore<0||row.awardedScore>row.maxScore)))
      conflict('逐题分值无效');
    max+=hundredths(row.maxScore);
    if(row.isComposition)essay+=hundredths(row.maxScore);
    if(row.awardedScore!=null)earned+=hundredths(row.awardedScore);
  }
  if(subject==='chinese'&&(max>10000||essay>3000||max-essay>7000))
    conflict('逐题满分合计超出语文分制，请核对作文和其他题目分值');
  if(approve){
    if(!complete||earned!==hundredths(Number(group.final_score)))conflict('总分与已保存的逐题得分合计不一致，请核对逐题分数并重新保存');
    if(subject==='chinese'&&essay>0&&(essay!==3000||max!==10000))
      conflict('请核对作文 30 分及其余题目 70 分');
    if(group.edited_result.scoring?.fullScore!=null&&max!==hundredths(group.edited_result.scoring.fullScore))
      conflict('已保存的满分合计与逐题满分不一致');
  }
}
const generated=[
  /^\d+ 处错题答案尚未生成可信红叉及旁批/,
  /^试卷分析题型分类不完整/,
  /^题 .+ 缺少可用于旁批的正确答案$/,
  /^无作文题的试卷最多 70 分，请核对原卷和题目分值$/
];
// Only discard findings we recompute from the new rows. Keep unrelated diagnostics.
export const retainedOutputIssues=issues=>[...new Set((issues||[]).filter(issue=>!generated.some(pattern=>pattern.test(issue))))];
