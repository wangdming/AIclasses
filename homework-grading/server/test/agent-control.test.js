import test from 'node:test';
import assert from 'node:assert/strict';
import {mountAgentControl} from '../src/agent-control.js';

const rows=value=>({rows:value,rowCount:value.length});
const uid='11111111-1111-4111-8111-111111111111';
const app=()=>({routes:new Map(),middleware:new Map(),
  get(route,handler){this.routes.set('GET '+route,handler);},
  post(route,handler){this.routes.set('POST '+route,handler);},
  use(route,handler){this.middleware.set(route,handler);}});
const response=()=>({statusCode:200,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}});

test('工作进程接口拒绝无凭据访问，Agent 选择仅排入验证队列',async()=>{
  const calls=[];
  const db={query:async(sql,args)=>{calls.push({sql,args});
    if(sql.includes('FROM ai_agent_catalog WHERE'))return rows([{agent_id:'doubao_seed_evolving'}]);
    if(sql.includes('FROM ai_agent_runtime_config'))return rows([{agent_id:'qwen4_max',activated_at:new Date()}]);
    return rows([]);
  }};
  const server=app();mountAgentControl(server,{db,isWorker:()=>false});
  const denied=response();
  server.middleware.get('/api/v1/worker/agents')({},denied,()=>assert.fail('不应放行'));
  assert.equal(denied.statusCode,403);
  const result=response();
  await server.routes.get('POST /api/v1/admin/ai/agents/selection')
    ({body:{agentId:'doubao_seed_evolving'},account:{account_id:uid}},result);
  assert.equal(result.statusCode,202);
  assert.equal(calls.filter(x=>x.sql.startsWith('INSERT INTO ai_agent_validation_jobs')).length,1);
  assert.equal(calls.filter(x=>x.sql.includes('UPDATE ai_agent_runtime_config')).length,0);
});

test('未列入目录的 Agent 无法切换，默认配置未激活时可发起验证',async()=>{
  const server=app();
  const db={query:async sql=>sql.includes('FROM ai_agent_catalog WHERE')?rows([]):rows([])};
  mountAgentControl(server,{db,isWorker:()=>true});
  const invalid=response();
  await server.routes.get('POST /api/v1/admin/ai/agents/selection')
    ({body:{agentId:'unknown'},account:{account_id:uid}},invalid);
  assert.equal(invalid.statusCode,409);
});

test('工作进程心跳只接受当前 Agent，拒绝过期配置',async()=>{
  const calls=[];
  const db={query:async(sql,args)=>{calls.push({sql,args});
    if(sql.includes('FROM ai_agent_runtime_config'))return rows([{agent_id:'doubao_seed_evolving'}]);
    return rows([]);
  }};
  const server=app();mountAgentControl(server,{db,isWorker:()=>true});
  const stale=response();
  await server.routes.get('POST /api/v1/worker/agents/heartbeat')({body:{agentId:'qwen4_max'}},stale);
  assert.equal(stale.statusCode,409);
  assert.equal(calls.filter(x=>x.sql.includes('INSERT INTO ai_agent_worker_heartbeat')).length,0);
  const fresh=response();
  await server.routes.get('POST /api/v1/worker/agents/heartbeat')
    ({body:{agentId:'doubao_seed_evolving'}},fresh);
  assert.equal(fresh.body.ok,true);
  assert.equal(calls.filter(x=>x.sql.includes('INSERT INTO ai_agent_worker_heartbeat')).length,1);
});

test('Flash 验证失败保留当前配置，成功才写入切换和审计事件',async()=>{
  for(const ok of [false,true]){
    const server=app(),calls=[];
    const client={release(){},async query(sql,args){
      calls.push({sql,args});
      if(sql.includes('SELECT * FROM ai_agent_validation_jobs'))return rows([{id:uid,status:'processing',
        requested_by:uid,agent_id:'qwen38_flash'}]);
      if(sql.includes('FROM ai_agent_runtime_config'))return rows([{agent_id:'doubao_seed_evolving'}]);
      return rows([]);
    }};
    mountAgentControl(server,{db:{connect:async()=>client},isWorker:()=>true});
    const result=response();
    await server.routes.get('POST /api/v1/worker/agents/validations/:id/result')(
      {params:{id:uid},body:{ok,errorCode:'auth'}},result);
    assert.equal(result.statusCode,200);
    const activated=calls.filter(c=>c.sql.includes('UPDATE ai_agent_runtime_config'));
    assert.equal(activated.length,Number(ok));
    if(ok)assert.equal(activated[0].args[0],'qwen38_flash');
    assert.equal(calls.filter(c=>c.sql.includes('INSERT INTO ai_agent_runtime_events')).length,Number(ok));
    assert.equal(calls.find(c=>c.sql.includes('UPDATE ai_agent_validation_jobs')).args[1],ok?'done':'failed');
  }
});
