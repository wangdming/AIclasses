import test from 'node:test';
import assert from 'node:assert/strict';
import {unresolvedTimedVisualRows} from '../src/timed-homework.js';

test('unresolved visual zero is escalated once, while a repaired mark is not',()=>{
  const rows=[
    {sequenceNo:5,questionIndex:3,questionNumber:'四-3',maxScore:2,awardedScore:0},
    {sequenceNo:5,questionIndex:4,questionNumber:'四-4',maxScore:2,awardedScore:1}
  ];
  const report={visualReviewUnresolved:[{sequenceNo:5,questionIndex:3},
    {sequenceNo:5,questionIndex:3},{sequenceNo:5,questionIndex:4}]};
  assert.deepEqual(unresolvedTimedVisualRows(report,rows),[rows[0]]);
  rows[0].awardedScore=1;
  assert.deepEqual(unresolvedTimedVisualRows(report,rows),[]);
});
