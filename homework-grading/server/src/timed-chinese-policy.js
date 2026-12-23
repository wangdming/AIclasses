import {exemptEssay} from './timed-essay-absence.js';
import {compositionRubricForGrade} from './composition-rubric.js';
import {viewRects,sourceRows,answerAnchors,answerRects,placeRow,scoreStatus} from './answer-ink.js';

export function essayPolicy(reference,grade){
  const generic=compositionRubricForGrade(grade);
  const fallback={source:'grade',grade,standard:generic,offTopicScore:9,rule:'默认跑题分'};
  if(!reference)return generic?fallback:{...fallback,review:'本年级缺少通用作文评分标准'};
  const text=String(reference.text||'').normalize('NFKC').replace(/[ \t]/g,'');
  const policy={source:'batch',sha256:reference.sha256,grade,sourceName:reference.fileName};
  const review=reason=>({...policy,review:reason});
  if(!text||!/(?:作文|习作|写作|表达|内容|语言|结构|跑题|良好)/.test(text)||!/\d/.test(text))
    return review('所传作文评分标准没有可核实的评分细则');
  const unique=re=>[...new Set([...text.matchAll(re)].map(m=>Number(m[1])))];
  const totals=unique(/(?:满分|总分|合计|作文满分|习作满分|作文|习作)[:为(]*([0-9]+(?:\.[0-9]+)?)(?:分|[)）]|$)/gm);
  const explicit=unique(/(?:跑题|偏题|离题|不符合题意)(?:作文|者|的作文|文章|时|一律|直接|计为|为|计|得|给|判|按|记|分数|分|:|,)*(\d+(?:\.\d+)?)(?![\d.~-])(?:分|$)/gm);
  const bands=[...text.matchAll(/良好(?:档|等|级)?[:(]*(\d+(?:\.\d+)?)(?:分?[-~～—至](\d+(?:\.\d+)?))?分?(?=[),，。;；\n]|$)/g)]
    .map(m=>Math.max(+m[1],+(m[2]||0)));
  if(/跑题|偏题|离题|不符合题意/.test(text)&&!explicit.length||
    !explicit.length&&text.includes('良好')&&!bands.length)
    return review('作文档次或跑题条款需核对');
  if(!explicit.length&&!bands.length)return {...policy,offTopicScore:9,rule:'默认跑题分'};
  const values=new Set(explicit.length?explicit:bands);
  if(values.size!==1||totals.length!==1||!(totals[0]>0)||[...values][0]>totals[0])
    return review('所传作文标准的满分或跑题分不唯一');
  return {...policy,rule:explicit.length?'上传标准跑题条款':'上传标准良好档上限',
    offTopicScore:Math.round([...values][0]*3000/totals[0])/100};
}

export function applyEssayPolicy(rows,policy){
  for(const row of rows){
    if(!row.isComposition||row.maxScore!==30||!row.studentAnswer||
      /^(?:未填写|未作答|未提供照片|无作答|无|无法辨认|无法识别)[。！!]?$/u.test(row.studentAnswer.trim()))continue;
    if(policy.review&&(!policy.review.includes('跑题')||row.offTopic)){
      row.needsReview=true;row.policyReview=policy.review;continue;
    }
    if(!row.offTopic||row.awardedScore==null||policy.offTopicScore==null)continue;
    row.beforeTopicScore=row.awardedScore;
    row.awardedScore=policy.offTopicScore;
    row.machineBasis=row.basis;
    row.basis='不符合题意。按'+policy.rule+'计 '+row.awardedScore+' / 30 分。'+
      (row.marginalNotes?.[0]?.comment||'');
  }
}
const unreadable=/^(?:学生)?(?:作答|答案|字迹|笔迹)?(?:完全)?(?:无法辨认|无法识别|不可辨认|看不清|模糊不清)[。.!！]?$/;
const risk=/截断|裁切|缺页|缺图|错位|跨页|跨栏|边缘|不完整|遮挡|涂改|划销|改写|冲突|疑似|可能是|修改符号|修改病句|语病/;
export function unreadableState(row,report){
  if(row.isComposition||!(row.maxScore>0)||!unreadable.test(String(row.studentAnswer||'').trim()))return null;
  const page=report.pages.find(p=>p.sequenceNo===row.sequenceNo),q=page?.questions?.[row.questionIndex];
  const other=String(q?.studentAnswer||'').trim();
  const conflicting=other&&!unreadable.test(other);
  const same=r=>r.sequenceNo===row.sequenceNo&&r.questionIndex===row.questionIndex;
  return !q||q.number!==row.questionNumber||conflicting||page.missing||page.unreadable||
    (report.missingPrintedPages||[]).length||row.crossPageNeedsReview||row.choiceNeedsReview||
    row.answerNeedsReview||row.awardedScore>0||report.crossPageContinuations?.some(same)||
    report.visualReviewUnresolved?.some(same)||risk.test([q.prompt,q.uncertainty,row.basis].join(' '))?'review':'reread';
}
export function confirmUnreadable(row,second){
  return second?.sequenceNo===row.sequenceNo&&second?.questionIndex===row.questionIndex&&
    second?.questionNumber===row.questionNumber&&second.maxScore===row.maxScore&&
    second.awardedScore===0&&second.needsReview===false&&unreadable.test(String(second.studentAnswer||'').trim())&&
    /^已核全区，无任何得分依据[。.]?$/.test(String(second.basis||'').trim());
}

export function locationGaps(rows,report,manifest,groupNo){
  const gaps=[];
  for(const page of report.pages||[]){
    const sequence=page.sequenceNo;
    const file=manifest?.find(p=>p.groupNo===groupNo&&p.sequenceNo===sequence);
    const zones=file?.pageMode==='whole-v1'?report.templateAlignment?.pages?.[sequence-1]?.answerZones:null;
    const rects=answerRects(viewRects(file?.viewRegions),zones);
    const candidates=rows.filter(row=>row.sequenceNo===sequence&&!(report.englishVersion&&row.missingPhoto)&&!row.openResponse&&!exemptEssay(row)).map(r=>({
      page:sequence,question_number:r.questionNumber,question_index:r.questionIndex,
      student_answer:r.studentAnswer,reference_answer:r.referenceAnswer,slot_rule:r.slotRule,needs_review:r.needsReview,
      answer_region:r.answerRegion,answer_anchor:r.answerAnchor,manualPlacement:r.manualPlacement,
      awarded_score:r.awardedScore,max_score:r.maxScore,is_composition:r.isComposition,original:r}));
    for(const r of sourceRows(candidates,rects,zones)){
      if(!scoreStatus(r)||answerAnchors(r).length&&(!r.labelOnly||
        /^(?:无|未填写|未作答|无作答)$/.test(r.original.studentAnswer)))continue;
      gaps.push({sequenceNo:sequence,questionIndex:r.question_index,questionNumber:r.question_number});
    }
  }
  return gaps;
}
export function pendingLocations(group){
  const current=group.edited_result||group.analysis;
  return (current?.locationGaps||[]).filter(t=>!placeRow({page:t.sequenceNo,question_index:t.questionIndex,
    question_number:t.questionNumber},group.analysis?.viewerPlacements).manualPlacement);
}
