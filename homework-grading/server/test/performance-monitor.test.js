import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createPerformanceMetrics} from '../src/performance-metrics.js';
import {validatePerformanceConfig,loadPerformanceConfig,mountPerformanceAdmin} from '../src/performance-admin.js';
import {createUploadAdmission} from '../src/upload-admission.js';
import {getUsageDimensions} from '../src/usage-dimensions.js';

test('监控只按状态统计，不把请求路径、学号或正文写入 Prometheus 指标',async()=>{
  const admission=createUploadAdmission();
  const monitor=createPerformanceMetrics({pool:{waitingCount:0,totalCount:1},admission,defaultMetrics:false});
  const req={get:name=>name==='content-length'?'20':'',path:'/student/123/秘密'},res=new EventEmitter();
  res.statusCode=429;
  monitor.middleware(req,res,()=>res.emit('finish'));
  const body=await monitor.metrics();
  assert.match(body,/grading_http_requests_total\{status="429",status_class="4xx"\} 1/);
  assert.match(body,/grading_upload_limit 2/);
  assert.doesNotMatch(body,/秘密|student\/123/);
});

test('并发设置有界、版本化；读库后立即应用到准入器',async()=>{
  assert.deepEqual(validatePerformanceConfig({uploadGlobalLimit:4,uploadPerTeacherLimit:2,revision:1}),{globalLimit:4,perTeacherLimit:2,revision:1});
  assert.throws(()=>validatePerformanceConfig({uploadGlobalLimit:20,uploadPerTeacherLimit:1,revision:1}));
  const admission=createUploadAdmission();
  const db={query:async sql=>sql.startsWith('INSERT')?{rows:[]}:{rows:[{upload_global_limit:3,upload_per_teacher_limit:2,db_pool_max:37,revision:2}]},setMaxConnections(value){this.maxConnections=value;}};
  await loadPerformanceConfig(db,admission);
  assert.equal(admission.snapshot().globalLimit,3);
  assert.equal(admission.snapshot().perTeacherLimit,2);
  assert.equal(db.maxConnections,37);
});

test('超管保存连接池上限会审计、更新版本并立即改变取用上限',async()=>{
  const handlers=new Map(),calls=[];
  const app={get:(path,fn)=>handlers.set('GET '+path,fn),put:(path,fn)=>handlers.set('PUT '+path,fn)};
  const db={maxConnections:50,setMaxConnections(value){this.maxConnections=value;},connect:async()=>({
    query:async(sql,args)=>{
      calls.push({sql,args});
      if(sql.includes('SELECT db_pool_max'))return {rows:[{db_pool_max:50,revision:3}]};
      if(sql.includes('UPDATE performance_runtime_config'))return {rows:[{db_pool_max:24,revision:4,updated_at:new Date()}]};
      return {rows:[]};
    },release(){}
  })};
  mountPerformanceAdmin(app,{db});
  const req={body:{dbPoolMax:24,revision:3},account:{account_id:'test-admin'}};
  let payload;
  await handlers.get('PUT /api/v1/admin/performance/db-pool')(req,{json:value=>{payload=value;}});
  assert.equal(payload.config.dbPoolMax,24);
  assert.equal(db.maxConnections,24);
  assert.ok(calls.some(({sql})=>sql.includes('INSERT INTO performance_config_events')));
  assert.ok(calls.some(({sql})=>sql==='COMMIT'));
});

test('用量按学校、用户、功能和 Agent 汇总，未知归属不猜测',async()=>{
  const classId='11111111-1111-4111-8111-111111111111',orgId='22222222-2222-4222-8222-222222222222',userId='33333333-3333-4333-8333-333333333333';
  const db={query:async sql=>{
    if(sql.includes('FROM ai_usage_records u'))return {rows:[{user_id:userId,organization_id:orgId,school_name:'测试学校',agent_id:'doubao_seed_evolving',job_kind:'timed_homework',requests:2,failed:0,input_tokens:'120',cached_input_tokens:'20',output_tokens:'40',missing_token_records:0},{user_id:null,organization_id:orgId,school_name:'测试学校',agent_id:null,job_kind:'composition_score',requests:1,failed:1,input_tokens:'0',cached_input_tokens:'0',output_tokens:'0',missing_token_records:1}]};
    return {rows:[{id:userId,organization_id:orgId,display_name:'测试教师'}]};
  }};
  const result=await getUsageDimensions(db,7);
  assert.equal(result.school[0].requests,3);
  assert.ok(result.user.some(item=>item.label==='测试教师'&&item.inputTokens===120));
  assert.ok(result.user.some(item=>item.label==='未归属用户'&&item.missingTokenRecords===1));
  assert.ok(result.feature.some(item=>item.label==='限时作业批改'));
  assert.ok(result.agent.some(item=>item.label==='历史记录：Agent 未记录'));
});
