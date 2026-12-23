import {timedNoVisibleAnswer,timedScoreAnswerMismatch} from '../server/src/timed-score.js';
import {timedQuestionKey,validAnchor,sameTimedQuestion} from '../server/src/answer-ink.js';
import {createHash} from 'node:crypto';

// Derive from the active contract (including answerRegion). Do not bind a
// grade or an answer. Refuse an unsupported contract instead of guessing.
export function singleScoreProtocol(prompt,sequenceNo,question){
  const outputContract=JSON.parse(JSON.stringify(prompt.outputContract));
  const list=outputContract?.properties?.questions;
  const row=list?.items;
  const fixed={sequenceNo,questionIndex:question.questionIndex,questionNumber:question.number};
  if(list?.type!=='array'||!Number.isInteger(sequenceNo)||sequenceNo<1||
     !Number.isInteger(question.questionIndex)||question.questionIndex<0||
     typeof question.number!=='string'||!question.number.trim())throw Error('single_score_scope');
  for(const [k,v] of Object.entries(fixed)){
    const field=row?.properties?.[k];
    if(!field||!row.required?.includes(k)||field.enum&&!field.enum.includes(v))
      throw Error('single_score_identity');
    field.enum=[v];
  }
  list.minItems=1;list.maxItems=1;
  const text=prompt.text;
  return {text,outputContract,sha256:createHash('sha256').update(text).update(JSON.stringify(outputContract)).digest('hex')};
}

// No answer text, prompts or model-generated labels in diagnostics.
export function scoreCoverage(page,returned){
  const ids=page.questions.map((q,i)=>q.questionIndex??i);
  const seen=new Map(),out={sequenceNo:page.sequenceNo,expected:ids.length,returned:returned.length,
    wrongSheet:0,badIndex:0,wrongNumber:0,duplicates:0,missing:[]};
  for(const r of returned){
    if(r.sequenceNo!==page.sequenceNo){out.wrongSheet++;continue;}
    const i=ids.indexOf(r.questionIndex);
    if(i<0){out.badIndex++;continue;}
    if(seen.has(r.questionIndex))out.duplicates++;
    seen.set(r.questionIndex,true);
    if(!sameTimedQuestion(page.questions[i].number,r.questionNumber))out.wrongNumber++;
  }
  out.missing=ids.filter(id=>!seen.has(id));
  return out;
}
export function scoreChecklist(sequenceNo,questions){
  return '\n本张共 '+questions.length+' 个评分项。每一项的 sequenceNo 均为 '+sequenceNo+
    '，不得使用大题序号、栏号或印刷页码。逐项原样返回下面的 [sequenceNo,questionIndex,questionNumber]，不重排编号。'+
    '即使无法给分也保留该项并标待核。'+JSON.stringify(questions.map(q=>[sequenceNo,q.questionIndex,q.number]));
}
export function repairLists(page,incomplete){
  const targets=page.questions.filter(q=>incomplete.some(r=>r.questionIndex===q.questionIndex));
  const missing=new Set(incomplete.filter(r=>r.scoreDiagnostic?.reason==='missing_candidate').map(r=>r.questionIndex));
  if(missing.size<3||targets.length<5)return [targets];
  const sorted=targets.filter(q=>missing.has(q.questionIndex)).concat(targets.filter(q=>!missing.has(q.questionIndex)));
  const split=Math.ceil(sorted.length/2);
  return [sorted.slice(0,split),sorted.slice(split)];
}

// Recover a malformed whole-paper score with independent page-sized results.
export const transientScoringFailure=error=>error?.code==='network'||error?.code==='timeout';
export const retryTransientScore=(task,error,attempt,limit,retried)=>
  task==='timed_scoring'&&transientScoringFailure(error)&&!retried&&attempt+1<limit;

export async function scoreTimedPages({pages,scorePage,concurrency=1,coverage=null}){
  if(!Number.isInteger(concurrency)||concurrency<1||concurrency>2)
    throw new Error('逐页评分并发无效');
  const results=new Array(pages.length);let next=0,fatal=null;
  await Promise.all(Array.from({length:Math.min(concurrency,pages.length)},async()=>{
    while(!fatal&&next<pages.length){
      const index=next++,page=pages[index];
      try{results[index]={value:await scorePage(page)};}
      catch(error){if(error?.code==='invalid_output')results[index]={invalid:true};
        else if(transientScoringFailure(error))results[index]={interrupted:error};
        else fatal??=error;}
    }
  }));
  if(fatal)throw fatal;
  const interrupted=results.find(r=>r.interrupted);
  if(interrupted&&!results.some(r=>r.value?.questions?.length))throw interrupted.interrupted;
  const questions=[],issues=[];
  for(const [index,page] of pages.entries()){
    const outcome=results[index];
    if(coverage)coverage.push({...scoreCoverage(page,outcome.value?.questions||[]),invalid:!!outcome.invalid});
    if(outcome.interrupted){
      if(coverage)coverage.at(-1).interruption=outcome.interrupted.code;
      issues.push('第 '+page.sequenceNo+' 张评分请求中断，保留其他结果并按原题补评');
      continue;
    }
    if(outcome.invalid){issues.push('第 '+page.sequenceNo+' 张逐题评分输出无效');continue;}
    const result=outcome.value;
    const valid=(result.questions||[]).filter(item=>item.sequenceNo===page.sequenceNo&&
      Number.isInteger(item.questionIndex)&&item.questionIndex>=0&&item.questionIndex<page.questions.length);
    questions.push(...valid);
    if(valid.length<page.questions.length)issues.push('第 '+page.sequenceNo+' 张有题目尚未得到可对应的评分');
    issues.push(...(result.issues||[]));
  }
  return {questions,issues};
}

// High character overlap can hide a changed digit or word. A repair
// must not silently substitute the exact transcript of a different item.
function copiedSibling(page,index,answer){
  const text=v=>String(v??'').normalize('NFKC').replace(/\s+/gu,'');
  const actual=text(page.questions[index].studentAnswer),incoming=text(answer);
  if(!actual||actual===incoming||incoming.length<3||
     timedNoVisibleAnswer(actual)||timedNoVisibleAnswer(incoming))return false;
  return page.questions.some((q,i)=>i!==index&&text(q.studentAnswer)===incoming);
}

// Do not collapse other questions into an index map. An unrelated duplicate
// must stay visible to the normalizer. Keep the human flag on partial repairs.
export function mergeFocusedScores({pages,previous,focused,sequenceNo,targetIndexes,standards,normalize,same}){
  let questions=previous.slice();
  const count={accepted:0,retainedForReview:0,rejected:0,missing:0};
  for(const index of targetIndexes){
    const at=r=>r.sequenceNo===sequenceNo&&r.questionIndex===index;
    const existing=questions.filter(at),matches=focused.filter(at);
    if(!matches.length){count.missing++;continue;}
    const candidate=matches[0],page=pages.find(p=>p.sequenceNo===sequenceNo),question=page?.questions[index];
    if(!question||matches.length!==1||existing.length>1||existing[0]?.crossPageNeedsReview||
      copiedSibling(page,index,candidate.studentAnswer)||
      !same(question.number,candidate.questionNumber)||!(candidate.maxScore>0)||
      !Number.isFinite(candidate.awardedScore)||candidate.awardedScore<0||
      candidate.awardedScore>candidate.maxScore||!String(candidate.basis||'').trim()||
      !String(candidate.studentAnswer||'').trim()){count.rejected++;continue;}
    const refs=standards.filter(q=>same(q.number,question.number));
    if(refs.length>1||refs[0]?.maxScore!=null&&refs[0].maxScore!==candidate.maxScore){
      count.rejected++;continue;
    }
    const before=normalize(pages,questions,{hasReference:true}).items.find(at);
    const replacement={...candidate};
    const merged=questions.filter(r=>!at(r)).concat(replacement);
    const after=normalize(pages,merged,{hasReference:true}).items.find(at);
    if(!before||before.scoreDiagnostic?.reason==='number_mismatch'||!after||after.awardedScore==null||
       before.awardedScore!=null&&(!before.needsReview||after.needsReview||candidate.needsReview!==false)){
      count.rejected++;continue;
    }
    if(candidate.needsReview!==false||after.needsReview){
      replacement.answerNeedsReview=true;
      replacement.needsReview=true;
      count.retainedForReview++;
    }
    questions=merged;count.accepted++;
  }
  return {questions,count};
}

// A last, bounded read for absent rows only. Never retry a conflicting,
// protected or duplicate row through this path. Fail closed on any ambiguity.
export async function recoverAbsentScores({pages,questions,standards,same,normalize,ask}){
  const attempts=[];
  let rows=questions;
  for(const page of pages)for(const question of page.questions){
    const {questionIndex,number}=question;
    if(rows.some(r=>r.sequenceNo===page.sequenceNo&&r.questionIndex===questionIndex))continue;
    const refs=standards.filter(q=>same(q.number,number));
    if(refs.length!==1||!Number.isFinite(refs[0].maxScore)||refs[0].maxScore<=0||refs[0].isComposition||
       pages.flatMap(p=>p.questions).filter(q=>same(q.number,number)).length!==1)continue;
    const record={sequenceNo:page.sequenceNo,questionIndex,status:'rejected'};
    attempts.push(record);
    let result;
    try{result=await ask(page,question,refs[0]);}
    catch(error){
      record.status='failed';
      if(['auth','rate_limit'].includes(error.code))return {rows,attempts};
      continue;
    }
    if(result?.questions?.length!==1){record.reason="count";continue;}
    const candidate=result.questions[0];
    if(candidate?.isComposition||candidate?.maxScore!==refs[0].maxScore||
      candidate.sequenceNo!==page.sequenceNo||candidate.questionIndex!==questionIndex||
      !same(candidate.questionNumber,number)||!String(candidate.referenceAnswer||'').trim()){
      record.reason=candidate?.sequenceNo!==page.sequenceNo?'sheet':candidate.questionIndex!==questionIndex?'index':
        !same(candidate.questionNumber,number)?'number':candidate.maxScore!==refs[0].maxScore?'max':'reference_or_type';
      continue;
    }
    const merged=mergeFocusedScores({pages,previous:rows,sequenceNo:page.sequenceNo,
      targetIndexes:[questionIndex],focused:[{...candidate,answerNeedsReview:true,needsReview:true}],
      standards,normalize,same});
    if(!merged.count.accepted){record.reason='score_or_answer_conflict';continue;}
    rows=merged.questions;
    record.status='pending';
  }
  return {rows,attempts};
}

// This is a grading decision on an observed but undecipherable response.
// A missing candidate, a schema failure or an unverified page is not an answer.
const ambiguousInk=/无法(?:可靠|准确|完全|清晰|逐字)?(?:辨认|辨别|识别|读清|读出|区分|确定|转写|判断|确认)|难以(?:准确|可靠)?(?:辨认|识别|区分|判断)|不能(?:可靠|准确)?(?:辨认|逐字|区分|确定|判断|确认)|字迹.{0,6}(?:不清|模糊|潦草)|看不清|字形.{0,8}存疑|不能确认/;
const seenInk=/笔迹|字迹|字形|手写|草写|连笔|涂改|改写句|写有|写了|重写|划销|疑似[“「]?[A-D]|[A-D]或[A-D]|有作答|可见作答/;
const excluded=/未提供照片|缺图|缺页|漏拍|未拍摄|缺少.{0,6}(?:原图|图片|评分标准|参考答案|细则)|未加载|图片损坏|图像损坏|缺失页面|答题区.{0,5}(?:未拍|缺失|未显示|被裁掉)|原图缺失|整张模糊|系统异常|识别失败|图像模糊|整页模糊|照片模糊|图片模糊|原图被裁|照片被裁|超时|网络失败|接口失败|未返回|不存在对应|错位|不对应|分值冲突|满分冲突|分值不明|评分标准.{0,8}(?:不明|不清|冲突|缺失)|已明确得|可得\s*[1-9]|得分点.{0,4}明确/;
export function scoreAmbiguousInk(report,rows,standards){
  const decisions=[];
  if(!Array.isArray(rows)||!Array.isArray(standards)||!Array.isArray(report.pages)||
     report.missingPrintedPages?.length||report.missingSequenceNumbers?.length||
     report.unresolvedDuplicatePages?.length||report.pages.some(p=>p.missing))return decisions;
  const all=report.pages.flatMap(p=>p.questions||[]);
  for(const row of rows){
    if(!row||row.awardedScore!==null||row.rawAwardedScore!=null||row.isComposition||row.openResponse||
      row.crossPageNeedsReview||row.scoreDiagnostic||row.finalGap&&row.finalGap.reason!=='no_award'||
      !Number.isFinite(row.maxScore)||row.maxScore<=0||!row.questionNumber||
      !Number.isInteger(row.questionIndex)||!Number.isInteger(row.sequenceNo))continue;
    const at=r=>r.sequenceNo===row.sequenceNo&&r.questionIndex===row.questionIndex;
    const page=report.pages.find(p=>p.sequenceNo===row.sequenceNo),q=page?.questions?.[row.questionIndex];
    const same=n=>sameTimedQuestion(n,row.questionNumber);
    if(!q||!same(q.number)||q.isComposition||q.printed?.kind==='essay'||q.printed?.continuesNextSheet||
      q.answerEvidence?.printedMatch||report.crossPageContinuations?.some(at)||
      report.visualReviewUnresolved?.some(at)||rows.filter(at).length!==1||
      all.filter(other=>same(other.number)).length!==1||copiedSibling(page,row.questionIndex,row.studentAnswer))continue;
    const refs=standards.filter(s=>same(s.number));
    if(refs.length!==1||refs[0].isComposition||refs[0].maxScore!==row.maxScore||
      !String(refs[0].answer||refs[0].criteria||'').trim())continue;
    const observation=[q.uncertainty,q.studentAnswer].join(' ');
    const basis=String(row.basis||'').split(/\s*待核[：:]/u)[0];
    if(!String(q.studentAnswer||'').trim()||!String(row.studentAnswer||'').trim()||
      !seenInk.test(observation)||!ambiguousInk.test(observation)||!ambiguousInk.test(basis)||
      excluded.test([observation,basis].join(' ')))continue;
    // Prefer the identified question's own transcription over a scorer's
    // free-form description. Do not manufacture text or shift coordinates.
    if(timedScoreAnswerMismatch(q,row,page.questions.filter(other=>other!==q))){
      if(!q.uncertainty||!ambiguousInk.test(q.uncertainty)||!seenInk.test(q.uncertainty))continue;
      row.studentAnswer=q.studentAnswer;
      delete row.answerRegion;
    }
    row.awardedScore=0;
    row.needsReview=true;
    row.answerNeedsReview=true;
    row.basis='可见作答笔迹，但无法可靠判定有效答案，按规则计 0 分。教师可核对原图后改分。';
    decisions.push({sequenceNo:row.sequenceNo,questionIndex:row.questionIndex,
      questionNumber:row.questionNumber,reason:'ambiguous_ink',score:0});
  }
  return decisions;
}

// A sheet quality warning may concern a different question. Reopen only a
// photographed, registered answer with its own verified boxes. Never remove
// the sheet warning, and never interpret a failed local read as a blank.
export function localReviewRegions(report,page,question,index){
  const layout=report.templateAlignment;
  const seq=page.sequenceNo;
  if(!page.unreadable||page.missing||layout?.pageMode!=='whole-v1'||!report.blankLayout?.complete||
    !question?.printed?.crossColumn||question.printed.kind!=='written'||question.printed.continuesNextSheet||
    question.answerEvidence?.printedMatch||report.missingSequenceNumbers?.includes(seq)||
    layout.disagreements?.some(r=>r.sequenceNo===seq)||report.visualReviewUnresolved?.some(r=>
      r.sequenceNo===seq&&r.questionIndex===index))return null;
  const a=layout.pages.find(p=>p.sequenceNo===seq);
  if(!a||a.printedPage!==page.printedPage||!/^verified_(?:orb|spread)(?:_|$)/.test(a.method))return null;
  const boxes=a.answerZones?.[timedQuestionKey(question.number)];
  if(!Array.isArray(boxes)||boxes.length<1||boxes.length>6||
    !boxes.every(b=>validAnchor(b)&&!b.partial&&Number.isInteger(b.panel)&&b.panel>=0))return null;
  return boxes;
}

// Repeat the save validator after ALL page, column, dispute and rubric edits.
// Never force a score by matching on position alone or by borrowing a past run.
export async function recoverFinalGaps({report,rows,standards,normalize,ask,regionFor}){
  const pages=report.pages, checks=[];
  if(!Array.isArray(pages)||!Array.isArray(rows)||!Array.isArray(standards))return checks;
  const valid=(v,m)=>Number.isFinite(v)&&v>=0&&v<=m;
  const at=(a,b)=>a.sequenceNo===b.sequenceNo&&a.questionIndex===b.questionIndex;
  const normalized=normalize(pages,rows,{hasReference:true}).items;
  for(const item of normalized){
    if(item.awardedScore!=null||item.isComposition||item.maxScore===0)continue;
    const page=pages.find(p=>p.sequenceNo===item.sequenceNo);
    const question=page?.questions?.[item.questionIndex];
    const matches=rows.filter(r=>at(r,item));
    const refs=standards.filter(q=>sameTimedQuestion(q.number,item.questionNumber));
    if(!question||page.missing||refs.length!==1||matches.length>1||
      pages.flatMap(p=>p.questions||[]).filter(q=>sameTimedQuestion(q.number,item.questionNumber)).length!==1||
      report.unresolvedDuplicatePages?.length||report.crossPageContinuations?.some(t=>at(t,item))||
      question.printed?.continuesNextSheet||question.isComposition)continue;
    const regions=localReviewRegions(report,page,question,item.questionIndex);
    if(page.unreadable&&!regions)continue;
    const standard=refs[0],prev=matches[0],max=standard.maxScore;
    const wrongNumber=item.scoreDiagnostic?.reason==='number_mismatch';
    if(wrongNumber&&(!prev||page.unreadable||question.answerEvidence?.printedMatch||
      report.visualReviewUnresolved?.some(t=>at(t,item))||
      report.templateAlignment?.disagreements?.some(t=>t.sequenceNo===page.sequenceNo)||
      !String(question.prompt||'').trim()||!String(standard.answer||standard.criteria||'').trim()))continue;
    if(!Number.isFinite(max)||max<=0||standard.isComposition||prev?.isComposition||
      prev?.crossPageNeedsReview||prev?.choiceNeedsReview||
      prev&&!wrongNumber&&(!sameTimedQuestion(question.number,prev.questionNumber)||prev.maxScore!==max)||
      !prev&&report.absentScoreChecks?.some(t=>at(t,item)))continue;
    const check={sequenceNo:item.sequenceNo,questionIndex:item.questionIndex,
      reason:wrongNumber?'number_mismatch':valid(prev?.awardedScore,max)?'answer_mismatch':'no_award',status:'unresolved',...(regions?{localVerifiedBoxes:regions.length}:{})};
    checks.push(check);
    try{
      const result=await ask(page,{number:question.number,prompt:question.prompt,
        questionIndex:item.questionIndex,visiblePoints:max},standard,regions);
      if(result?.questions?.length!==1)continue;
      const c=result.questions[0];
      if(!c||!at(c,item)||!sameTimedQuestion(c.questionNumber,question.number)||
        c.isComposition||c.crossPageNeedsReview||c.maxScore!==max||!valid(c.awardedScore,max)||
        !String(c.studentAnswer||'').trim()||!String(c.referenceAnswer||'').trim()||
        !String(c.basis||'').trim()||timedNoVisibleAnswer(c.studentAnswer)&&c.awardedScore!==0)continue;
      if(wrongNumber&&(copiedSibling(page,item.questionIndex,c.studentAnswer)||
        !String(question.studentAnswer||'').trim()||excluded.test(String(c.basis))||
        String(question.studentAnswer).normalize('NFC').replace(/\s+/gu,'')!==
          String(c.studentAnswer).normalize('NFC').replace(/\s+/gu,'')))continue;
      if(regions&&(timedNoVisibleAnswer(c.studentAnswer)||copiedSibling(page,item.questionIndex,c.studentAnswer)||
        !String(question.studentAnswer||'').trim()||timedNoVisibleAnswer(question.studentAnswer)||
        excluded.test(String(c.basis||''))||!prev||prev.awardedScore!==c.awardedScore||
        timedScoreAnswerMismatch({studentAnswer:prev.studentAnswer},c)))continue;
      const fresh={...c,answerNeedsReview:true,needsReview:true};
      delete fresh.answerRegion;
      const area=regionFor?.(c.answerRegion,page.sequenceNo);
      if(area)fresh.answerRegion=area;
      const others=rows.filter(r=>!at(r,item));
      const verified=normalize(pages,[...others,fresh],{hasReference:true}).items.find(r=>at(r,item));
      if(!verified||verified.scoreDiagnostic||verified.awardedScore!==c.awardedScore||
         verified.maxScore!==max||!verified.needsReview)continue;
      // The original reading stays in report.pages. Preserve the competing
      // proposal inside the private report, not in log lines or public text.
      if(prev){
        check.previous={studentAnswer:prev.studentAnswer,awardedScore:prev.awardedScore,basis:prev.basis,
          ...(wrongNumber?{questionNumber:prev.questionNumber,maxScore:prev.maxScore}:{})};
        rows[rows.indexOf(prev)]=fresh;
      }else rows.push(fresh);
      check.status='pending';
    }catch(error){
      check.status='failed';
      if(['auth','rate_limit','unsupported_model'].includes(error.code))break;
    }
  }
  return checks;
}

// A last-sheet essay heading may get a neighbouring short-answer score.
// A conflicting maximum is never converted by rescaling the original award.
// Only accept an independent original-image check of a purely printed heading.
// A confirmed absence of visible writing still needs teacher review.
export async function checkHeadingConflict({report,rows,standards,ask,mode}){
  if(!['auto','none'].includes(mode)||!report.blankLayout?.complete||!report.pages?.length||
    report.templateAlignment?.layout==='paired_pages'||report.missingPrintedPages?.length||
    report.missingSequenceNumbers?.length||report.unresolvedDuplicatePages?.length||
    report.templateAlignment?.disagreements?.length||
    report.blankLayout.pages?.length!==report.pages.length||
    !report.blankLayout.pages.every(p=>p?.hasEssayBodySpace===false)||
    !report.pages.every((p,i)=>p.printedPage===i+1&&p.sequenceNo===i+1&&!p.missing&&!p.unreadable))return;
  const refs=standards.filter(s=>s.isComposition);
  if(refs.length!==1||refs[0].maxScore!==30)return;
  const page=report.pages.at(-1);
  const indices=page.questions.map((q,i)=>q.printed?.kind==='essay'&&q.printed.headingOnly&&
    sameTimedQuestion(q.number,refs[0].number)?i:-1).filter(i=>i>=0);
  if(indices.length!==1)return;
  const index=indices[0],q=page.questions[index];
  const matches=rows.filter(r=>r.sequenceNo===page.sequenceNo&&r.questionIndex===index);
  if(matches.length!==1)return;
  const row=matches[0];
  if(!sameTimedQuestion(row.questionNumber,q.number)||row.maxScore===30||row.marginalNotes?.length||
    row.crossPageNeedsReview||q.printed.continuesNextSheet||row.offTopic||
    report.crossPageContinuations?.some(x=>x.sequenceNo===page.sequenceNo)||
    String(q.studentAnswer||'').length>60||String(row.studentAnswer||'').length>60)return;
  const check={sequenceNo:page.sequenceNo,questionIndex:index,status:'unresolved'};
  report.essayBoundaryCheck=check;
  try{
    const out=await ask(q.number);
    if(out?.state!=='heading_only'||out.hasWriting!==false||out.hasBodySpace!==false||
      out.hasContinuation!==false||out.earlierAnswer!==true||!Number.isInteger(out.confidence)||out.confidence<90||out.confidence>100)return;
    check.status='pending';
    check.previous={studentAnswer:q.studentAnswer,proposal:{...row}};
    q.studentAnswer='未填写';
    q.uncertainty='原评分分值冲突，复查原图未见作文正文，须教师核对。';
    Object.assign(row,{maxScore:30,awardedScore:0,isComposition:true,studentAnswer:'未填写',
      referenceAnswer:refs[0].answer||refs[0].criteria,needsReview:true,answerNeedsReview:true,
      basis:q.uncertainty,essayConflictReview:true,marginalNotes:[]});
    delete row.answerRegion;
  }catch{check.status='failed';}
}

// Separate an observation ("no clear edit seen") from a literal answer.
// An observation only triggers a blind read. It is never itself proof of a score.
export function answerObservation(q){
  const value=String(q.studentAnswer??'').normalize('NFKC').trim();
  if(excluded.test(value)||/另纸|跨页|截断|遮挡|缺失|未拍全|未展示|另见/.test(value))return null;
  if(q.printed?.kind==='revision'){
    // Consume a status vocabulary, independently of word order. Remaining
    // text, quoted replacements or punctuation indicating detail disqualify it.
    const negative=/^(?:本题|该题|本页)?(?:未见到?|未发现|未(?:能)?(?:辨认|识别|看)(?:出|到|清)?|无|没有)/;
    const context=value.replace(negative,'').replace(/[。.!！]$/,'');
    if(negative.test(value)&&/(?:修改|编辑|作答|符号|涂改)/.test(context)&&
      !context.replace(/任何|清晰|明确|有效|学生|明显|清楚|具体|手写|字迹|笔迹|修改|编辑|作答|标记|痕迹|符号|涂改|辨认|识别|可见|辨|[的可、,/或及和与]/gu,''))return 'no_clear_edits';
  }
  if(/^(?:无法|不能|难以|未能)(?:准确|清晰|可靠)?(?:识别|辨认|读出|辨别)/.test(value)&&
    seenInk.test([value,q.uncertainty].join(' ')))return 'unreadable_ink';
  return null;
}

export async function confirmObservedAnswer({report,rows,checks,standards,read,normalize}){
  for(const check of checks){
    if(check.status!=='unresolved'||check.reason!=='answer_mismatch')continue;
    const page=report.pages.find(p=>p.sequenceNo===check.sequenceNo);
    const q=page?.questions?.[check.questionIndex];
    const observation=q&&answerObservation(q);
    const at=r=>r.sequenceNo===check.sequenceNo&&r.questionIndex===check.questionIndex;
    const matches=rows.filter(at),ref=standards.filter(s=>sameTimedQuestion(q?.number,s.number));
    if(!observation||matches.length!==1||ref.length!==1||ref[0].isComposition||
      q.printed?.continuesNextSheet||q.answerEvidence?.printedMatch||page.unreadable||page.missing||
      report.missingPrintedPages?.length||report.missingSequenceNumbers?.length||
      report.crossPageContinuations?.some(at)||report.unresolvedDuplicatePages?.length)continue;
    const prev=matches[0],max=ref[0].maxScore;
    if(prev.isComposition||prev.maxScore!==max||!(max>0)||!sameTimedQuestion(prev.questionNumber,q.number)||
      prev.crossPageNeedsReview||prev.choiceNeedsReview||!Number.isFinite(prev.awardedScore)||
      prev.awardedScore<0||prev.awardedScore>max)continue;
    try{
      const result=await read(page,q,check.questionIndex);
      const raw=String(result?.transcription??'').trim();
      const compact=s=>String(s??'').normalize('NFKC').replace(/\s+/gu,'');
      if(!result||!Number.isInteger(result.confidence)||result.confidence<85||result.confidence>100||
        !result.completeView||!result.sameQuestion||result.continuesElsewhere)continue;
      let text,award,basis;
      if(result.state==='readable'&&result.hasInk===true&&raw&&!timedNoVisibleAnswer(raw)&&
        compact(raw)===compact(prev.studentAnswer)&&!copiedSibling(page,check.questionIndex,raw)&&
        !answerObservation({...q,studentAnswer:raw})&&String(prev.basis||'').trim()){
        text=raw;award=prev.awardedScore;basis=prev.basis;
      }else if(!raw&&prev.awardedScore===0&&
        (timedNoVisibleAnswer(prev.studentAnswer)||answerObservation({...q,studentAnswer:prev.studentAnswer}))&&
        (result.state==='empty'&&result.hasInk===false&&observation==='no_clear_edits'||
         result.state==='unreadable'&&result.hasInk===true)){
        text=result.state==='empty'?'未填写':'无法辨认';
        award=0;basis=result.state==='empty'?'独立复核未见明确修改，建议 0 分，教师可核对原图。':
          '独立复核可见笔迹但未提取到有效作答，按规则建议 0 分，仍需核对。';
      }else continue;
      const revised={...prev,studentAnswer:text,awardedScore:award,basis,needsReview:true,answerNeedsReview:true};
      delete revised.answerRegion;
      const corrected={...q,studentAnswer:text};
      const pages=report.pages.map(p=>p===page?{...p,questions:p.questions.map(x=>x===q?corrected:x)}:p);
      const item=normalize(pages,rows.map(r=>r===prev?revised:r),{hasReference:true}).items.find(at);
      if(!item?.needsReview||item.awardedScore!==award||item.maxScore!==max||item.scoreDiagnostic)continue;
      check.previous={read:q.studentAnswer,studentAnswer:prev.studentAnswer,awardedScore:prev.awardedScore,basis:prev.basis};
      check.status='pending';check.confirmedState=result.state;
      q.studentAnswer=text;rows[rows.indexOf(prev)]=revised;
    }catch(error){
      check.readFailure=true;
      if(['auth','rate_limit','unsupported_model'].includes(error.code))break;
    }
  }
}
