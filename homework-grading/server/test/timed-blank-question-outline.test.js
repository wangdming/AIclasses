import test from 'node:test';
import assert from 'node:assert/strict';
import {timedQuestionOutlineFromTextPages,alignTimedQuestionsToBlankOutline,
  skipTimedBlankEssayRecovery} from
  '../src/timed-blank-question-outline.js';

const text=(str,x,y)=>({str,x,y});
const rubric={documents:[{questions:[
  {number:'二-7',maxScore:2},
  {number:'三-1',maxScore:2},{number:'三-2',maxScore:4},
  {number:'五',maxScore:30,isComposition:true}]}]};
const textPages=[
  [text('二、',90,110),text('7.',90,90),text('补全古诗句',110,90),
    text('阅读材料呈现神话和航天探索的故事',90,60),
    text('材料中提到古人仰望天空，想象飞往月亮的故事，也写到航天探索不断取得新的成果。',90,40)],
  [text('三、',90,110),text('1.',90,90),text('解释下列加点字',110,90),
    text('2.',90,70),text('梳理故事的起因经过结果',110,70)],
  [text('五、',90,110),text('学校将汇编科创作品集，栏目一可写幻想故事',90,90)],
  [text('标题：',90,110)],
];

test('底稿左缘印刷题号形成跨页大题清单，作文只在真实标题页出现',()=>{
  const outline=timedQuestionOutlineFromTextPages(textPages,rubric);
  assert.deepEqual(outline.map(page=>page.entries.map(entry=>entry.number)),
    [['二-7'],['三-1','三-2'],['五'],[]]);
});

test('底稿题干与顺序共同证实后修正漂移题号，印刷材料不当作文',()=>{
  const outline=timedQuestionOutlineFromTextPages(textPages,rubric);
  const report={pages:[
    {sequenceNo:1,printedPage:1,questions:[
      {number:'二-7',prompt:'补全古诗句',studentAnswer:'作答'},
      {number:'五',prompt:'阅读材料呈现神话和航天探索的故事',
        studentAnswer:'材料中提到古人仰望天空，想象飞往月亮的故事，也写到航天探索不断取得新的成果。'}]},
    {sequenceNo:2,printedPage:2,questions:[
      {number:'五-4',prompt:'解释下列加点字',studentAnswer:'作答'},
      {number:'五-8',prompt:'梳理故事的起因经过结果',studentAnswer:'作答'}]},
    {sequenceNo:3,printedPage:3,questions:[
      {number:'五',prompt:'学校将汇编科创作品集',studentAnswer:'未填写'}]},
  ]};
  const result=alignTimedQuestionsToBlankOutline(report,rubric,outline);
  assert.deepEqual(report.pages.map(page=>page.questions.map(question=>question.number)),
    [['二-7'],['三-1','三-2'],['五']]);
  assert.equal(result.aligned.length,3);
  assert.deepEqual(result.unresolved,[]);
});

test('作文书写页缺失时，底稿已印的栏目名不能充作学生作文',()=>{
  const outline=timedQuestionOutlineFromTextPages(textPages,rubric);
  const report={pages:[{sequenceNo:3,printedPage:3,questions:[
    {number:'五',prompt:'学校将汇编科创作品集，栏目一可写幻想故事',studentAnswer:'栏目一'}]}]};
  const result=alignTimedQuestionsToBlankOutline(report,rubric,outline);
  assert.equal(report.pages[0].questions[0].studentAnswer,'未填写');
  assert.ok(result.aligned.some(item=>item.reason==='missing_composition_writing_page'));
  assert.equal(report.pages[0].questions[0].templateIgnoredShortAnswer,'栏目一');
});

test('底稿证实作文书写页缺失且已计零时跳过重复转录与旁批模型调用',()=>{
  const outline=timedQuestionOutlineFromTextPages(textPages,rubric);
  const essay={isComposition:true,maxScore:30,awardedScore:0,studentAnswer:'未填写'};
  const report={missingPrintedPages:[4]};
  assert.equal(skipTimedBlankEssayRecovery(essay,report,outline),true);
  assert.equal(skipTimedBlankEssayRecovery({...essay,awardedScore:2},report,outline),false);
  assert.equal(skipTimedBlankEssayRecovery({...essay,studentAnswer:'有一篇较长的实际正文'},report,outline),false);
  assert.equal(skipTimedBlankEssayRecovery(essay,{missingPrintedPages:[]},outline),false);
});

test('题干不相符或学生作答不属于印刷文字时不改写',()=>{
  const outline=timedQuestionOutlineFromTextPages(textPages,rubric);
  const report={pages:[
    {sequenceNo:1,printedPage:1,questions:[
      {number:'二-7',prompt:'补全古诗句',studentAnswer:'作答'},
      {number:'五',prompt:'阅读材料呈现神话和航天探索的故事',
        studentAnswer:'这是学生在原照片上另外写出的长篇解释，不是阅读材料的印刷文字'}]},
    {sequenceNo:2,printedPage:2,questions:[
      {number:'五-4',prompt:'完全不同的题目内容',studentAnswer:'作答'},
      {number:'五-8',prompt:'梳理故事的起因经过结果',studentAnswer:'作答'}]},
    {sequenceNo:3,printedPage:3,questions:[
      {number:'五',prompt:'学校将汇编科创作品集',studentAnswer:'未填写'}]},
  ]};
  const result=alignTimedQuestionsToBlankOutline(report,rubric,outline);
  assert.equal(report.pages[0].questions.length,2);
  assert.equal(report.pages[1].questions[0].number,'五-4');
  assert.equal(result.unresolved.length,1);
});
