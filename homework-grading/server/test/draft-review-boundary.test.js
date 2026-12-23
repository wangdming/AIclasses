import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {mountDrafts} from '../src/drafts.js';

const jobId='11111111-1111-4111-8111-111111111111';
const draftId='22222222-2222-4222-8222-222222222222';

async function serve(handler){
  const statements=[];
  const job={id:jobId,draft_id:draftId,status:'claimed',mode:'photos',reviewed_at:null,review_source:null};
  const db={query:async(sql,args=[])=>{
    statements.push({sql,args});
    if(sql.startsWith('SELECT * FROM essay_draft_jobs WHERE id='))return {rows:[job]};
    if(sql.startsWith('SELECT * FROM essay_draft_jobs WHERE draft_id='))return {rows:[job]};
    if(sql.startsWith('UPDATE essay_draft_jobs SET status='))return {rows:[{id:jobId}]};
    if(sql.startsWith('UPDATE essay_draft_jobs SET teacher_original_text='))return {rows:[{...job,status:'done',teacher_original_text:args[1],teacher_polished_text:args[2],reviewed_at:args[3],review_source:args[4]}]};
    if(sql.startsWith('SELECT * FROM essay_drafts WHERE id='))return {rows:[{id:draftId}]};
    if(sql.startsWith('SELECT * FROM essay_draft_pages WHERE draft_id='))return {rows:[]};
    return {rows:[]};
  }};
  db.connect=async()=>({query:db.query,release(){}});
  const app=express();app.use(express.json());mountDrafts(app,{db,imageDir:'/tmp',secret:'test'});
  const server=app.listen(0);
  try{return await handler(`http://127.0.0.1:${server.address().port}`,statements,job);}
  finally{await new Promise(resolve=>server.close(resolve));}
}

test('结构完整且无待核处的润色稿标为系统审定，不冒充教师审定',async()=>serve(async(base,statements)=>{
  const response=await fetch(`${base}/api/v1/draft-jobs/${jobId}/result`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({originalText:'原文内容。',polishedText:'润色后的示例稿。',changeNotes:['原文内容→润色后的示例稿']})});
  assert.equal(response.status,200);
  const update=statements.find(item=>item.sql.startsWith('UPDATE essay_draft_jobs SET status='));
  assert.match(update.sql,/review_source=CASE WHEN \$8 THEN 'system' ELSE NULL END/);
  assert.equal(update.args[7],true);
}));

test('模型指出待核处时不自动审定润色稿',async()=>serve(async(base,statements)=>{
  const response=await fetch(`${base}/api/v1/draft-jobs/${jobId}/result`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({originalText:'原文内容。',polishedText:'润色后的示例稿。',changeNotes:['原文内容→润色后的示例稿'],uncertainties:['一个字不清楚']})});
  assert.equal(response.status,200);
  const update=statements.find(item=>item.sql.startsWith('UPDATE essay_draft_jobs SET status='));
  assert.equal(update.args[7],false);
}));

test('历史自动通过记录对教师显示为待审定',async()=>serve(async(base,_statements,job)=>{
  job.status='done';job.reviewed_at='2026-12-03T10:00:00Z';job.review_source='auto';
  const response=await fetch(`${base}/api/v1/drafts/${draftId}`);
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.jobs[0].reviewedAt,null);
  assert.equal(body.jobs[0].reviewSource,null);
}));
