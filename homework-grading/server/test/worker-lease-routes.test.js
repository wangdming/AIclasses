import test from 'node:test';
import assert from 'node:assert/strict';
import {workerRouteNeedsLease} from '../src/class-workspaces.js';

const id='11111111-1111-4111-8111-111111111111';
test('所有领取、心跳、结果与失败写入必须携带有效学校租约',()=>{
  for(const route of ['/jobs/next',`/jobs/${id}/result`,`/jobs/${id}/fail`,
    '/draft-jobs/next',`/draft-jobs/${id}/result`,
    '/composition-imports/jobs/next',`/composition-imports/jobs/${id}/checkpoint`,
    '/composition-grading-jobs/next',`/composition-grading-jobs/${id}/result`,
    '/homework-design-jobs/next',`/homework-design-jobs/${id}/result`,
    '/timed-homework/jobs/next',`/timed-homework/jobs/${id}/heartbeat`,
    '/timed-homework/grouping-jobs/next',`/timed-homework/grouping-jobs/${id}/fail`,
    '/worker/job-heartbeat'])assert.ok(workerRouteNeedsLease(route),route);
  assert.equal(workerRouteNeedsLease('/composition-photos/'+id+'/thumbnail'),false);
});
