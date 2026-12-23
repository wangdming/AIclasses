import test from 'node:test';
import assert from 'node:assert/strict';
import {suspiciousTimedPagePairs,recoverTimedDuplicatePages,
  pruneTimedMaterialPlaceholders} from '../timed-duplicate-pages.mjs';

test('单个阅读材料占位题与下一页真实同号作答不重复计分',()=>{
  const report={pages:[
    {sequenceNo:3,questions:[question('二-7','古诗填空'),
      {...question('三-1','当前页为阅读材料页，无对应作答小题'),studentAnswer:'未填写'}]},
    {sequenceNo:4,questions:[question('三-1','解释下列加点字')]}],
    confirmedErrors:[{sequenceNo:3,questionNumber:'三-1'}],
    pendingItems:[{sequenceNo:3,questionNumber:'三-1'}]};
  const fixed=pruneTimedMaterialPlaceholders(report);
  assert.deepEqual(fixed.pages[0].questions.map(item=>item.number),['二-7']);
  assert.deepEqual(fixed.pages[1].questions.map(item=>item.number),['三-1']);
  assert.equal(fixed.removedMaterialPlaceholders.length,1);
  assert.deepEqual(fixed.confirmedErrors,[]);
  assert.deepEqual(fixed.pendingItems,[]);
});

test('模型省略“无作答”措辞时仍凭材料页、空白及下一页同号作答去重',()=>{
  const report={pages:[
    {sequenceNo:3,questions:[{...question('三-1','阅读文章及材料一'),
      studentAnswer:'未填写'}]},
    {sequenceNo:4,questions:[question('三-1','解释下列加点字')]}]};
  const fixed=pruneTimedMaterialPlaceholders(report);
  assert.equal(fixed.pages[0].questions.length,0);
  assert.equal(fixed.pages[1].questions.length,1);
});

test('后页印有同号真题但未作答时只保留真题；前页确有作答则不删除',()=>{
  const report={pages:[
    {sequenceNo:3,questions:[{...question('三-1','当前页为阅读材料页，无对应作答小题'),
      studentAnswer:'未填写'}]},
    {sequenceNo:4,questions:[{...question('三-1','解释下列加点字'),studentAnswer:'未填写'}]}]};
  assert.equal(pruneTimedMaterialPlaceholders(report).pages[0].questions.length,0);
  assert.equal(pruneTimedMaterialPlaceholders(report).pages[1].questions.length,1);
  report.pages[1].questions[0].studentAnswer='已作答';
  report.pages[0].questions[0].studentAnswer='页内也有作答';
  assert.equal(pruneTimedMaterialPlaceholders(report).pages[0].questions.length,1);
});

const question=(number,prompt)=>({number,prompt,studentAnswer:'已作答',visiblePoints:'',uncertainty:''});
const original={pages:[
  {sequenceNo:3,printedPage:3,questions:[question('二-7','默写本单元的积累内容以及有关诗句'),
    question('三-1','解释下面画线词语在文章中的含义'),question('三-2','梳理材料所写事情的起因经过结果'),
    question('三-3','读材料中的画线句并联系上下文作出评价'),
    question('三-4','结合全文说明小动物怎样一步一步完成精细的工作')]},
  {sequenceNo:4,printedPage:4,questions:[question('1','解释下面画线词语在文章中的含义'),
    question('2','梳理材料所写事情的起因经过结果'),question('3','读材料中的画线句并联系上下文作出评价'),
    question('4','结合全文说明小动物是怎样一步一步完成精细的工作')]}
],confirmedErrors:[{sequenceNo:3,questionNumber:'三-1'},
  {sequenceNo:3,questionNumber:'二-7'}],pendingItems:[]};

test('跨页重复的题目由早一页单图复核，保留该页实际题目',async()=>{
  assert.deepEqual(suspiciousTimedPagePairs(original.pages),[{first:3,second:4,count:4}]);
  const fixed=await recoverTimedDuplicatePages(original,async({sequenceNo})=>({sequenceNo,
    printedPage:3,questions:[question('7','默写本单元的积累内容以及有关诗句')]}));
  assert.deepEqual(fixed.pages[0].questions.map(item=>item.number),['7']);
  assert.deepEqual(fixed.confirmedErrors.map(item=>item.questionNumber),['二-7']);
  assert.equal(fixed.recoveredDuplicatePages.length,1);
});

test('单图复核没有保留原页独有题目时，不删除已有识别结果',async()=>{
  const checked=await recoverTimedDuplicatePages(original,async({sequenceNo})=>({sequenceNo,
    printedPage:3,questions:[question('三-1','解释下面画线词语在文章中的含义')]}));
  assert.equal(checked.pages[0].questions.length,5);
  assert.equal(checked.unresolvedDuplicatePages.length,1);
});
