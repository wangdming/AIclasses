import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceRows,timedQuestionKey,sameTimedQuestion} from '../src/answer-ink.js';
import {normalizeTimedScores} from '../src/timed-score.js';
import {reconcileTimedScoresWithRubric} from '../src/timed-rubric.js';
import {canMarkTimedCorrection,shouldLocateTimedError} from '../src/timed-answer-corrections.js';
test('统一格式但保持层级，错栏不得命中',()=>{
  for(const alias of ['三、3','三-3','三—３','三 3'])assert.equal(timedQuestionKey(alias),'三3');
  for(const [a,b] of [['四（一）-2','四（二）-2'],['一1(2)','一12'],['1-2','12'],['五','五1']])
    assert.equal(sameTimedQuestion(a,b),false);
  const region={x:.5,y:.4,w:.2,h:.1};
  const [row]=sourceRows([{question_number:'四（一）、2'}],[{x:0,y:0,w:1,h:1}],{'四(一)2':[region]});
  assert.deepEqual(row.answer_region,region);
});
test('空评分项、重复、错号、满分缺失和真实冲突有独立原因，保留原分值',()=>{
  const base={sequenceNo:1,questionIndex:0,questionNumber:'三、1',studentAnswer:'甲',maxScore:3,awardedScore:2,needsReview:false};
  for(const [input,reason] of [[[], 'missing_candidate'],[[base,base],'duplicate'],
      [[{...base,questionNumber:'三-2'}],'number_mismatch'],[[{...base,maxScore:null}],'missing_max'],
      [[{...base,maxScore:2}],'max_conflict'],[[base],null]]){
    const {items}=normalizeTimedScores([{sequenceNo:1,questions:[{number:'三1',studentAnswer:'甲'}]}],input,{hasReference:true});
    reconcileTimedScoresWithRubric(items,{documents:[{questions:[{number:'三-1',maxScore:3,answer:'乙'}]}]},'');
    assert.equal(items[0].scoreDiagnostic?.reason??null,reason);
    assert.equal(items[0].awardedScore,reason?null:2);
    assert.equal(items[0].needsReview,!!reason);
    if(reason==='max_conflict')assert.equal(items[0].scoreDiagnostic.providedMax,2);
  }
});
test('完全无法辨认时保留人工标注，跳过自动错处请求',()=>{
  const row={sequenceNo:1,maxScore:2,awardedScore:0,studentAnswer:'无法辨认',referenceAnswer:'答案'};
  assert.equal(canMarkTimedCorrection(row),true);
  assert.equal(shouldLocateTimedError(row),false);
  assert.equal(shouldLocateTimedError({...row,studentAnswer:'甲，末尾不清晰'}),true);
});

import {applyTimedRubricWeights} from '../src/timed-rubric.js';
import {rubricIdentities} from '../src/timed-question-identity.js';
test('混合大题和子节不继承前一节，保留小项和重号冲突',()=>{
  for(const n of ['4.（一）1','四（一）-1','４、（一）第1题'])assert.equal(timedQuestionKey(n),'四(一)1');
  assert.notEqual(timedQuestionKey('6.(二)1(2)'),timedQuestionKey('六(二)12'));
  const names=['三-3','4.（一）1','4.（二）1','6.（三）1(2)','六（三）12'];
  const questions=names.map((number,i)=>({number,criteria:'计分',maxScore:i+1,normalizedMaxScore:i+1}));
  const rubric={documents:[{questions,normalization:{fullScore:15}}]};
  const rows=['三3','四（一）、1','四（二）第1题','六（三）1(2)','6.（三）12'].map((questionNumber,i)=>
    ({sequenceNo:1,questionIndex:i,questionNumber,maxScore:i+1,awardedScore:i,needsReview:false}));
  assert.deepEqual(reconcileTimedScoresWithRubric(rows,rubric,'').issues,[]);
  assert.equal(applyTimedRubricWeights(rows,rubric,'').applied,true);
  assert.deepEqual(rows.map(r=>r.awardedScore),[0,1,2,3,4]);
  questions.push({...questions[1],number:'四(一)1'});
  assert.equal(rubricIdentities(rubric),null);
  assert.equal(applyTimedRubricWeights(rows,rubric,'').applied,false);
});
