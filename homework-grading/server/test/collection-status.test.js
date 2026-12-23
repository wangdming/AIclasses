import test from 'node:test';
import assert from 'node:assert/strict';
import {collectionStatus,collectionSummary} from '../src/collection-status.js';

test('同一天多项作业的收件状态彼此独立，纸本已收不算缺交',()=>{
  const now=new Date('2026-12-07T04:00:00Z');
  const studentOne={effective_source:'teacher',due_at:'2026-12-07T03:00:00Z'};
  const studentTwo={paper_received_at:'2026-12-07T02:00:00Z',due_at:'2026-12-07T03:00:00Z'};
  const studentThree={due_at:'2026-12-07T03:00:00Z'};
  assert.equal(collectionStatus(studentOne,now),'submitted');
  assert.equal(collectionStatus(studentTwo,now),'paper_received');
  assert.equal(collectionStatus(studentThree,now),'missing');
  assert.deepEqual(collectionSummary([studentOne,studentTwo,studentThree],now),
    {target:3,submitted:1,late:0,paper_received:1,draft:0,missing:1,pending:0,conflict:0,exempt:0});
});
test('迟交仍计入已提交，不计入未交',()=>{
  const record={effective_source:'teacher',effective_submitted_at:'2026-12-07T04:01:00Z',due_at:'2026-12-07T04:00:00Z'};
  assert.equal(collectionStatus(record),'late');
  const summary=collectionSummary([record]);assert.equal(summary.late,1);assert.equal(summary.submitted,1);assert.equal(summary.missing,0);
});
test('重复提交只计一次有效收件，另外单独标出冲突',()=>{
  const record={effective_source:'parent',conflict:true};
  assert.equal(collectionStatus(record),'submitted');
  assert.equal(collectionSummary([record]).submitted,1);
  assert.equal(collectionSummary([record]).conflict,1);
});
test('没有截止时间的任务结束收件后，未交者进入缺交名单',()=>{
  assert.equal(collectionStatus({homework_status:'closed'}),'missing');
  assert.equal(collectionStatus({homework_status:'closed',draft_count:1}),'missing');
  assert.equal(collectionStatus({homework_status:'closed',paper_received_at:'2026-12-07T03:00:00Z'}),'paper_received');
});
