import test from 'node:test';
import assert from 'node:assert/strict';
import {mountOrganizationAdmin} from '../src/identity.js';

const school='11111111-1111-4111-8111-111111111111';
const response=()=>({statusCode:200,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}});

test('超级管理员学校并发设置仅接受 1—100 整数，并写入审计',async()=>{
  const routes=new Map(),calls=[];
  const app={};
  for(const method of ['get','post','patch','put','delete'])app[method]=(route,handler)=>routes.set(method.toUpperCase()+' '+route,handler);
  const client={query:async(sql,args)=>{calls.push({sql,args});
    return sql.startsWith('SELECT id FROM organizations WHERE id=')?{rows:[{id:school}]}:{rows:[]};},release(){}};
  const db={connect:async()=>client,query:async()=>({rows:[]})};
  mountOrganizationAdmin(app,{db});
  const handler=routes.get('PATCH /api/v1/admin/organizations/:id/ai-concurrency');
  for(const value of [0,101,2.5,'20']){
    const res=response();await handler({params:{id:school},body:{maxConcurrent:value}},res);
    assert.equal(res.statusCode,422);
  }
  assert.equal(calls.length,0);
  const res=response();await handler({params:{id:school},body:{maxConcurrent:20}},res);
  assert.equal(res.statusCode,200);
  assert.deepEqual(res.body,{organizationId:school,maxConcurrent:20});
  assert.ok(calls.some(call=>call.sql.includes('INSERT INTO organization_worker_settings')));
  assert.ok(calls.some(call=>call.sql.includes("'ai_concurrency_updated'")));
  assert.ok(calls.some(call=>call.sql==='COMMIT'));
});

test('新学校注册时系统开放家长拍照，但不冒充学校管理员审定',async()=>{
  const routes=new Map(),calls=[],grades=new Map();
  const app={};
  for(const method of ['get','post','patch','put','delete'])app[method]=(route,handler)=>routes.set(method.toUpperCase()+' '+route,handler);
  const client={query:async(sql,args=[])=>{
    calls.push({sql,args});
    if(sql.startsWith('INSERT INTO organizations'))return {rows:[{id:school,name:'测试学校',parent_homework_upload_approved:true,parent_homework_upload_approved_by:null}],rowCount:1};
    if(sql.startsWith('INSERT INTO organization_grades')){
      args[2].forEach((name,index)=>grades.set(name,args[1][index]));return {rows:[],rowCount:6};
    }
    if(sql.startsWith('SELECT id,name FROM organization_grades'))return {rows:[...grades].map(([name,id])=>({id,name}))};
    if(sql.startsWith('INSERT INTO organization_classes'))return {rows:[],rowCount:30};
    return {rows:[],rowCount:0};
  },release(){}};
  mountOrganizationAdmin(app,{db:{connect:async()=>client,query:async()=>({rows:[]})}});
  const res=response();await routes.get('POST /api/v1/admin/organizations')({body:{name:'测试学校'}},res);
  assert.equal(res.statusCode,201);
  assert.equal(res.body.parent_homework_upload_approved,true);
  assert.equal(res.body.parent_homework_upload_approved_by,null);
  const inserted=calls.find(call=>call.sql.startsWith('INSERT INTO organizations'));
  assert.match(inserted.sql,/parent_homework_upload_approved_at/);
  assert.match(inserted.sql,/true,now\(\)/);
  assert.ok(calls.some(call=>call.sql.includes('organization_account_audit')&&
    call.args.includes('parent_homework_upload_enabled_at_registration')&&call.args.includes('system')));
  assert.ok(calls.some(call=>call.sql==='COMMIT'));
});
