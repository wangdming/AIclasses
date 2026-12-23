import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixedQuestionPage,scoreKey} from '../timed-question-contract.mjs';
const page={sequenceNo:1,questions:[{number:'三2',questionIndex:0},{number:'三3',questionIndex:1}]};
const doc={normalization:{fullScore:100},questions:[{number:'三-2',maxScore:4},{number:'三-3',maxScore:3}]};
const prompt={text:'test',outputContract:{properties:{questions:{items:{properties:{
  questionIndex:{type:'integer'},maxScore:{type:'number'},awardedScore:{type:'number'}},required:['maxScore','awardedScore']}}}}};
const make=()=>fixedQuestionPage(page,{documents:[doc]},prompt);
test('单一标准普通题绑定版本和题目路径，乱序可还原，读反的 4、3 分保留',()=>{
  const {targets,prompt:spec,restore}=make();
  const questions=[...targets.values()].map(({questionId,number,questionIndex})=>({questionId,questionIndex,
    questionNumber:number,sequenceNo:1,awardedScore:2}));
  assert.equal(spec.outputContract.properties.questions.items.properties.maxScore,undefined);
  assert.deepEqual(restore({questions:[...questions].reverse()}).questions.map(q=>q.maxScore),[4,3]);
  for(const patch of [{questionId:'other'},{questionIndex:1},{questionNumber:'四2'},{maxScore:4},{awardedScore:5}]){
    assert.throws(()=>restore({questions:[{...questions[0],...patch}]}),{code:'invalid_output'});
  }
  assert.equal(restore({questions:[questions[1]]}).questions.length,1);
  assert.equal(scoreKey(questions[0]),scoreKey({...questions[0],questionNumber:'三-２'}));
  const old=make().version;doc.questions[0].maxScore=2;assert.notEqual(old,make().version);
  doc.questions[0].isComposition=true;assert.equal(make(),null);
});

import {identifyScores} from '../../server/src/timed-question-identity.js';
import {sameTimedQuestion} from '../../server/src/answer-ink.js';
import {normalizeTimedScores} from '../../server/src/timed-score.js';
import {mergeFocusedScores} from '../timed-score-recovery.mjs';

test('量表键顺序不影响 ID，补题只能返回指定项目，重复标签不绑定身份',()=>{
  const rubric={documents:[{normalization:{fullScore:100},questions:[
    {number:'三-2',maxScore:4},{number:'三-3',maxScore:3}]}]};
  const typed=fixedQuestionPage(page,rubric,prompt);
  const rows=[{questionNumber:'三2'},{questionNumber:'三3'}];
  const keys=[...typed.targets.keys()];
  const reordered=structuredClone(rubric);
  reordered.documents[0].questions[0]={maxScore:4,number:'三-2'};
  assert.equal(identifyScores(rows,reordered),typed.version);
  assert.deepEqual(rows.map(row=>row.questionId),keys);
  const subset=new Map([[keys[1],typed.targets.get(keys[1])]]);
  assert.throws(()=>typed.restore({questions:[{questionId:keys[0],sequenceNo:1,questionIndex:0,
    questionNumber:'三-2',awardedScore:2}]},subset),{code:'invalid_output'});
  const many=[{questionNumber:'三2'},{questionNumber:'三-2'}];
  identifyScores(many,rubric);assert.ok(many.every(row=>!row.questionId));
});

test('两道漏题可保留合法待核分，不覆盖跨页证据，不合并其他重复项',()=>{
  const pages=[{sequenceNo:1,questions:[{number:'二.3'},{number:'三.2'},{number:'三.3'}]}];
  const candidate={sequenceNo:1,questionIndex:0,questionNumber:'二-3',maxScore:3,
    awardedScore:2,studentAnswer:'A',basis:'字迹待核',needsReview:true};
  const other={...candidate,questionIndex:1,questionNumber:'三2',needsReview:false};
  const duplicate={...candidate,questionIndex:2,questionNumber:'三3'};
  const run=(focused,previous=[duplicate,duplicate])=>mergeFocusedScores({pages,previous,
    focused,sequenceNo:1,targetIndexes:new Set([0,1]),standards:[{number:'二3',maxScore:3}],
    normalize:normalizeTimedScores,same:sameTimedQuestion});
  const result=run([candidate,other]);
  assert.equal(result.count.accepted,2);
  const out=normalizeTimedScores(pages,result.questions,{hasReference:true}).items;
  assert.equal(out[0].needsReview,true);assert.equal(out[0].awardedScore,2);
  assert.equal(out[2].scoreDiagnostic.reason,'duplicate');
  for(const bad of [[candidate,candidate],[{...candidate,maxScore:4}],[{...candidate,questionNumber:'三.2'}],
     [{...candidate,awardedScore:5}],[{...candidate,sequenceNo:2}],[{...candidate,basis:''}]])
    assert.equal(run(bad).count.accepted,0);
  assert.equal(run([other],[{...other,crossPageNeedsReview:true}]).count.accepted,0);
});

import {recoverAbsentScores} from '../timed-score-recovery.mjs';
test('缺项单题回读覆盖全部唯一缺项，保留待核与原有跨页题，拒绝另题和含糊标准',async()=>{
  const pages=[{sequenceNo:1,questions:[0,1,2,3].map(questionIndex=>({questionIndex,number:'三'+questionIndex}))}];
  const standards=pages[0].questions.map(q=>({number:q.number,maxScore:3}));
  const protectedRow={sequenceNo:1,questionIndex:0,questionNumber:'三0',crossPageNeedsReview:true};
  const args={pages,questions:[protectedRow],standards,same:sameTimedQuestion,normalize:normalizeTimedScores};
  const asked=[];
  const ask=async(page,q)=>{
    asked.push(q.questionIndex);
    return {questions:[{sequenceNo:1,questionIndex:q.questionIndex,questionNumber:'三1',maxScore:3,
      awardedScore:2,basis:'依据',studentAnswer:'答案',referenceAnswer:'示例',needsReview:false}]};
  };
  const result=await recoverAbsentScores({...args,ask});
  assert.deepEqual(asked,[1,2,3]);
  assert.deepEqual(result.attempts.map(r=>r.status),['pending','rejected','rejected']);
  assert.equal(result.rows[0],protectedRow);
  assert.equal(result.rows[1].answerNeedsReview,true);
  const failed=await recoverAbsentScores({...args,standards:[...standards,standards[1]],ask:async()=>{throw {code:'auth'};}});
  assert.deepEqual(failed.attempts,[{sequenceNo:1,questionIndex:2,status:'failed'}]);
  assert.equal(failed.rows.length,1);
});
