// Synthetic snapshots only. Run with Node.js 22 from a checkout of AIclasses.
import assert from 'node:assert/strict';
import { workingPaper } from '../../homework-grading/server/src/timed-working-score.js';
import { collectionStatus } from '../../homework-grading/server/src/collection-status.js';

const first = {sequenceNo:1, questionIndex:0, questionNumber:'1', maxScore:3, awardedScore:3};
const second = {sequenceNo:1, questionIndex:1, questionNumber:'2', maxScore:2,
  awardedScore:null, needsReview:true};
function snapshot(score) {
  const tasks = score === null ? [] : [{...second,
    decision:{source:'teacher', score, text:score === 0 ? '核实原图后不符合得分点' : '核实原图后符合一个得分点'}}];
  const analysis = {questionScores:[first,second], manualAudit:{tasks},
    scoring:{fullScore:5, awardedScore:null, needsReview:true}};
  const {report,total} = workingPaper({analysis});
  const q = report.questionScores[1];
  assert.equal(report.scoring.needsReview, true);
  assert.equal(report.scoring.awardedScore, null);
  assert.equal(second.awardedScore, null);
  return [q.awardedScore, q.needsReview, total];
}
const grading = [null,0,1].map(snapshot);
assert.deepEqual(grading, [[null,true,null],[0,false,3],[1,false,4]]);

const at = hhmm => '2026-12-28T'+hhmm+':00+08:00';
const due_at = at('18:00');
const draft = {due_at, draft_count:1};
const submitted = time => ({due_at, effective_source:'parent', effective_submitted_at:at(time)});
const check = (record,clock) => collectionStatus(record, new Date(at(clock)));
const statistics = [
  check(draft,'17:59'), check(draft,'18:01'),
  check(submitted('18:00'),'18:10'), check(submitted('18:10'),'18:10'),
  check({...submitted('18:00'), conflict:true},'18:10'),
  check({due_at, conflict:true},'18:10')
];
assert.deepEqual(statistics,['draft','missing','submitted','late','submitted','conflict']);
console.log(JSON.stringify({grading,statistics}));
