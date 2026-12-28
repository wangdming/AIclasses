// Synthetic teaching examples. No network, user data, model, or database.
import assert from 'node:assert/strict';
import {collectionStatus, collectionSummary} from '../../homework-grading/server/src/collection-status.js';
import {timedScoreConflictRetryRejection} from '../../homework-grading/worker/timed-score-conflict.mjs';
import {equivalentAnswer} from '../../homework-grading/worker/timed-answer-evidence.mjs';

const time = minute => '2026-12-28T16:' + minute + ':00+08:00';
const submission = minute => ({effective_source:'parent', effective_submitted_at:time(minute)});
const rows = [submission('25'), {draft_count:2}, {paper_received_at:time('20')},
  {exempt_at:time('10')}, {}, {conflict:true}].map(row=>({...row,due_at:time('30')}));
function snapshot(minute, expected) {
  const now = new Date(time(minute));
  const states = rows.map(row=>collectionStatus(row,now));
  assert.deepEqual(states,expected);
  const {target,submitted,late,paper_received,conflict} = collectionSummary(rows,now);
  console.log('16:'+minute,states.join(' '),{target,submitted,late,paper_received,conflict});
  return submitted;
}
assert.equal(snapshot('29',['submitted','draft','paper_received','exempt','pending','conflict']),1);
assert.equal(snapshot('31',['submitted','missing','paper_received','exempt','missing','conflict']),1);
Object.assign(rows[1],submission('35'));
assert.equal(snapshot('36',['submitted','late','paper_received','exempt','missing','conflict']),2);
const summary=collectionSummary(rows,new Date(time('36')));
assert.deepEqual(summary,{target:5,submitted:2,late:1,paper_received:1,draft:0,missing:1,pending:0,conflict:1,exempt:1});
const overlap=collectionSummary([{...submission('25'),conflict:true}]);
assert.equal(overlap.target,1);
assert.equal(overlap.submitted,1);
assert.equal(overlap.conflict,1);

const row={sequenceNo:1,questionIndex:0,questionNumber:'二-3(1)',maxScore:2};
const question={studentAnswer:'风停了，纸船慢慢靠岸。'};
const candidate={...row,...question,awardedScore:1,needsReview:false,basis:'写出风停和纸船靠岸，得2分。'};
for(const [change, expected] of [
  [{},'score_basis_conflict'],
  [{questionNumber:'二-3(2)'},'question_mismatch'],
  [{studentAnswer:'另一道完全不同的答案'},'answer_mismatch'],
  [{awardedScore:3},'invalid_score'],
  [{awardedScore:2},null],
  [{basis:'只写了风停，没有写纸船靠岸，扣1分。'},null]
]){
  const actual=timedScoreConflictRetryRejection({...candidate,...change},row,question);
  assert.equal(actual,expected);
  console.log('retry',actual??'no rejection');
}

for(const [a,b,expected] of [
  ['学生手写：春天\n到了？','春天到了?',true],
  ['不超过','超过',false],['４０','40',true],['40','4',false],
  ['②','2',false],['看看','看',false],['下雨了？','下雨了',false],
  ['1 2','12',true]
]){
  assert.equal(equivalentAnswer(a,b),expected);
  console.log(JSON.stringify([a,b]),expected);
}
