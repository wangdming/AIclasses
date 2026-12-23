import test from 'node:test';
import assert from 'node:assert/strict';
import {workerRequestUrl} from '../api-url.mjs';

const classId='11111111-1111-4111-8111-111111111111';
const photoId='22222222-2222-4222-8222-222222222222';
const photo=`/grading-api/api/v1/classes/${classId}/timed-homework/photos/${photoId}/image`;

test('私有图片在公网和服务器内网都走同一 API，保留班级段',()=>{
  assert.equal(workerRequestUrl('https://school.example.org/grading-api/api/v1',`/classes/${classId}`,photo),
    `https://school.example.org/grading-api/api/v1/classes/${classId}/timed-homework/photos/${photoId}/image`);
  assert.equal(workerRequestUrl('http://127.0.0.1:8788/api/v1',`/classes/${classId}`,photo),
    `http://127.0.0.1:8788/api/v1/classes/${classId}/timed-homework/photos/${photoId}/image`);
});

test('普通任务接口只添加一次当前班级段',()=>{
  assert.equal(workerRequestUrl('http://127.0.0.1:8788/api/v1',`/classes/${classId}`,'/draft-jobs/next'),
    `http://127.0.0.1:8788/api/v1/classes/${classId}/draft-jobs/next`);
  assert.equal(workerRequestUrl('http://127.0.0.1:8788/api/v1','', '/worker/login'),
    'http://127.0.0.1:8788/api/v1/worker/login');
  assert.throws(()=>workerRequestUrl('http://127.0.0.1:8788/api/v1','', '//other-host/path'),/路径无效/);
});
