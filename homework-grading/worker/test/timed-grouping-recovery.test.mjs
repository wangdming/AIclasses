import test from 'node:test';
import assert from 'node:assert/strict';
import {groupTimedWindowWithRecovery} from '../timed-grouping-recovery.mjs';

test('暂停科目不进入模型，语文保留逐张覆盖检查',async()=>{
  let calls=0;
  const classify=async()=>{calls++;return [{pageIndices:[1,1]}];};
  await assert.rejects(groupTimedWindowWithRecovery({subjectCode:'english',count:2,classify}),/暂停/);
  assert.equal(calls,0);
  await assert.rejects(groupTimedWindowWithRecovery({subjectCode:'chinese',count:2,classify}));
  assert.equal(calls,1);
});
