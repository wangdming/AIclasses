import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveHomeworkClass} from '../src/legacy-routes.js';

test('新建班级作业只接受教师负责科目，年级从班级记录取得',async()=>{
  const calls=[];
  const db={query:async(sql,args)=>{calls.push({sql,args});return {rows:[{grade_name:'四年级'}]};}};
  await assert.rejects(resolveHomeworkClass('class-1',db,['chinese'],'数学','一年级'),{status:403});
  assert.equal(calls.length,0);
  const grade=await resolveHomeworkClass('class-1',db,['chinese'],'语文','一年级');
  assert.equal(grade,'四年级');
  assert.deepEqual(calls[0].args,['class-1']);
  await assert.rejects(resolveHomeworkClass('class-1',{query:async()=>({rows:[]})},['chinese'],'语文','一年级'),{status:404});
});
