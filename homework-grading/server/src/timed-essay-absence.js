import {sameTimedQuestion} from './answer-ink.js';
import {explicitEssayAbsence} from './timed-score.js';

// Layout evidence comes from the reviewed blank, never from a guessed score,
// a missing anchor, a student's identity or a model-supplied exemption flag.
const uncertain=/另页|另纸|其他页|其它页|下(?:一)?页|跨页|续页|续写|漏拍|缺页|缺图|拍漏|未拍|裁切|截断|遮挡|疑似|可能|无法|不确定|看不清|模糊|辨认|有笔迹|可见手写|已提交|已作答/;
function absent(value){
  const text=String(value??'').normalize('NFKC').replace(/\s+/g,'').replace(/[。.!]$/,'');
  return explicitEssayAbsence(text)||
    /^(?:本页未见作文正文,未填写|未见本页习作正文|本页(?:未填写|未作答),未见(?:学生)?(?:习作|作文)正文|未填写\(本页只见第五题题干,未见习作正文\))$/.test(text)||
    /^(?:本页|该页)?(?:未见到?|未写|未填写|无|未)(?:可见)?(?:学生|本题)?(?:作文|习作)?(?:作答内容|作答|正文(?:或标题)?|文字)$/.test(text)||
    /^(?:本页仅显示(?:作文|习作)题目,无(?:可见|学生习作)作答内容|本页未显示学生习作内容|未作答\(本页未见\)|本页未作答,仅见习作题干,未见作文正文|本页未见到习作正文,未填写)$/.test(text);
}

function headingOnly(report,blank,sheetCount,teacher=false){
  const layout=report.templateAlignment,pages=report.pages;
  const plan=report.blankLayout;
  if(!/^[a-f0-9]{64}$/.test(blank?.sha256||'')||!Number.isInteger(sheetCount)||sheetCount<1||
    blank.pageCount!==sheetCount||plan?.complete!==true||plan.pages?.length!==sheetCount||
    !plan.pages.every((p,i)=>p?.printedPage===i+1&&p.hasEssayBodySpace===false)||
    pages?.at(-1)?.questions?.filter(q=>q.printed?.kind==='essay'&&
      q.printed.headingOnly===true&&(q.printed.continuesNextSheet===false||
        teacher&&q.printed.continuesNextSheet===true)).length!==1||
    layout?.pageMode!=='whole-v1'||layout.sha256!==blank.sha256||layout.templatePages!==sheetCount||
    layout.disagreements?.length||layout.pages?.length!==sheetCount||pages?.length!==sheetCount||
    report.missingPrintedPages?.length||report.missingSequenceNumbers?.length||
    report.unresolvedDuplicatePages?.length||report.crossPageContinuations?.some(c=>c.sequenceNo===sheetCount)||
    !pages.every((p,i)=>{
      const a=layout.pages[i];
      return !p.missing&&(teacher||!p.unreadable)&&p.sequenceNo===i+1&&p.printedPage===i+1&&
        a?.sequenceNo===i+1&&a.printedPage===i+1&&/^verified_orb(?:_|$)/.test(a.method)&&
        a.inliers>=40&&a.inlierRatio>=.25&&a.coverage>=.3;
    }))return null;
  return true;
}

// Status descriptions only. Never match a substring of a real essay.
function headingStatus(value){
  const text=String(value??'').normalize('NFKC').replace(/\s+/g,'').replace(/[。.]$/,'');
  return /^未填写(?:\(本[页张](?:只见|仅见|仅显示)(?:(?:作文|习作|征稿)|[“「][一二三四五六七八九十0-9]*、?(?:活动)?(?:征稿|习作|作文)[”」])题干(?:及要求)?,未见(?:本[页张])?(?:学生)?(?:手写)?(?:作文|习作)?正文(?:或作文纸)?\)|[;,]本[页张][只仅]见[“「][一二三四五六七八九十0-9]*、?(?:活动)?(?:作文|习作|征稿)[”」]题干,未见(?:本[页张])?(?:作文|习作)正文)$/.test(text);
}

// Classify a whole status string, never a substring of a student's text.
export function essayEvidence(value){
  const v=String(value??'').normalize('NFKC').replace(/\s+/g,'').replace(/[。.]$/,'');
  if(!v)return 'unknown';
  if(/缺页|漏拍|截断|正文不清|遮挡|字迹模糊|有手写|有笔迹|已提交|已作答/.test(v))return 'unsafe';
  // These are status descriptions, never proof of non-submission. Only
  // enable the teacher action after the independent heading-only checks.
  if(/^未填写\(本[页张]第[一二三四五六七八九十0-9]+题题干下未见(?:习作|作文)正文;是否另有后续作文页无法确认\)$/.test(v))
    return 'check_sheet';
  if(/^未填写\(本[页张]未见(?:明确)?(?:学生)?(?:(?:作文|习作)正文|作答)\)$/.test(v)||
     /^未填写(?:本[页张]|学生|独立)?(?:习作|作文)正文$/.test(v)||
     /^未填写[;,]本[页张](?:只见|仅见|只有)(?:活动)?(?:习作|作文|征稿)题干,未见(?:作文|习作)正文(?:或正文书写区)?$/.test(v)||
     /^未填写\(本[页张](?:只有|只见|仅见)(?:[“「]?(?:活动)?征稿[”」]?)?(?:作文|习作)(?:题干|要求),未见(?:手写)?(?:作文|习作)正文\)$/.test(v))
    return 'heading';
  if(/^未填写\(本[页张]仅见第[一二三四五六七八九十0-9]+题题干,其下未见(?:作文|习作)正文或方格;无法确认是否有后续页[。.]?\)$/.test(v))return 'check_sheet';
  if(/^未填写\(本[页张]题目下未见手写(?:作文|习作)\)$/.test(v)||headingStatus(v))return 'heading';
  if(absent(value))return 'absent';
  return 'other';
}
export function essaySignals(report,row){
  const q=report?.pages?.at(-1)?.questions?.[row.questionIndex];
  return {read:essayEvidence(q?.studentAnswer),scored:essayEvidence(row.studentAnswer)};
}
export function singleEssay(group,row){
  return group.analysis.essaySubmission==='included'||
    Object.values(essaySignals(group.analysis,row)).includes('check_sheet');
}

// Old batches keep their original scores. Only a teacher can resolve a
// possible separate submission. Never manufacture a placement on the title.
export function canConfirmOmission(group,row){
  const report=group.analysis;
  if(!row?.isComposition||row.maxScore!==30||row.awardedScore!==0||row.sequenceNo!==report.pages?.length||
    row.offTopic||row.marginalNotes?.length||
    !headingOnly(report,{sha256:report.templateAlignment?.sha256,pageCount:report.pages?.length},report.pages?.length,true)||
    (group.edited_result||report).questionScores?.filter(r=>r.isComposition).length!==1)return false;
  const q=report.pages.at(-1).questions?.[row.questionIndex];
  // If the template expects a separate answer sheet, the teacher can verify
  // non-submission. Never infer it automatically or hide conflicting ink.
  // Whole-sheet unreadable also covers an unrelated answer. Use evidence
  // for this essay only for the teacher option, never for automatic scoring.
  const evidence=essaySignals(report,row);
  if(evidence.read==='unsafe'||evidence.scored==='unsafe')return false;
  if(!q||row.answerNeedsReview||row.crossPageNeedsReview||row.scoreDiagnostic||
    (String(q.studentAnswer??'').trim()&&evidence.read==='other')||
    /有笔迹|可见手写|已提交|已作答|遮挡|正文被截|漏拍|缺页|疑似正文|有手写|正文不清|字迹模糊/.test(q.uncertainty||''))return false;
  return q?.printed?.kind==='essay'&&q.printed.headingOnly===true&&sameTimedQuestion(q.number,row.questionNumber)&&
    (['absent','heading','check_sheet'].includes(evidence.scored)||
     /^未填写\(本[页张](?:只见|仅见|仅显示)(?:第[一二三四五六七八九十0-9]+题|(?:作文|习作|征稿)|[“「][一二三四五六七八九十0-9]*(?:活动)?(?:征稿|习作|作文)[”」])题干(?:及印刷横线|及(?:作文|习作)?要求)?,未见(?:本页)?(?:学生)?(?:作文|习作)正文\)[。.]?$/.test(
       String(row.studentAnswer||'').normalize('NFKC').replace(/\s+/g,''))||
     /^未填写[。.]本[页张][只仅]见(?:作文|习作|征稿)题干[，,]未见(?:作文|习作)正文或续写[。.]?$/.test(row.studentAnswer)||
     /^未填写[；;，,]本页[只仅]见(?:作文|习作|征稿)题干[，,]未见(?:学生)?(?:作文|习作)?正文[。.]?$/.test(row.studentAnswer)||
     /^本页未见(?:本题|学生)?(?:习作|作文)(?:正文|文字)[，,]无法确认是否已在其他页作答[。.]?$/.test(row.studentAnswer)||
     /^本页未填写.{0,15}(?:第五.{0,5}习作正文|作文正文，仅见.{0,14}题目及要求)[。.]?$/.test(row.studentAnswer));
}

// Return the exact proposal object. Never accept a flag carried in the report.
export function omittedEssay(report,proposals,blank,rubric,sheetCount){
  if(!headingOnly(report,blank,sheetCount))return null;
  const pages=report.pages;
  const standards=rubric?.documents?.flatMap(doc=>doc.questions||[]).filter(r=>r.isComposition);
  if(standards?.length!==1||standards[0].maxScore!==30)return null;
  const essays=proposals.filter(r=>r?.isComposition);
  if(essays.length!==1)return null;
  const r=essays[0],q=pages.at(-1).questions?.[r.questionIndex];
  if(q?.printed?.kind!=='essay'||r.sequenceNo!==sheetCount||!Number.isInteger(r.questionIndex)||r.maxScore!==30||
    (r.awardedScore!==0&&r.awardedScore!==null)||r.offTopic||r.answerNeedsReview||
    r.crossPageNeedsReview||r.marginalNotes?.length||r.scoreDiagnostic||r.choiceNeedsReview||
    !sameTimedQuestion(q.number,r.questionNumber)||!sameTimedQuestion(q.number,standards[0].number)||
    proposals.filter(p=>p?.sequenceNo===sheetCount&&p.questionIndex===r.questionIndex).length!==1||
    pages.some(p=>p.questions?.some(other=>other!==q&&(other.isComposition||
      sameTimedQuestion(other.number,q.number)||/作文正文|习作正文/.test(other.number))))||
    uncertain.test([q.uncertainty,r.basis,q.studentAnswer,r.studentAnswer].join(' '))||
    !absent(r.studentAnswer)||String(q.studentAnswer??'').trim()&&!absent(q.studentAnswer))return null;
  return r;
}
export function exemptEssay(row){
  return row?.essayOmitted===true&&row.isComposition===true&&row.maxScore===30&&
    row.awardedScore===0&&row.studentAnswer==='未填写'&&!row.marginalNotes?.length&&!row.offTopic;
}

// This is a declaration about this upload, never an answer or a global default.
export function essayMode(value,subject){
  if(subject!=='chinese'||value==null)return 'auto';
  if(!['auto','included','none','partial'].includes(value))
    throw Object.assign(new Error('请选择有效的作文提交情况'),{status:422});
  return value;
}
export function declaredOmission(mode,report,blank,rubric,count){
  const rows=report.questionScores;
  if(mode!=='none'||!headingOnly(report,blank,count,true))return null;
  const essays=rows.filter(r=>r.isComposition);
  const standards=rubric?.documents?.flatMap(d=>d.questions||[]).filter(q=>q.isComposition)||[];
  const r=essays[0];
  if(essays.length!==1||standards.length!==1||standards[0].maxScore!==30||
    !sameTimedQuestion(standards[0].number,r.questionNumber)||r.scoreDiagnostic||r.offTopic||
    r.crossPageNeedsReview||r.answerNeedsReview||r.marginalNotes?.length||
    ![0,null].includes(r.awardedScore)||singleEssay({analysis:report},r)||!canConfirmOmission({analysis:report},{...r,awardedScore:0}))return null;
  const q=report.pages.at(-1)?.questions?.[r.questionIndex];
  if(!q||String(q.studentAnswer||'').trim()&&!absent(q.studentAnswer)||
    /遮挡|漏拍|有笔迹|有手写|已提交|另纸已|正文被截|看不清|模糊|缺页|已作答|正文不清|疑似正文/.test([r.basis,q.uncertainty].join(' ')))return null;
  return r;
}
export function checkEssaySubmission(rows,mode){
  if(!mode||mode==='auto')return;
  for(const row of rows.filter(r=>r.isComposition&&r.maxScore>0&&!exemptEssay(r))){
    if(mode==='none'||(mode==='included'||mode==='partial')&&(!row.studentAnswer?.trim()||absent(row.studentAnswer))){
      row.needsReview=true;
      row.policyReview=mode==='none'?'声明未交作文，但未能排除正文或缺页，请核对原图':'请核对作文是否随本份提交';
    }
  }
}
