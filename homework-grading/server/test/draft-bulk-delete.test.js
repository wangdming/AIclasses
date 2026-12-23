import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {mountDrafts} from '../src/drafts.js';

const first='11111111-1111-4111-8111-111111111111';
const second='22222222-2222-4222-8222-222222222222';
const batch='33333333-3333-4333-8333-333333333333';

async function requestBulk({active=false,ids=[first,second]}={}){
  const calls=[];
  const client={query:async(sql,args=[])=>{
    calls.push({sql,args});
    if(sql.includes('SELECT id,grouping_meta FROM essay_drafts'))return {rows:[{id:first,grouping_meta:{batchId:batch}},{id:second,grouping_meta:{batchId:batch}}]};
    if(sql.includes('SELECT draft_id FROM essay_draft_jobs'))return {rows:active?[{draft_id:first}]:[]};
    if(sql.includes('SELECT image_file FROM essay_draft_pages'))return {rows:[]};
    if(sql.includes('SELECT id,result FROM essay_import_jobs'))return {rows:[{id:batch,result:{groups:[{draftId:first},{draftId:second},{draftId:'other'}]}}]};
    return {rows:[]};
  },release(){}};
  const app=express();app.use(express.json());mountDrafts(app,{db:{connect:async()=>client},imageDir:'/tmp',secret:'test'});
  const server=app.listen(0);
  try{const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1/drafts/bulk-delete`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids})});return {status:response.status,body:await response.json(),calls};}
  finally{await new Promise(resolve=>server.close(resolve));}
}

test('批量删除一次事务，清除批次中的对应分篇',async()=>{
  const result=await requestBulk();
  assert.equal(result.status,200);assert.equal(result.body.deleted,2);
  assert.deepEqual(JSON.parse(result.calls.find(call=>call.sql.startsWith('UPDATE essay_import_jobs')).args[1]).groups,[{draftId:'other'}]);
  assert.equal(result.calls.filter(call=>call.sql.startsWith('DELETE FROM essay_drafts')).length,1);
  assert.equal(result.calls.at(-1).sql,'COMMIT');
});

test('有草稿正在处理时整批拒绝并回滚',async()=>{
  const result=await requestBulk({active:true});
  assert.equal(result.status,409);
  assert.equal(result.calls.some(call=>call.sql.startsWith('DELETE FROM essay_drafts')),false);
  assert.equal(result.calls.at(-1).sql,'ROLLBACK');
});

test('重复或无效的草稿 ID 不触发事务',async()=>{
  const result=await requestBulk({ids:[first,first]});
  assert.equal(result.status,422);assert.equal(result.calls.length,0);
});
