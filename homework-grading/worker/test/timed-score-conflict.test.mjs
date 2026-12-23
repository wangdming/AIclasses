import test from 'node:test';
import assert from 'node:assert/strict';
import {acceptTimedScoreConflictRetry,timedScoreConflictRetryRejection,
  acceptTimedAnswerMismatchRetry} from
  '../timed-score-conflict.mjs';

const row={sequenceNo:2,questionIndex:5,questionNumber:'二-6(1)',maxScore:2};
const question={studentAnswer:'原图中可见的完整问句和答句'};
const candidate={sequenceNo:2,questionIndex:0,questionNumber:'二-6(1)',
  maxScore:2,awardedScore:2,needsReview:false,
  studentAnswer:'原图中可见的完整问句和答句',basis:'问句和答句齐全，意思符合原句，得2分。'};

test('只在同页同题、原图作答对应且评分依据自洽时合并单题复评',()=>{
  assert.deepEqual(acceptTimedScoreConflictRetry(candidate,row,question),
    {...candidate,questionIndex:5});
  assert.equal(timedScoreConflictRetryRejection({...candidate,questionNumber:'二-6(2)'},
    row,question),'question_mismatch');
  assert.equal(timedScoreConflictRetryRejection({...candidate,maxScore:3},
    row,question),'invalid_score');
  assert.equal(timedScoreConflictRetryRejection({...candidate,needsReview:true},
    row,question),'needs_review');
  assert.equal(timedScoreConflictRetryRejection({...candidate,studentAnswer:'另一道题的不同答案'},
    row,question),'answer_mismatch');
});

test('模型仍说正确却只给半分时拒绝，明确缺项的部分分保留',()=>{
  assert.equal(timedScoreConflictRetryRejection({...candidate,awardedScore:1},
    row,question),'score_basis_conflict');
  assert.ok(acceptTimedScoreConflictRetry({...candidate,awardedScore:1,
    basis:'问句完整，但没有答句，扣1分。'},row,question));
});

test('评分作答错位只接受与原题及分值一致的单题复评',()=>{
  const previous={...row,studentAnswer:'另一题的作答',awardedScore:0,needsReview:false};
  const retry={...candidate,questionIndex:5};
  assert.deepEqual(acceptTimedAnswerMismatchRetry(retry,previous,question),retry);
  assert.equal(acceptTimedAnswerMismatchRetry({...retry,studentAnswer:'另一题的作答'},
    previous,question),null);
  assert.equal(acceptTimedAnswerMismatchRetry({...retry,questionIndex:4},
    previous,question),null);
  assert.equal(acceptTimedAnswerMismatchRetry({...retry,needsReview:true},
    previous,question),null);
});
