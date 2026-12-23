import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {getOrCreateTimedTemplateQuestionMap as map,auditSheetStarts,sheetAssignments} from '../timed-template-question-map.mjs';
const stem=i=>'根据短文第'+i+'段内容填写符合要求的答案';
function options(correct,whole,weak=false){
 const size=correct.reduce((a,b)=>a+b),questions=Array.from({length:size},(_,i)=>({number:'一-'+(i+1),maxScore:1}));
 const rubric={documents:[{questions}]},templateImages=correct.map((_,i)=>'sheet-'+i);
 const labels=questions.map(q=>q.number),photos=sheetAssignments(questions,templateImages,correct.length*2-1).order;
 const pages=counts=>{let n=0;return counts.map((c,i)=>({printedPage:i+1,questionNumbers:labels.slice(n,n+=c)}));};
 const rows=pages(correct),items=rows.flatMap(p=>p.questionNumbers.map(n=>({id:labels.indexOf(n)+1,sheet:p.printedPage,stem:stem(labels.indexOf(n)+1)})));
 const edges=rows.map(({printedPage:sheet,questionNumbers:x})=>{
  const first=labels.indexOf(x[0])+1,last=labels.indexOf(x.at(-1))+1;
  return {sheet,first,last,firstStem:first?weak?'完全不同的题干没有佐证':stem(first):'',lastStem:last?stem(last):''};
 });
 return {rubric,agentId:'qwen38_flash',templateImages,blankSha256:'1'.repeat(64),promptSha256:'2'.repeat(64),batchId:'mock',
  generate:async({attempt})=>({version:1,pages:pages(whole[attempt]||whole[0]),unresolved:[]}),
  verifySheets:opts=>auditSheetStarts({rubric,photos,templateImages,...opts,runTask:async()=>opts.edges?{edges}:{items}})};
}
for(const [sizes,other] of [[[12,6,6,0],[[5,7,6,6],[5,7,4,8]]],[[2,0,3],[[1,2,2],[1,1,3]]]]){
 test('独立首尾和逐题起点吻合时允许纠正整卷映射 '+sizes,async t=>{
   const cacheDir=await mkdtemp(path.join(os.tmpdir(),'arb-'));t.after(()=>rm(cacheDir,{recursive:true,force:true}));
   const result=await map({...options(sizes,other),cacheDir});
   assert.deepEqual(result.pages.map(p=>p.questionNumbers.length),sizes);
 });
 test('题数吻合但题干不一致仍须停止 '+sizes,async t=>{
   const cacheDir=await mkdtemp(path.join(os.tmpdir(),'arb-'));t.after(()=>rm(cacheDir,{recursive:true,force:true}));
   await assert.rejects(map({...options(sizes,other,true),cacheDir}),/冲突/);
   assert.equal((await readdir(cacheDir)).length,0);
 });
}
import {mappedReadingGaps,recoverMappedItem,mappedReadProtocol} from '../timed-template-question-map.mjs';
test('定位首页、末道阅读题及作文的缺项，缺照片不造题，零分和多位题号不相混',()=>{
 const ids=['一-1','一-10','四（二）-5','五'];
 const rubric={documents:[{questions:ids.map((number,i)=>({number,isComposition:i===3,maxScore:1}))}]};
 const map={pages:[{printedPage:1,questionNumbers:ids}]};
 const r={pages:[{sequenceNo:3,printedPage:1,questions:[{number:'一-10',studentAnswer:'未填写'}]}]};
 const gaps=mappedReadingGaps(r,map,rubric);
 assert.deepEqual(gaps.map(g=>g.expected),[ids[0],ids[2],ids[3]]);
 for(const target of gaps){
   const item={sequenceNo:3,number:target.expected,visible:true,state:'written',prompt:'印刷题干',studentAnswer:'答案'};
   assert.deepEqual(mappedReadProtocol(target).outputContract.properties.number.enum,[target.expected]);
   for(const change of [{visible:false},{sequenceNo:1},{number:'错题'},{studentAnswer:''}])
     assert.equal(recoverMappedItem(r,target,{...item,...change}),false);
   assert.ok(recoverMappedItem(r,target,item));assert.ok(!recoverMappedItem(r,target,item));
 }
 assert.deepEqual(r.pages[0].questions.map(q=>q.number),ids);
 assert.deepEqual(mappedReadingGaps({pages:[]},map,rubric),[]);
 assert.deepEqual(mappedReadingGaps(r,map,rubric),[]);
});
test('空文本须另有明确证据，作文题签不能当作未交，模糊和矛盾不补零',()=>{
 for(const [state,essay,headingOnly,accepted] of [['blank',false,false,true],['blank',true,true,false],
   ['heading_only',true,true,true],['heading_only',true,false,false],['uncertain',false,false,false],
   ['written',false,false,false],['not_visible',false,false,false]]){
  const report={pages:[{sequenceNo:2,printedPage:2,questions:[]}]};
  const target={sequenceNo:2,printedPage:2,expected:'五',order:['五'],essay,headingOnly};
  const item={state,sequenceNo:2,number:'五',visible:true,prompt:'原文题号对应的问题',studentAnswer:'',uncertainty:''};
  assert.equal(recoverMappedItem(report,target,item),accepted);
  if(accepted)assert.equal(report.pages[0].questions[0].studentAnswer,essay?'未填写（本张仅见习作题干，未见习作正文）':'未填写');
  const other={pages:[{sequenceNo:2,printedPage:2,questions:[]}]};
  assert.equal(recoverMappedItem(other,target,{...item,state:'blank',uncertainty:'可能另有作答'}),false);
 }
});
import {reviewHeadingScores} from '../timed-template-question-map.mjs';
test('仅有作文题签却给了正分时须核实，保留建议分；另有正文区不误拦',()=>{
 for(const hasEssayBodySpace of [false,true]){
  const report={pages:[{sequenceNo:2,questions:[{printed:{headingOnly:true}}]}],
    blankLayout:{complete:true,pages:[{hasEssayBodySpace:false},{hasEssayBodySpace}]}};
  const row={isComposition:true,sequenceNo:2,questionIndex:0,awardedScore:2,needsReview:false};
  reviewHeadingScores(report,[row]);assert.equal(row.needsReview,!hasEssayBodySpace);assert.equal(row.awardedScore,2);
 }
});
import {normalizeTimedScores,timedScoreAnswerMismatch} from '../../server/src/timed-score.js';
import {essayEvidence} from '../../server/src/timed-essay-absence.js';
test('作文补读确认仅见题签，评分未填写是相同的可见状态。不能据此免审另交情况',()=>{
 const target={sequenceNo:1,printedPage:1,expected:'六',order:['六'],essay:true,headingOnly:true};
 const report={pages:[{sequenceNo:1,printedPage:1,questions:[]}]};
 const item={state:'heading_only',sequenceNo:1,number:'六',visible:true,prompt:'习作',studentAnswer:'',uncertainty:''};
 assert.ok(recoverMappedItem(report,target,item));
 const q=report.pages[0].questions[0];q.printed={kind:'essay',headingOnly:true};
 const score={sequenceNo:1,questionIndex:0,questionNumber:'六',studentAnswer:'未填写',maxScore:30,
    awardedScore:0,isComposition:true,needsReview:true};
 assert.equal(essayEvidence(q.studentAnswer),'heading');
 assert.match(q.uncertainty,/另纸/);
 assert.equal(timedScoreAnswerMismatch(q,score),false);
 assert.equal(timedScoreAnswerMismatch({...q,studentAnswer:'我的家乡有一座古老的城墙'},score),true);
 const {items}=normalizeTimedScores(report.pages,[score],{hasReference:true,completePaper:true});
 assert.equal(items[0].awardedScore,0);assert.notEqual(items[0].essayOmitted,true);
});
test('题签正分即使评分说明有上下文或字迹，归一化后也不能清除核分要求',()=>{
 const studentAnswer='完整的文章，需核对原稿';
 const report={pages:[{sequenceNo:1,questions:[{number:'六',prompt:'作文',printed:{kind:'essay',headingOnly:true},studentAnswer}]}],
   blankLayout:{complete:true,pages:[{hasEssayBodySpace:false}]}};
 const score={sequenceNo:1,questionIndex:0,questionNumber:'六',studentAnswer,basis:'字迹清楚，结合上下文',
   awardedScore:28,maxScore:30,isComposition:true,needsReview:false};
 reviewHeadingScores(report,[score]);
 const {items}=normalizeTimedScores(report.pages,[score],{hasReference:true,completePaper:true});
 assert.equal(items[0].awardedScore,28);
 assert.equal(items[0].answerNeedsReview,true);assert.equal(items[0].needsReview,true);
});
