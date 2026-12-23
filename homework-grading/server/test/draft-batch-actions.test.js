import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {mountDraftImports} from '../src/draft-imports.js';

const first='11111111-1111-4111-8111-111111111111';
const second='22222222-2222-4222-8222-222222222222';
const essay='33333333-3333-4333-8333-333333333333';

test('批次查询沿用原照片清单计数，并汇总各篇最新润色状态',async()=>{
  const statements=[];
  const db={query:async(sql,args)=>{
    statements.push({sql,args});
    if(sql.includes('SELECT count(*)::int AS n FROM essay_drafts b'))return {rows:[{n:1}]};
    return {rows:[{id:first,title:'习作',class_name:'四年级一班',created_at:'2026-12-02T00:00:00Z',
      status:'done',result:{groups:[]},page_count:3,essay_count:3,active_polish_count:0,
      done_polish_count:3,failed_polish_count:0}]};
  }};
  const app=express();mountDraftImports(app,{db,imageDir:'/tmp',secret:'test'});
  const server=app.listen(0);
  try{
    const res=await fetch(`http://127.0.0.1:${server.address().port}/api/v1/draft-imports/search`);
    const data=await res.json();assert.equal(res.status,200);
    assert.equal(data.items[0].page_count,3);assert.equal(data.items[0].done_polish_count,3);
    assert.match(statements[1].sql,/essay_import_slots/);
    assert.match(statements[1].sql,/jsonb_array_length\(j.page_ids\)/);
    assert.match(statements[1].sql,/ORDER BY created_at DESC LIMIT 1/);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

async function callDelete({active=false,ids=[first,second]}={}){
  const calls=[];
  const client={query:async(sql,args=[])=>{
    calls.push({sql,args});
    if(sql.includes("kind='batch' ORDER BY id FOR UPDATE"))return {rows:[{id:first},{id:second}]};
    if(sql.includes('SELECT id FROM essay_import_jobs'))return {rows:active?[{id:first}]:[]};
    if(sql.includes("kind='essay' AND grouping_meta"))return {rows:[{id:essay}]};
    if(sql.includes('SELECT id FROM essay_draft_jobs'))return {rows:[]};
    return {rows:[]};
  },release(){}};
  const app=express();app.use(express.json());mountDraftImports(app,{db:{connect:async()=>client},imageDir:'/tmp',secret:'test'});
  const server=app.listen(0);
  try{const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1/draft-imports/bulk-delete`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids})});return {status:response.status,body:await response.json(),calls};}
  finally{await new Promise(resolve=>server.close(resolve));}
}

test('批量删除批次与其中作文使用同一事务',async()=>{
  const result=await callDelete();
  assert.equal(result.status,200);assert.equal(result.body.deleted,2);
  const deletes=result.calls.filter(call=>call.sql.startsWith('DELETE FROM essay_drafts'));
  assert.equal(deletes.length,2);
  assert.deepEqual(deletes[0].args,[[essay]]);
  assert.deepEqual(deletes[1].args,[[first,second]]);
  assert.equal(result.calls.at(-1).sql,'COMMIT');
});

test('分篇仍运行时拒绝删除，且没有部分删除',async()=>{
  const result=await callDelete({active:true});
  assert.equal(result.status,409);
  assert.equal(result.calls.some(call=>call.sql.startsWith('DELETE FROM essay_drafts')),false);
  assert.equal(result.calls.at(-1).sql,'ROLLBACK');
});

test('重复批次 ID 在事务前拒绝',async()=>{
  const result=await callDelete({ids:[first,first]});
  assert.equal(result.status,422);assert.equal(result.calls.length,0);
});

test('多批次打包沿用合辑 Word，并为各批次建立独立目录',async()=>{
  const query=async(sql,args=[])=>{
    if(sql.includes('SELECT id,class_name FROM essay_drafts'))return {rows:[{id:args[0],class_name:'四年级一班'}]};
    if(sql.includes('SELECT * FROM essay_import_jobs'))return {rows:[{id:args[0],status:'done',result:{groups:[]}}]};
    if(sql.includes('SELECT count(*)::int AS n FROM essay_draft_jobs'))return {rows:[{n:0}]};
    return {rows:[]};
  };
  const app=express();app.use(express.json());mountDraftImports(app,{db:{query},imageDir:'/tmp',secret:'test'});
  const server=app.listen(0);
  try{
    const response=await fetch(`http://127.0.0.1:${server.address().port}/api/v1/draft-imports/archive`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:[first,second]})});
    assert.equal(response.status,200);
    const {spawnSync}=await import('node:child_process');
    const code='import io,sys,zipfile\nz=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))\nprint("\\n".join(z.namelist()))';
    const inspected=spawnSync('python3',['-c',code],{input:Buffer.from(await response.arrayBuffer()),encoding:'utf8'});
    assert.equal(inspected.status,0,inspected.stderr);
    const documents=inspected.stdout.split('\n').filter(name=>name.endsWith('.docx'));
    assert.equal(documents.length,2);
    assert.notEqual(documents[0].split('/')[1],documents[1].split('/')[1]);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
