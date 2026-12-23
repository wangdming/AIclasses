import test from 'node:test';
import assert from 'node:assert/strict';
import {mountAiControl,normalizeCatalog,validateUsage} from '../src/ai-control.js';

const rows=value=>({rows:value,rowCount:value.length});
const uid='11111111-1111-4111-8111-111111111111';
const app=()=>({routes:new Map(),middleware:new Map(),
  get(route,handler){this.routes.set('GET '+route,handler);},
  post(route,handler){this.routes.set('POST '+route,handler);},
  use(route,handler){this.middleware.set(route,handler);}});
const response=()=>({statusCode:200,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}});

test('模型目录拒绝重复或无效 ID，保留官方原始元数据',()=>{
  assert.deepEqual(normalizeCatalog([{id:'gpt-test',owned_by:'openai',created:123}]),
    [{id:'gpt-test',ownedBy:'openai',created:123}]);
  assert.throws(()=>normalizeCatalog([{id:'x',owned_by:'openai'},{id:'x',owned_by:'openai'}]));
  assert.throws(()=>normalizeCatalog([{id:'bad id',owned_by:'openai'}]));
  assert.throws(()=>normalizeCatalog([]));
});

test('缺失的 token 维持未知，禁止负数或正文写入用量字段',()=>{
  const record=validateUsage({id:uid,jobKind:'draft_import',modelId:'gpt-test',reasoningEffort:'medium',
    status:'completed',durationMs:1200,inputTokens:null,outputTokens:null});
  assert.equal(record.inputTokens,null);
  assert.equal(record.errorCode,null);
  assert.throws(()=>validateUsage({...record,inputTokens:-1}));
  assert.throws(()=>validateUsage({...record,jobKind:'student_text'}));
});

test('工作进程用量写入保存经原任务核实的用户 ID',async()=>{
  const jobId='22222222-2222-4222-8222-222222222222';
  const classId='33333333-3333-4333-8333-333333333333';
  const ownerId='44444444-4444-4444-8444-444444444444';
  const calls=[];
  const db={query:async(sql,args)=>{calls.push({sql,args});return rows(sql.includes('SELECT owner.created_by')?[{user_id:ownerId}]:[]);}};
  db.connect=async()=>({release(){},query:(sql,args)=>args?db.query(sql,args):Promise.resolve(rows([]))});
  const server=app();mountAiControl(server,{db,isWorker:()=>true});
  const result=response();
  await server.routes.get('POST /api/v1/worker/ai/usage')({body:{id:uid,jobKind:'timed_homework',jobId,classId,
    modelId:'test-model',agentId:'test-agent',reasoningEffort:'none',status:'completed',durationMs:1000,
    inputTokens:100,cachedInputTokens:20,outputTokens:30}},result);
  assert.equal(result.body.ok,true);
  assert.equal(calls.length,2);
  assert.match(calls[1].sql,/INSERT INTO ai_usage_records\(id,job_kind,job_id,class_id,user_id/);
  assert.equal(calls[1].args[4],ownerId);
});

test('无工作进程凭据时拒绝用量接口，管理员不能选择目录外模型',async()=>{
  const server=app(),db={query:async sql=>{
    if(sql.startsWith('SELECT model_id,reasoning_effort FROM ai_runtime_config'))return rows([{model_id:'gpt-current',reasoning_effort:'medium'}]);
    if(sql.startsWith('SELECT 1 FROM ai_model_catalog'))return rows([]);
    throw new Error('不应写入数据库');
  }};
  mountAiControl(server,{db,isWorker:()=>false});
  const denied=response();
  server.middleware.get('/api/v1/worker/ai')({},denied,()=>assert.fail('不应放行'));
  assert.equal(denied.statusCode,403);
  const result=response();
  await server.routes.get('POST /api/v1/admin/ai/model-selection')({body:{modelId:'gpt-new',reasoningEffort:'medium'},account:{account_id:uid}},result);
  assert.equal(result.statusCode,409);
  assert.match(result.body.error,/目录/);
});

test('目录同步事务失败时回滚，旧模型不会被部分覆盖',async()=>{
  const calls=[];
  const db={connect:async()=>({query:async sql=>{
    calls.push(sql);
    if(sql.includes('INSERT INTO ai_model_catalog'))throw new Error('数据库故障');
    return rows([]);
  },release(){calls.push('RELEASE');}})};
  const server=app();mountAiControl(server,{db,isWorker:()=>true});
  const result=response();
  await server.routes.get('POST /api/v1/worker/ai/catalog')({body:{models:[{id:'gpt-test',owned_by:'openai',created:123}]}},result);
  assert.equal(result.statusCode,500);
  assert.deepEqual(calls.slice(0,2),['BEGIN','UPDATE ai_model_catalog SET available=false']);
  assert.match(calls[2],/INSERT INTO ai_model_catalog/);
  assert.ok(calls.includes('ROLLBACK'));
  assert.ok(!calls.includes('COMMIT'));
});

test('更换模型先排队验证，不直接更新运行配置',async()=>{
  const calls=[];
  const db={query:async(sql,args)=>{calls.push({sql,args});
    if(sql.startsWith('SELECT model_id,reasoning_effort FROM ai_runtime_config'))return rows([{model_id:'gpt-current',reasoning_effort:'medium'}]);
    if(sql.startsWith('SELECT 1 FROM ai_model_catalog'))return rows([{one:1}]);
    if(sql.startsWith('SELECT 1 FROM ai_model_validation_jobs'))return rows([]);
    return rows([]);
  }};
  const server=app();mountAiControl(server,{db,isWorker:()=>true});
  const result=response();
  await server.routes.get('POST /api/v1/admin/ai/model-selection')({body:{modelId:'gpt-new',reasoningEffort:'low'},account:{account_id:uid}},result);
  assert.equal(result.statusCode,202);
  assert.equal(result.body.status,'queued');
  assert.equal(calls.filter(x=>x.sql.startsWith('INSERT INTO ai_model_validation_jobs')).length,1);
  assert.equal(calls.filter(x=>x.sql.includes('UPDATE ai_runtime_config')).length,0);
});

test('工作进程按任务取得绑定的完整提示词、版本及输出结构，未知任务拒绝',async()=>{
  const requested=[];
  const db={query:async(sql,args)=>{
    requested.push({sql,args});
    return rows(args[0]==='timed_student_number'?[{task_key:args[0],version:1,title:'学号识别',
      prompt_text:'完整的手写和填涂规则',sha256:'a'.repeat(64),validation_status:'candidate',
      output_contract:{type:'object'},revision:1}]:[]);
  }};
  const server=app();mountAiControl(server,{db,isWorker:()=>true});
  const found=response();
  await server.routes.get('GET /api/v1/worker/ai/prompts/:taskKey')
    ({params:{taskKey:'timed_student_number'}},found);
  assert.equal(found.body.text,'完整的手写和填涂规则');
  assert.equal(found.body.version,1);
  assert.deepEqual(found.body.outputContract,{type:'object'});
  assert.deepEqual(requested[0].args,['timed_student_number']);
  const missing=response();
  await server.routes.get('GET /api/v1/worker/ai/prompts/:taskKey')
    ({params:{taskKey:'unknown_task'}},missing);
  assert.equal(missing.statusCode,404);
});
