import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {validateTimedTemplateQuestionMap,alignTimedQuestionsToTemplateMap,
  mergeTimedTemplateContinuations,removeTimedTemplateSectionHeadings,
  removeTimedTemplateMaterialContinuations,markTimedTemplateMaterialOnlyPages,
  timedTemplateScoreMapIssues,
  getOrCreateTimedTemplateQuestionMap} from
  '../timed-template-question-map.mjs';

const rubric={documents:[{questions:[
  ...['一1','一2','二1','二2','二3','二4','三1','三2','三3',
    '四（一）1','四（一）2','四（一）3','四（二）1','四（二）2','五1']
    .map(number=>({number,maxScore:number==='五1'?30:1}))]}]};
const candidate={version:1,unresolved:[],pages:[
  {printedPage:1,questionNumbers:['一1','一2','二1','二2']},
  {printedPage:2,questionNumbers:['二3','二4','三1','三2']},
  {printedPage:3,questionNumbers:['三3']},
  {printedPage:4,questionNumbers:['四（一）1','四（一）2','四（一）3']},
  {printedPage:6,questionNumbers:['四（二）1','四（二）2','五1']}]};

test('空白底稿映射须覆盖全部计分题并允许纯材料页',()=>{
  const checked=validateTimedTemplateQuestionMap(candidate,rubric,6,
    [{anchorCount:4},{anchorCount:2},{anchorCount:1},{anchorCount:3},
      {anchorCount:0},{anchorCount:2}]);
  assert.deepEqual(checked.pages[4].questionNumbers,[]);
  assert.throws(()=>validateTimedTemplateQuestionMap({...candidate,pages:candidate.pages.slice(0,-1)},
    rubric,6),/未逐题覆盖/);
  assert.throws(()=>validateTimedTemplateQuestionMap({...candidate,pages:[...candidate.pages,
    {printedPage:4,questionNumbers:[]}]},rubric,6),/冲突/);
});

test('同版底稿页题号映射持久缓存复用，第二份作业不再调用模型',async()=>{
  const cacheDir=await fs.mkdtemp(path.join(os.tmpdir(),'timed-map-test-'));
  try{
    let calls=0;
    const input={blankSha256:'a'.repeat(64),rubric,templateImages:['blank-1'],
      promptSha256:'b'.repeat(64),agentId:'test',cacheDir,
      generate:async()=>{calls++;return {...candidate,pages:[
        {printedPage:1,questionNumbers:rubric.documents[0].questions.map(q=>q.number)}]};}};
    await getOrCreateTimedTemplateQuestionMap(input);
    await getOrCreateTimedTemplateQuestionMap(input);
    assert.equal(calls,1);
  }finally{await fs.rm(cacheDir,{recursive:true,force:true});}
});

test('同页重复从 1 编号的小题按底稿大题与小节归位',()=>{
  const map=validateTimedTemplateQuestionMap(candidate,rubric,6);
  const report={pages:[
    {printedPage:1,sequenceNo:1,questions:['一-1','一-2','二-1','二-2']
      .map(number=>({number}))},
    {printedPage:4,sequenceNo:4,questions:['1(1)','1(2)','1(3)','2','3']
      .map(number=>({number}))},
    {printedPage:6,sequenceNo:6,questions:[{number:'1'},{number:'2'},
      {number:'五',isComposition:true}]}]};
  alignTimedQuestionsToTemplateMap(report,map);
  assert.deepEqual(report.pages[0].questions.map(row=>row.number),
    ['一1','一2','二1','二2']);
  assert.deepEqual(report.pages[1].questions.map(row=>row.number),
    ['四（一）1(1)','四（一）1(2)','四（一）1(3)','四（一）2','四（一）3']);
  assert.deepEqual(report.pages[2].questions.map(row=>row.number),
    ['四（二）1','四（二）2','五1']);
});

test('续页作答合并到上一页，误把阅读题映射为作文会被阻止',()=>{
  const map=validateTimedTemplateQuestionMap(candidate,rubric,6);
  const report={pages:[
    {sequenceNo:2,printedPage:2,questions:[{number:'三2',studentAnswer:'前半句'}]},
    {sequenceNo:3,printedPage:3,questions:[{number:'三-2-续',studentAnswer:'后半句'},
      {number:'三3',studentAnswer:'另一题'}]},
    {sequenceNo:6,printedPage:6,questions:[]}]};
  const merged=mergeTimedTemplateContinuations(report,map);
  assert.equal(merged.length,1);
  assert.match(report.pages[0].questions[0].studentAnswer,/后半句/);
  assert.deepEqual(report.pages[1].questions.map(row=>row.number),['三3']);
  const issues=timedTemplateScoreMapIssues([
    {sequenceNo:6,questionNumber:'五1',maxScore:30},
    {sequenceNo:6,questionNumber:'三1',maxScore:3}],report,map,rubric);
  assert.ok(issues.some(issue=>issue.includes('三1')&&issue.includes('不属于')));
});

test('新小节黑底标题在上一页只作标题，不能额外计入该小节总分',()=>{
  const map=validateTimedTemplateQuestionMap(candidate,rubric,6);
  const report={pages:[
    {sequenceNo:3,printedPage:3,questions:[{number:'三3'},
      {number:'四-（一）',studentAnswer:'无独立作答'}]},
    {sequenceNo:4,printedPage:4,questions:[{number:'四（一）1'}]}]};
  const removed=removeTimedTemplateSectionHeadings(report,map,rubric);
  assert.equal(removed.length,1);
  assert.deepEqual(report.pages[0].questions.map(row=>row.number),['三3']);
  assert.deepEqual(report.pages[1].questions.map(row=>row.number),['四（一）1']);
  report.pages[0].questions.push({number:'四',prompt:'阅读文章，整理资料，回答问题。（29分）',
    studentAnswer:'模型误把材料文字当成作答'});
  assert.equal(removeTimedTemplateSectionHeadings(report,map,rubric).length,1);
  assert.deepEqual(report.pages[0].questions.map(row=>row.number),['三3']);
});

test('跨页句子续写并入上一页最后一题，不另造两分题',()=>{
  const map=validateTimedTemplateQuestionMap(candidate,rubric,6);
  const report={pages:[
    {sequenceNo:2,printedPage:2,questions:[{number:'三2',studentAnswer:'上一页作答'}]},
    {sequenceNo:3,printedPage:3,questions:[{number:'三3',studentAnswer:'修改句子'},
      {number:'续前页-句子续写',prompt:'承接前文语句，页面上方可见续写',
        studentAnswer:'这一页的续写'}]}]};
  const merged=mergeTimedTemplateContinuations(report,map);
  assert.equal(merged.length,1);
  assert.deepEqual(report.pages[1].questions.map(row=>row.number),['三3']);
  assert.match(report.pages[0].questions[0].studentAnswer,/这一页的续写/);
  report.pages[1].questions.push({number:'续前页',prompt:'（承接前文）印刷语句接在上页之后',
    studentAnswer:'另一种续页写法'});
  assert.equal(mergeTimedTemplateContinuations(report,map).length,1);
  assert.match(report.pages[0].questions[0].studentAnswer,/另一种续页写法/);
  report.pages[1].questions.push({number:'续前页',prompt:'无法辨认',studentAnswer:'模糊但可见的续页作答'});
  assert.equal(mergeTimedTemplateContinuations(report,map).length,1);
  assert.match(report.pages[0].questions[0].studentAnswer,/模糊但可见的续页作答/);
  report.pages[1].questions.push({number:'续前页（无可见原题号）',
    prompt:'续写内容：上页句子下接学生作答',studentAnswer:'另一段续写'});
  assert.equal(mergeTimedTemplateContinuations(report,map).length,1);
  assert.match(report.pages[0].questions[0].studentAnswer,/另一段续写/);
  report.pages[1].questions.push({number:'续前页（造句类）',
    prompt:'仿写分句，题干为上页题目的续写',studentAnswer:'仿写内容'});
  assert.equal(mergeTimedTemplateContinuations(report,map).length,1);
  assert.match(report.pages[0].questions[0].studentAnswer,/仿写内容/);
  report.pages[1].questions.unshift({number:'续前页（非独立题）',
    prompt:'无法辨认',studentAnswer:'页首接续的回答'});
  assert.equal(mergeTimedTemplateContinuations(report,map).length,1);
  assert.match(report.pages[0].questions[0].studentAnswer,/页首接续的回答/);
  for(const number of ['续前页（仿句）','续前页（仿写题）',
    '续前页（句子仿写/补写题）','续前页（仿写句子题）']){
    report.pages[1].questions.unshift({number,prompt:'无法辨认',studentAnswer:number});
    assert.equal(mergeTimedTemplateContinuations(report,map).length,1);
    assert.match(report.pages[0].questions[0].studentAnswer,new RegExp(number));
  }
  report.pages[1].questions.unshift({number:'续前页-造句题',prompt:'无法辨认',
    studentAnswer:'页首造句续写'});
  assert.equal(mergeTimedTemplateContinuations(report,map).length,1);
  assert.match(report.pages[0].questions[0].studentAnswer,/页首造句续写/);
  report.pages[1].questions.push({number:'续前页（归属不明）',prompt:'无法辨认',
    studentAnswer:'不能直接并入的内容'});
  assert.equal(mergeTimedTemplateContinuations(report,map).length,0);
});

test('纯阅读材料页的续前页标签不能变成计分题',()=>{
  const map=validateTimedTemplateQuestionMap(candidate,rubric,6);
  const report={pages:[{sequenceNo:5,printedPage:5,questions:[
    {number:'续前页',prompt:'本页仅展示阅读材料《福建土楼》的第②至第⑧段',
      studentAnswer:'印刷段落的模型转述'}]}]};
  const removed=removeTimedTemplateMaterialContinuations(report,map);
  assert.equal(removed.length,1);
  assert.equal(report.pages[0].questions.length,0);
  report.pages[0].questions.push({number:'续前页',prompt:'请回答下一道阅读题'});
  assert.equal(removeTimedTemplateMaterialContinuations(report,map).length,0);
  report.pages[0].questions.push({number:'②',
    prompt:'福建土楼多以建筑群的形式出现。它们的内部结构与选址相互呼应，形成完整的建筑群，也呈现了地方传统建筑的特点。',
    studentAnswer:'印刷段落的模型转述'});
  assert.equal(removeTimedTemplateMaterialContinuations(report,map).length,1);
  assert.deepEqual(report.pages[0].questions.map(row=>row.number),['续前页']);
  report.pages[0].questions.push({number:'无法辨认',
    prompt:'本页仅为阅读材料，印刷段落完整，介绍建筑地点、形态和背景，没有独立计分题目；学生有一处阅读标记。',
    uncertainty:'本页未见可见独立印刷题目，无法确定题号',studentAnswer:'阅读标记'});
  assert.equal(removeTimedTemplateMaterialContinuations(report,map).length,1);
  assert.deepEqual(report.pages[0].questions.map(row=>row.number),['续前页']);
  report.pages[0].questions.push({number:'无法辨认',
    prompt:'本页只有阅读文章的印刷正文，介绍地点、建筑形态、形成经过和历史背景，后续问题在下一页。',
    uncertainty:'本页未显示独立计分题号',studentAnswer:'阅读标注'});
  assert.equal(removeTimedTemplateMaterialContinuations(report,map).length,1);
  assert.deepEqual(report.pages[0].questions.map(row=>row.number),['续前页']);
  report.pages[0].questions.push({number:'无法辨认',
    prompt:'本页只有阅读文章的印刷正文，介绍地点、建筑形态、形成经过和历史背景，后续问题在下一页。',
    uncertainty:'页边有学生手写答案，无法确认归属',studentAnswer:'待核作答'});
  assert.equal(removeTimedTemplateMaterialContinuations(report,map).length,0);
  report.pages[0].questions.push({number:'阅读材料-段落④',
    prompt:'这一段印刷材料讲述建筑的结构、位置和风格，内容延续前页的阅读文章，没有设置独立作答区。',
    studentAnswer:'模型对印刷材料的转述'});
  assert.equal(removeTimedTemplateMaterialContinuations(report,map).length,1);
  assert.deepEqual(report.pages[0].questions.map(row=>row.number),['续前页','无法辨认']);
  report.pages[0].questions=[];
  report.pages[0].unreadable=true;
  assert.deepEqual(markTimedTemplateMaterialOnlyPages(report,map),[5]);
  assert.equal(report.pages[0].unreadable,true);
  assert.equal(report.pages[0].templateMaterialOnly,true);
});

test('同一底稿切换整页模式后不能复用分栏题号，整页内跨栏不重复计分',async()=>{
  const cacheDir=await fs.mkdtemp(path.join(os.tmpdir(),'timed-whole-map-'));
  try{
    const input={blankSha256:'a'.repeat(64),rubric,cacheDir,promptSha256:'b'.repeat(64),agentId:'test'};
    const legacy=await getOrCreateTimedTemplateQuestionMap({...input,templateImages:Array(6).fill('legacy'),
      generate:async()=>candidate});
    assert.equal(legacy.pages.length,6);
    const pages=[1,2].map(printedPage=>({printedPage,questionNumbers:candidate.pages
      .filter(page=>Math.ceil(page.printedPage/3)===printedPage).flatMap(page=>page.questionNumbers)}));
    const map=await getOrCreateTimedTemplateQuestionMap({...input,templateImages:['side1','side2'],
      generate:async()=>({...candidate,pages})});
    assert.deepEqual(map.pages,pages);
    assert.equal((await fs.readdir(cacheDir)).length,2);
    const report={pages:pages.map(page=>({...page,sequenceNo:page.printedPage}))};
    const rows=pages.flatMap(page=>page.questionNumbers.map(questionNumber=>({
      sequenceNo:page.printedPage,questionNumber,maxScore:questionNumber==='五1'?30:1})));
    assert.deepEqual(timedTemplateScoreMapIssues(rows,report,map,rubric),[]);
    rows.push(rows.find(row=>row.questionNumber==='三2'));
    assert.ok(timedTemplateScoreMapIssues(rows,report,map,rubric).some(issue=>issue.includes('重复')));
  }finally{await fs.rm(cacheDir,{recursive:true,force:true});}
});

test('第32份缺号说明不能与真实四（二）4重复计3分，两个小节不按尾号互换',()=>{
  const numbers=['四（一）1','四（一）2','四（一）3','四（二）1','四（二）2','四（二）3','四（二）4','四（二）5','五'];
  const map={pages:[{questionNumbers:numbers}]};
  const notice={number:'四（一）4',prompt:'本页未出现印刷题号四（一）4。',visiblePoints:'无本题可见作答。',studentAnswer:''};
  const build=(patch={},remove=false)=>{
    const questions=numbers.map(number=>({number,prompt:'题目',studentAnswer:'A'}));
    if(remove)questions.pop();
    questions.splice(3,0,{...notice,...patch});
    const report={pages:[{sequenceNo:2,printedPage:1,questions}]};
    alignTimedQuestionsToTemplateMap(report,map);
    return report;
  };
  const normal=build();
  assert.equal(normal.absentNumberNotices.length,1);
  assert.deepEqual(normal.pages[0].questions.map(q=>q.number),numbers);
  assert.equal(normal.pages[0].questions[6].studentAnswer,'A');
  for(const patch of [{studentAnswer:'B'},{answerRegion:{x:.2}},{visiblePoints:'3分'},
    {prompt:'本页未出现印刷题号四（二）4。'},{prompt:'学生未作答'}]){
    const report=build(patch);
    assert.equal(report.pages[0].questions.length,10);
    assert.equal(report.pages[0].questions[3].number,'四（一）4');
  }
  assert.equal(build({},true).pages[0].questions[3].prompt,notice.prompt);
});
