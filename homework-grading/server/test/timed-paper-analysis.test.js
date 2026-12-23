import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTimedPaperAnalysis} from '../src/timed-paper-analysis.js';

const first={sequenceNo:1,questionIndex:0,questionNumber:'一-1',category:'语言基础类',prompt:'看拼音，写词语',maxScore:4,awardedScore:4};
const second={sequenceNo:1,questionIndex:1,questionNumber:'三-2',category:'表达类',prompt:'仿照句式',maxScore:3,awardedScore:1};
const essay={sequenceNo:2,questionIndex:0,questionNumber:'五-1',category:'表达类',isComposition:true,
  maxScore:30,awardedScore:19,studentAnswer:'我来到小河边，看见了小鱼。',prompt:'习作，写一处景物。'};
function check(input,pending){
  const before=structuredClone(input);
  const result=buildTimedPaperAnalysis(input,pending);
  assert.deepEqual(input,before);
  assert.equal(result.version,2);
  assert.match(result.text,/^优势点　.+。\n薄弱点　.+。\n改进措施　.+。$/);
  assert.ok(Array.from(result.text).length<=100);
  return result;
}
test('聚焦具体题型和失分，排除未提交作文及零分标题',()=>{
  const known=check([first,second]);
  assert.match(known.text,/看拼音写词得满分.*三-2 仿写失2分.*指定对象和句式/s);
  for(const studentAnswer of [null,'','无可见作答','未填写','未作答','空白','没有写作文','无可见正文作答',
    '本页仅显示习作题目，无学生习作作答内容','本页未显示学生习作内容','学生没有写作文','作文未提交',
    '未提供照片','无法辨认','作文未填写','习作：未交','作文（略）',essay.prompt]){
    const result=check([first,second,{...essay,studentAnswer},{...first,maxScore:0}]);
    assert.deepEqual(result,known);
    assert.doesNotMatch(result.text,/作文|习作/);
  }
});
test('真实作文零分也出现，反馈必须有原文依据，不能泄漏学生原文和教师内部文字',()=>{
  const marginalNotes=[{excerpt:'小河边',comment:'增加动作细节，私密留言'}];
  const result=check([first,second,{...essay,awardedScore:0,basis:'教师内部记录',marginalNotes}]);
  assert.match(result.text,/作文0\/30分.*动作和细节/s);
  assert.doesNotMatch(result.text,/小河边|私密留言|教师内部记录/);
  assert.doesNotMatch(check([{...essay,studentAnswer:'风轻轻吹过。',marginalNotes}]).text,/动作和细节/);
  assert.match(check([first,{...essay,offTopic:true}]).text,/作文偏题.*题目要求/s);
  assert.match(check([first,{...essay,awardedScore:29}]).text,/作文29\/30分/);
});
test('全对、全错和只有部分得分时不虚构结论',()=>{
  assert.match(check([first]).text,/未见失分/);
  assert.match(check([{...first,awardedScore:0}]).text,/暂未发现明确优势.*失4分/s);
  assert.match(check([second]).text,/已得1\/3分/);
  assert.equal(buildTimedPaperAnalysis([]),null);
  assert.equal(buildTimedPaperAnalysis([{...essay,studentAnswer:'未填写'}]),null);
});
test('待核、缺分和视觉冲突题不参与评价，教师审定后基于新分数重算',()=>{
  for(const uncertain of [{needsReview:true},{awardedScore:null},{awardedScore:4}]){
    const result=check([first,{...second,...uncertain}]);
    assert.equal(result.partial,true);assert.doesNotMatch(result.text,/仿写/);
  }
  const uncertain=check([first,second],[{sequenceNo:1,questionNumber:'三-2'}]);
  assert.equal(uncertain.partial,true);assert.doesNotMatch(uncertain.text,/仿写/);
  assert.equal(check([first,second]).partial,false);
  assert.match(check([first,{...second,awardedScore:3}]).text,/仿写均得满分/);
});
test('长题号和小数分不截断句子，标签、标点、换行合计至多100字',()=>{
  for(const awardedScore of [0,0.01,1,19.75,25.5,30]){
    const result=check([first,{...second,prompt:'读音'}, {...second,questionNumber:'四（二）-1234',prompt:'主要意思',
      maxScore:999.99,awardedScore:0}, {...essay,awardedScore}]);
    assert.match(result.text,/作文/);
  }
});
