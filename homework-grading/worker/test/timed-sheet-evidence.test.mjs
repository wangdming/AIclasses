import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {timedQuestionKey as key} from '../../server/src/answer-ink.js';
import {reconcileTimedScoresWithRubric,applyTimedRubricWeights} from '../../server/src/timed-rubric.js';
import {auditSheetStarts,getOrCreateTimedTemplateQuestionMap,validateTimedTemplateQuestionMap,
  alignTimedQuestionsToTemplateMap,timedTemplateScoreMapIssues} from '../timed-template-question-map.mjs';
import {blankLayout} from '../timed-blank-layout.mjs';
import {locateTimedErrors} from '../timed-mark-budget.mjs';
const labels='1.1 1.2 2.1 2.2 2.3 2.4 3.1 3.2 3.3 4.1.1 4.1.2 4.1.3 4.2.1 4.2.2 4.2.3 4.2.4 4.2.5 5'.split(' ');
const maxima=[16,3,3,3,3,3,3,3,4,3,3,3,5,3,4,3,5,30];
const questions=labels.map((number,i)=>({number,maxScore:maxima[i],normalizedMaxScore:maxima[i],criteria:'按图核对',isComposition:i===17}));
const rubric={documents:[{questions,normalization:{}}]};
const plan=n=>({version:1,unresolved:[],pages:[labels.slice(0,n),labels.slice(n)].map((questionNumbers,i)=>({printedPage:i+1,questionNumbers}))});
const rows=()=>questions.map((q,i)=>({...q,questionNumber:q.number,sequenceNo:i<9?1:2,questionIndex:i%9,awardedScore:1,needsReview:false}));
const sandbox=async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'sheet-evidence-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));return dir;
};
const base={batchId:'batch',blankSha256:'a'.repeat(64),agentId:'a',templateImages:['front','back'],promptSha256:'b'.repeat(64),rubric};
test('三层数字、字母外的层级标点、独立作文不被上一题吸收；保留子问边界',()=>{
  for(const [a,b] of [['４．１．２','四（一）-2'],['3.2','三、2'],['4.2.1(2)','四（二）1（2）']])assert.equal(key(a),key(b));
  assert.notEqual(key('4.2.12'),key('4.2.1(2)'));
  assert.notEqual(key('4.1.1'),key('4.2.1'));
  const items=rows();
  assert.deepEqual(reconcileTimedScoresWithRubric(items,rubric).issues,[]);
  assert.deepEqual(applyTimedRubricWeights(items,rubric).issues,[]);
  assert.equal(items.reduce((s,i)=>s+i.maxScore,0),100);
  const conflict=rows();Object.assign(conflict[10],{maxScore:4,awardedScore:4});
  reconcileTimedScoresWithRubric(conflict,rubric);
  assert.equal(conflict[10].awardedScore,null);
  assert.equal(conflict[10].needsReview,true);
  assert.equal(conflict[10].scoreDiagnostic.providedAward,4);
  assert.equal(conflict.reduce((s,i)=>s+i.maxScore,0),100);
});
test('映射与计分对照能跨题号格式，仍拒绝错张和错小节',()=>{
  const report={pages:plan(9).pages.map(p=>({...p,sequenceNo:p.printedPage,questions:p.questionNumbers.map(n=>({number:key(n)}))}))};
  alignTimedQuestionsToTemplateMap(report,plan(9));
  assert.deepEqual(report.pages.flatMap(p=>p.questions.map(q=>q.number)),labels);
  assert.deepEqual(timedTemplateScoreMapIssues(rows(),report,plan(9),rubric),[]);
  assert.ok(timedTemplateScoreMapIssues(rows(),report,plan(12),rubric).length);
  const duplicate=plan(9);duplicate.pages[1].questionNumbers[3]='四（一）-1';
  assert.throws(()=>validateTimedTemplateQuestionMap(duplicate,rubric,2));
  const reversed=plan(9);reversed.pages.reverse();
  assert.throws(()=>validateTimedTemplateQuestionMap(reversed,rubric,2));
});
const items=n=>labels.map((number,i)=>({id:i+1,sheet:i<n?1:2,stem:'示例指令'}));
const edges=n=>({edges:[{sheet:1,first:1,last:n,firstStem:'第一指令',lastStem:'末尾指令'},
  {sheet:2,first:n+1,last:labels.length,firstStem:'后张指令',lastStem:'作文任务'}]});
test('整卷先行，独立批内起题核对拒绝材料错张，按标准序号还原乱序返回',async t=>{
  const cacheDir=await sandbox(t);let reads=0,calls=0;
  const options={...base,cacheDir,verifySheets:opts=>auditSheetStarts({...base,...opts,runTask:async req=>{
    assert.ok(calls);reads++;assert.deepEqual(req.images,base.templateImages);
    assert.doesNotMatch(req.suffix,/questionNumbers|studentAnswer/);
    return opts.edges?edges(9):{items:items(9).reverse()};
  }}),generate:async({attempt,lastError})=>{calls++;if(attempt)assert.match(lastError,/冲突/);return plan(attempt?9:12);}};
  const results=await Promise.all([getOrCreateTimedTemplateQuestionMap(options),getOrCreateTimedTemplateQuestionMap(options)]);
  assert.deepEqual(results,[plan(9),plan(9)]);assert.equal(reads,1);assert.equal(calls,2);
  await assert.rejects(getOrCreateTimedTemplateQuestionMap({...options,batchId:'x',generate:async()=>plan(12)}),/冲突/);
  assert.equal((await fs.readdir(cacheDir)).length,1);
  assert.deepEqual(await getOrCreateTimedTemplateQuestionMap({...options,batchId:'other',verifySheets:async()=>plan(8),generate:async()=>plan(8)}),plan(8));
});
test('缺号、重复、缺证据时独立查边界，不把断号当成整卷或吞掉网络错误',async t=>{
  const cacheDir=await sandbox(t),calls=[];
  const run=async(result,batchId)=>getOrCreateTimedTemplateQuestionMap({...base,cacheDir,batchId,
    generate:async()=>plan(8),verifySheets:opts=>auditSheetStarts({...base,...opts,runTask:async req=>{
      calls.push(req.focusedName);
      if(opts.edges)return result;
      const list=items(8);
      if(!opts.attempt)list[1].id=1;else{assert.match(req.suffix,/重复/);list.pop();}
      return {items:list};
    }})});
  assert.deepEqual(await run(edges(8),'other'),plan(8));
  assert.equal(calls.length,3);
  const bad=edges(8);bad.edges[1].first=10;
  await assert.rejects(run(bad,'gap'),/不连续/);
  const unknown=edges(8);unknown.edges[0].lastStem='材料';
  await assert.rejects(run(unknown,'no'),/题干证据/);
  let n=0;
  await assert.rejects(getOrCreateTimedTemplateQuestionMap({...base,cacheDir,
    generate:async()=>plan(9),verifySheets:async()=>{n++;throw Object.assign(Error('network'),{code:'network'});}}),/network/);
  assert.equal(n,1);assert.equal((await fs.readdir(cacheDir)).length,1);
});
test('无题材料张可留空；未知张、错序与无效序号不可替代证据',async()=>{
  const templateImages=['front','material','back'];
  const read=list=>auditSheetStarts({...base,templateImages,runTask:async()=>({items:list})});
  assert.deepEqual((await read(items(10).map(v=>({...v,sheet:v.sheet===2?3:1})))).pages.map(p=>p.questionNumbers.length),[10,0,8]);
  for(const invalid of [{sheet:0},{sheet:9},{id:'2'},{id:19},{sheet:3},{stem:'标题'}]){
    const list=items(10);Object.assign(list[1],invalid);await assert.rejects(read(list));
  }
});
test('空布局不写缓存，已有正确校验码的空布局仍须重建',async t=>{
  const directory=await sandbox(t),map=plan(9);
  let fail=true,reads=0;
  const options={...base,directory,map,images:base.templateImages,runTask:async({pageNo})=>{
    reads++;return fail?null:{printedPage:pageNo,columns:3,hasEssayBodySpace:false,
      questions:map.pages[pageNo-1].questionNumbers.map(number=>({number,stem:'题目',example:'',column:1,areas:[],confidence:0,kind:'choice'}))};
  }};
  await assert.rejects(blankLayout(options),/第 1 张/);assert.deepEqual(await fs.readdir(directory),[]);
  fail=false;const built=await blankLayout(options);
  assert.equal((await blankLayout(options)).hit,true);assert.equal(reads,5);
  const file=path.join(directory,built.fingerprint+'.json');
  const saved=JSON.parse(await fs.readFile(file));saved.pages[0]=null;
  saved.checksum=createHash('sha256').update(JSON.stringify(saved.pages)).digest('hex');
  await fs.writeFile(file,JSON.stringify(saved));
  assert.equal((await blankLayout(options)).hit,false);assert.equal(reads,7);
});
test('非法定位输出有限拆组，不扩散网络错误，保持题号和原图',async()=>{
  for(const code of ['invalid_output','network']){
    const calls=[];
    await locateTimedErrors({rows:rows().slice(1,4),image:'original',pageNo:1,missing:()=>true,reasons:()=>[],
      runTask:async q=>{assert.deepEqual(q.images,['original']);
        calls.push(JSON.parse(q.suffix.split('<wrong_answers>')[1].split('</')[0]).map(x=>x.questionIndex));
        throw Object.assign(Error(),{code});},accept:()=>assert.fail(),onFailure:()=>{}});
    assert.deepEqual(calls,code==='network'?[[1,2,3]]:[[1,2,3],[1,2],[3]]);
  }
});
import {printedFragments} from '../timed-template-question-pages.mjs';
test('逐张读取也错置时，印刷题干在其他张的独占证据可阻断，识别缺失不当否定证据',async()=>{
  const stem='依照给出的路线图，选择最适合这家人的参观顺序。';
  const pages=['阅读材料标题及作者介绍与背景资料',stem].map(text=>({fragments:printedFragments(text)}));
  const read=(n,ocrPages)=>auditSheetStarts({...base,ocrPages,runTask:async()=>({
    items:items(n).map(q=>q.id===11?{...q,stem}:q)})});
  await assert.rejects(read(12,pages),/仅在其他张/);
  assert.deepEqual(await read(9,pages),plan(9));
  assert.deepEqual(await read(9,[pages[0],{}]),plan(9));
});
test('作文按本卷标准确定，不把普通第五小题指向同张独立的第5大题',()=>{
  const report={pages:[{printedPage:2,questions:[{number:'5',isComposition:false},{number:'习作',isComposition:true}]}]};
  alignTimedQuestionsToTemplateMap(report,plan(9),rubric);
  assert.deepEqual(report.pages[0].questions.map(x=>x.number),['4.2.5','5']);
  const another={pages:[{printedPage:1,questions:[{number:'作文',isComposition:true}]}]};
  alignTimedQuestionsToTemplateMap(another,{pages:[{questionNumbers:['五-1','六']}]},
    {documents:[{questions:[{number:'五-1',maxScore:4},{number:'六',maxScore:30,isComposition:true}]}]});
  assert.equal(another.pages[0].questions[0].number,'六');
});
test('有独占印刷证据反驳清单时不能通过只看边界来覆盖反证',async t=>{
  const cacheDir=await sandbox(t),stem='根据资料提供的路线选择合适的参观线路';
  const ocrPages=['其他不同的阅读材料只有文章没有小题',stem].map(t=>({fragments:printedFragments(t)}));
  let calls=0;
  await assert.rejects(getOrCreateTimedTemplateQuestionMap({...base,cacheDir,generate:async()=>plan(12),
    verifySheets:opts=>auditSheetStarts({...base,...opts,ocrPages,runTask:async()=>{
      calls++;return opts.edges?edges(12):{items:items(12).map(q=>q.id===11?{...q,stem}:q)};
    }})}),/仅在其他张/);
  assert.equal(calls,2);assert.deepEqual(await fs.readdir(cacheDir),[]);
});
test('标准与子题混用不同编号格式仍按层级核分，不把独立子题重计',()=>{
  const report={pages:[{printedPage:1,sequenceNo:1}]};
  const getIssues=(qs,rows)=>timedTemplateScoreMapIssues(rows.map(([questionNumber,maxScore])=>({sequenceNo:1,questionNumber,maxScore})),
    report,{pages:[{printedPage:1,questionNumbers:qs.map(q=>key(q[0]))}]},
    {documents:[{questions:qs.map(([number,maxScore])=>({number,maxScore}))}]});
  assert.deepEqual(getIssues([['4.1.1',2]],[['四（一）-1(1)',1],['四（一）-1(2)',1]]),[]);
  assert.deepEqual(getIssues([['4.1.1',2],['4.1.1(1)',1]],[['四（一）-1',2],['四（一）-1(1)',1]]),[]);
  assert.ok(getIssues([['4.1.1',2]],[['四（一）-11',2]]).length);
});
