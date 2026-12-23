import test from 'node:test';
import assert from 'node:assert/strict';
import {revisedChoiceTarget,revisedChoice,reviewRevisedChoice,retainChoiceReview} from '../timed-choice-revision.mjs';
import {applyTimedMarginChoiceScores} from '../timed-choice-margin.mjs';
import {normalizeTimedScores} from '../../server/src/timed-score.js';
import {reconcileTimedScoresWithRubric} from '../../server/src/timed-rubric.js';
const q={number:'二-3',prompt:'与其他三项不同的一项是 A.甲 B.乙 C.丙 D.丁',
  studentAnswer:'括号内有手写涂改内容，无法辨认最终选项'};
const standard={number:q.number,maxScore:3,answer:'C',criteria:'单选'};
const pos={sequenceNo:2,questionIndex:0,questionNumber:q.number};
const observed={questionNumber:q.number,options:'ABCD',inside:'cancelled',
  outside:'L',location:'right',unique:true,confidence:.96};
const draft={...pos,maxScore:3,awardedScore:null,studentAnswer:'无法辨认',basis:'涂改',needsReview:true};
const review={...pos,choice:'C',shape:'L',source:'bracket_revision'};
test('括号内划销，右侧补写像 L 的唯一笔迹，按实际选项读作 C，不向识别提供答案',async()=>{
  assert.equal(revisedChoiceTarget(q,standard),true);
  assert.equal(revisedChoiceTarget({...q,studentAnswer:'D'},standard),false);
  assert.equal(revisedChoiceTarget({...q,prompt:'多选题，选择正确的两项'},standard),false);
  let calls=0;
  const value=await reviewRevisedChoice({question:q,image:'page2',sequenceNo:2,runTask:async task=>{
    calls++;assert.deepEqual(task.images,['page2']);
    assert.equal(task.pageNo,2);assert.equal(task.maxAttempts,1);
    assert.ok(!task.suffix.includes('学生最终选 C')&&!task.suffix.includes('"answer"'));
    return observed;
  }});
  assert.equal(calls,1);
  assert.deepEqual(value,{choice:'C',shape:'L'});
  const {scores}=applyTimedMarginChoiceScores([draft],[review],[standard]);
  assert.equal(scores[0].awardedScore,3);
  assert.match(scores[0].basis,/括号外/);
  assert.equal(scores[0].needsReview,true);
  const wrong=applyTimedMarginChoiceScores([draft],[review],[{...standard,answer:'D'}]);
  assert.equal(wrong.scores[0].awardedScore,0);
});
test('明确改选可读任一合法选项；圈内选择仍有效、非唯一或题面含 L 时不自动转换',()=>{
  for(const outside of 'ABCD')assert.equal(revisedChoice(q,{...observed,outside}),outside);
  for(const extra of [{location:'other'},{outside:'none'},{outside:'unclear'},
    {questionNumber:'二-4'},{inside:'intact'},{unique:false},{confidence:.72},{options:'ABCL'}])
    assert.equal(revisedChoice(q,{...observed,...extra}),null);
  assert.equal(revisedChoice({...q,prompt:q.prompt+' L.其他'},observed),null);
  assert.equal(revisedChoice({...q,prompt:'请选择一项'},observed),null);
});
test('识别失败或 L 形证据不被后续单页补评、未作答规则解除待核',()=>{
  for(const choice of ['C',null]){
    const scores=[{...draft,studentAnswer:choice||'无法辨认',needsReview:false,awardedScore:choice?3:null}];
    retainChoiceReview(scores,[{...review,choice}]);
    const {items}=normalizeTimedScores([{sequenceNo:2,questions:[{...q,studentAnswer:scores[0].studentAnswer}]}],
      scores,{hasReference:true});
    reconcileTimedScoresWithRubric(items,{documents:[{questions:[standard]}]},'');
    assert.equal(items[0].needsReview,true);
    assert.equal(items[0].awardedScore,choice?3:null);
  }
});
