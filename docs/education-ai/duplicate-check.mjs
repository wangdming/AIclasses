// Synthetic snapshots of two independent tasks. Run from the repository with Node 22.
import assert from 'node:assert/strict';
import {calculatedTotal} from '../../homework-grading/server/src/timed-working-score.js';
import {collectionSummary, collectionStatus} from '../../homework-grading/server/src/collection-status.js';

// Two distinct row IDs and the correct sum of maximum scores do not prove coverage.
const rows = ['1','1'].map((questionNumber,questionIndex) =>
  ({sequenceNo:1, questionIndex, questionNumber, maxScore:5, awardedScore:[3,4][questionIndex]}));
const duplicate = calculatedTotal(rows,10);
const distinct = calculatedTotal([rows[0],{...rows[1],questionNumber:'2'}],10);
assert.equal(duplicate,null);
assert.equal(distinct,7);

// One roster entry per student, not a list of upload events.
const time = hhmm => '2026-12-30T'+hhmm+':00+08:00';
const due_at = time('18:00');
const now = new Date(time('18:30'));
const roster = [
  {id:'甲',due_at,effective_source:'parent',effective_submitted_at:time('18:10'),conflict:true},
  {id:'乙',due_at,paper_received_at:time('17:45')},
  {id:'丙',due_at,draft_count:1}
];
function snapshot(students) {
  const {target,submitted,late,paper_received,missing,conflict} = collectionSummary(students,now);
  const followUp = students.filter(r => collectionStatus(r,now)==='missing').map(r=>r.id);
  return {target,submitted,late,paper_received,missing,conflict,followUp};
}
const selected = snapshot(roster);
assert.deepEqual(selected,{target:3,submitted:1,late:1,paper_received:1,missing:1,conflict:1,followUp:['丙']});
// Contrast a conflict with no effective submission. Do not infer it is missing.
const unresolved = snapshot([{id:'甲',due_at,conflict:true},...roster.slice(1)]);
assert.deepEqual(unresolved,{...selected,submitted:0,late:0});
console.log(JSON.stringify({duplicate,distinct,selected,unresolved},null,2));
