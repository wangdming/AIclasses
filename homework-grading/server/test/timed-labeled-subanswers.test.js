import test from 'node:test';
import assert from 'node:assert/strict';
import {splitTimedLabeledSubanswers,reconcileTimedScoresWithRubric} from '../src/timed-rubric.js';

const rubric={documents:[{questions:[{number:'四-1',maxScore:2,isComposition:false,
  answer:'（1）词语甲：第一条解释。（2）词语乙：第二条解释。',
  criteria:'每个词语解释符合语境、意思正确得1分，共2分。'}]}]};

test('作答和标准都明确分成两个标签时按每小题一分拆分',()=>{
  const report={pages:[{sequenceNo:5,questions:[{number:'四-1',
    prompt:'结合文章解释加点词语。',studentAnswer:'(1) 第一条解释。(2) 第二条解释。'}]}]};
  assert.equal(splitTimedLabeledSubanswers(report,rubric).length,1);
  assert.deepEqual(report.pages[0].questions.map(item=>item.number),['四-1(1)','四-1(2)']);
  assert.deepEqual(report.pages[0].questions.map(item=>item.studentAnswer),
    ['第一条解释。','第二条解释。']);
  const items=report.pages[0].questions.map((item,questionIndex)=>({sequenceNo:5,questionIndex,
    questionNumber:item.number,studentAnswer:item.studentAnswer,referenceAnswer:'正确解释',
    maxScore:1,awardedScore:1,needsReview:false,basis:'按评分细则得1分。'}));
  const result=reconcileTimedScoresWithRubric(items,rubric,'');
  assert.deepEqual(result.issues,[]);
  assert.equal(result.items.reduce((sum,item)=>sum+item.maxScore,0),2);
});

test('无清晰双标签或已有分题时保留原识别结果',()=>{
  const report={pages:[{sequenceNo:5,questions:[
    {number:'四-1',prompt:'解释词语',studentAnswer:'只能辨认一段解释'},
    {number:'四-1(1)',prompt:'第一词',studentAnswer:'第一条解释'}]}]};
  assert.deepEqual(splitTimedLabeledSubanswers(report,rubric),[]);
  assert.equal(report.pages[0].questions.length,2);
});

test('零分父题摘要不被重新抬为满分并重复计算三个已评分分题',()=>{
  const parentRubric={documents:[{questions:[{number:'二-6',maxScore:6,
    answer:'三道分题答案',criteria:'每小题2分，父题合计6分。'}]}]};
  const items=[{sequenceNo:2,questionIndex:0,questionNumber:'二-6',
    studentAnswer:'未填写',maxScore:0,awardedScore:0,needsReview:false,basis:'父题摘要'},
  ...[1,2,3].map((part,index)=>({sequenceNo:2,questionIndex:index+1,
    questionNumber:'二-6('+part+')',studentAnswer:'实际作答',maxScore:2,
    awardedScore:2,needsReview:false,basis:'按小题得2分。'}))];
  const result=reconcileTimedScoresWithRubric(items,parentRubric,'');
  assert.deepEqual(result.issues,[]);
  assert.equal(result.items[0].maxScore,0);
  assert.equal(result.items[0].awardedScore,0);
  assert.equal(result.items.reduce((sum,item)=>sum+item.maxScore,0),6);
  const missing=reconcileTimedScoresWithRubric(structuredClone(items.slice(0,3)),parentRubric,'');
  assert.notEqual(missing.items[0].maxScore,0);
  assert.ok(missing.issues.length>0);
});
