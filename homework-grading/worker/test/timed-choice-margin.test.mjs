import test from 'node:test';
import assert from 'node:assert/strict';
import {timedMarginChoice,timedChoiceMarginTarget,
  applyTimedMarginChoiceScores} from '../timed-choice-margin.mjs';

const outline={pdfWidth:595.3,pdfHeight:841.9,entries:[
  {number:'二-1',pdfX:89.88,pdfY:146.81},
  {number:'二-3',pdfX:89.88,pdfY:674.81},
  {number:'三-4',pdfX:89.88,pdfY:517.49}]};
const aligned={templateSize:[1323,1871],sourceScale:1,templateToPhoto:[
  [0.6072237984,0.0009867983,-14.19610786],
  [0.0018115742,0.6342198073,72.82859253],
  [0.0000056048,0.000002604,1]]};

test('题号旁明确字母优先于选项勾画，且不把下一题的字母并入',()=>{
  assert.equal(timedMarginChoice('题号旁手写C；A、B、D选项旁有勾画'),'C');
  assert.equal(timedMarginChoice('C、A'),null);
  assert.equal(timedMarginChoice('题号旁手写A；选项D旁有勾画'),'A');
  assert.equal(timedMarginChoice('题号旁手写C；题号旁手写A'),null);
  const target=timedChoiceMarginTarget({number:'三-4',prompt:'选择正确的一项',
    studentAnswer:'题号旁手写A；选项D旁有勾画'},
  {answer:'D',maxScore:2},outline,aligned);
  assert.deepEqual(target,{choice:'A',source:'recognized_margin'});
});

test('同版底稿几何变换精确定位题号旁字母，包括初识别成另一字母的题',()=>{
  const question={number:'二-1',prompt:'选择有误的一项',
    studentAnswer:'A、B、D旁有勾画，括号未填写最终选项'};
  const target=timedChoiceMarginTarget(question,{answer:'C',maxScore:2},outline,aligned);
  assert.equal(target.source,'template_margin_crop');
  const other=timedChoiceMarginTarget({...question,number:'二-3',studentAnswer:'B'},
    {answer:'C',maxScore:2},outline,aligned);
  assert.ok(Math.abs(other.photoX-107)<2);
  assert.ok(Math.abs(other.photoY-308)<2);
  assert.equal(timedChoiceMarginTarget(question,{answer:'三个句子',maxScore:2},outline),null);
  assert.equal(timedChoiceMarginTarget(question,{answer:'C',maxScore:2},null,aligned),null);
  assert.equal(timedChoiceMarginTarget(question,{answer:'C',maxScore:2},outline,null),null);
});

test('题号旁明确选项按评分标准确定计分，不能由选项旁勾画覆盖',()=>{
  const scores=[{sequenceNo:1,questionIndex:4,questionNumber:'二-1',maxScore:2,
    awardedScore:0,needsReview:false,studentAnswer:'A、B、D旁有勾画',basis:'按未作答计0分'},
  {sequenceNo:4,questionIndex:3,questionNumber:'三-4',maxScore:2,
    awardedScore:2,needsReview:true,studentAnswer:'题号旁A，D旁有勾画',basis:'按D得2分'}];
  const reviews=[{sequenceNo:1,questionIndex:4,questionNumber:'二-1',choice:'C',source:'focused_crop'},
    {sequenceNo:4,questionIndex:3,questionNumber:'三-4',choice:'A',source:'recognized_margin'}];
  const standards=[{number:'二-1',answer:'C',maxScore:2},{number:'三-4',answer:'D',maxScore:2}];
  const result=applyTimedMarginChoiceScores(scores,reviews,standards);
  assert.deepEqual(result.scores.map(x=>[x.awardedScore,x.needsReview,x.studentAnswer]),
    [[2,false,'C'],[0,false,'A']]);
  assert.equal(scores[0].awardedScore,0);
  assert.equal(scores[1].awardedScore,2);
  assert.equal(result.changed.length,2);
});
