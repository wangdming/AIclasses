import test from 'node:test';
import assert from 'node:assert/strict';
import {getUsageOwner} from '../src/usage-ownership.js';
import {getUserFeatureUsage,parseUserFeatureFilter} from '../src/usage-user-features.js';

const classId='11111111-1111-4111-8111-111111111111';
const jobId='22222222-2222-4222-8222-222222222222';
const userId='33333333-3333-4333-8333-333333333333';

test('用量写入时只从对应班级的原任务读取创建者',async()=>{
  const calls=[];
  const db={connect:async()=>({release(){},query:async(sql,args)=>{
    if(sql.startsWith('BEGIN'))assert.ok(sql.includes("SET LOCAL wswy.classes='"+classId+"'"));
    if(args)calls.push({sql,args});return {rows:[{user_id:userId}]};
  }})};
  const kinds={single_page:'grading_jobs',draft_import:'essay_import_jobs',draft_polish:'essay_draft_jobs',
    composition_import:'composition_import_jobs',composition_score:'composition_grading_jobs',
    timed_homework:'timed_homework_jobs',homework_design:'homework_design_jobs'};
  for(const [jobKind,table] of Object.entries(kinds)){
    assert.equal(await getUsageOwner(db,{jobKind,jobId,classId}),userId);
    assert.ok(calls.at(-1).sql.includes('FROM '+table));
    assert.match(calls.at(-1).sql,/member\.id=owner\.created_by/);
    assert.deepEqual(calls.at(-1).args,[jobId,classId]);
  }
  const before=calls.length;
  assert.equal(await getUsageOwner(db,{jobKind:'model_probe',jobId,classId}),null);
  assert.equal(await getUsageOwner(db,{jobKind:'timed_homework',jobId:'bad',classId}),null);
  assert.equal(calls.length,before);
});

test('用户 ID／手机号和功能筛选严格校验，分页仅返回 50 条',async()=>{
  assert.deepEqual(parseUserFeatureFilter({user:userId,feature:'timed_homework',days:'7',page:'2'}),
    {days:7,page:2,userId,phone:null,feature:'timed_homework'});
  assert.equal(parseUserFeatureFilter({user:'13800138000'}).phone,'13800138000');
  assert.throws(()=>parseUserFeatureFilter({user:'1380013'}));
  assert.throws(()=>parseUserFeatureFilter({feature:'unknown'}));
  const db={query:async(sql,args)=>{assert.match(sql,/u\.user_id=\$2/);assert.match(sql,/coalesce\(account\.phone,member\.phone\)=\$3/);
    assert.deepEqual(args,[7,userId,null,'timed_homework',50]);return {rows:Array.from({length:51},()=>({feature:'timed_homework'}))};}};
  const result=await getUserFeatureUsage(db,parseUserFeatureFilter({user:userId,feature:'timed_homework',days:'7',page:'2'}));
  assert.equal(result.rows.length,50);
  assert.equal(result.hasMore,true);
});
