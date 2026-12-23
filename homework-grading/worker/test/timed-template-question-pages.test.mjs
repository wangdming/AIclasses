import test from 'node:test';
import assert from 'node:assert/strict';
import {timedPrintedQuestionAnchors,timedTrailingSubsection,
  timedRubricTemplateCoverageIssues} from
  '../timed-template-question-pages.mjs';

test('扫描底稿区分真正的印刷小题与段落和正文数字',()=>{
  assert.equal(timedPrintedQuestionAnchors(`| 1. 根据文章回答问题\n| 2. 选择答案\n| 3. 说明理由`),3);
  assert.equal(timedPrintedQuestionAnchors(`@福建土楼有悠久历史\n| 一座土楼有 3 个门\n| 建于河溪后约 10 米`),0);
  assert.equal(timedPrintedQuestionAnchors(`| D. 选项\n| 4. 阅读下面的文字\n| 5. 回答问题`),2);
});

test('答案页仅列大题时不得靠凑足百分制通过底稿题量门禁',()=>{
  const pages=[{anchorCount:4},{anchorCount:3},{anchorCount:3}];
  const rubric=count=>({documents:[{questions:Array.from({length:count},(_,index)=>({
    number:String(index+1),maxScore:100/count}))}]});
  assert.match(timedRubricTemplateCoverageIssues(rubric(5),pages)[0],/仅列 5 道/);
  assert.deepEqual(timedRubricTemplateCoverageIssues(rubric(18),pages),[]);
});

test('只有最后一道小题之后的印刷小节标题才指向下一页',()=>{
  assert.equal(timedTrailingSubsection('1. 第一题\n2. 第二题\n(二) 阅读材料（20 分）'),
    '二');
  assert.equal(timedTrailingSubsection('(二) 阅读材料\n1. 第一题'),null);
  assert.equal(timedTrailingSubsection('1. 第一题\n(二) 只是正文引用'),null);
});

import {collapsedChoiceIssues} from '../timed-template-question-pages.mjs';
test('总分平衡但大题合并多个独立选择，重提而不硬拆或猜分',()=>{
  const issues=(number,answer,criteria='')=>collapsedChoiceIssues({documents:[{questions:[{number,answer,criteria,maxScore:8}]}]});
  assert.match(issues('六','1.D；2.B；3.C；4.B')[0],/4 道/);
  assert.match(issues('四（一）','(1)A (2)B')[0],/2 道/);
  assert.match(issues('五','DBCA','每小题2分')[0],/4 道/);
  assert.deepEqual(issues('五','D、B、C','多选题，漏选得部分分'),[]);
  assert.deepEqual(issues('五-1','1.A；2.B','每空2分'),[]);
  assert.deepEqual(issues('六','①故事开头②故事经过'),[]);
});
