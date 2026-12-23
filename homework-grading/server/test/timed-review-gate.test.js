import test from 'node:test';
import assert from 'node:assert/strict';
import {timedPageNeedsReview} from '../src/timed-review-gate.js';

test('纯阅读材料不可读保留诊断，但不阻止有完整计分题的结果进入教师审核',()=>{
  assert.equal(timedPageNeedsReview({unreadable:true,templateMaterialOnly:true,
    questions:[],missing:false}),false);
  assert.equal(timedPageNeedsReview({unreadable:true,templateMaterialOnly:true,
    questions:[{number:'1'}],missing:false}),true);
  assert.equal(timedPageNeedsReview({unreadable:true,templateMaterialOnly:false,
    questions:[],missing:false}),true);
  assert.equal(timedPageNeedsReview({unreadable:false,templateMaterialOnly:true,
    questions:[],missing:true}),true);
});
