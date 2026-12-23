import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {mountStudentEvidence} from '../src/student-evidence.js';

const school='11111111-1111-4111-8111-111111111111';
const current='22222222-2222-4222-8222-222222222222';
const old='33333333-3333-4333-8333-333333333333';
const student='44444444-4444-4444-8444-444444444444';
const teacher='55555555-5555-4555-8555-555555555555';
const composition='66666666-6666-4666-8666-666666666666';
const timed='77777777-7777-4777-8777-777777777777';
const homework='88888888-8888-4888-8888-888888888888';
const photo='99999999-9999-4999-8999-999999999999';
const timedPhoto='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const parentPhoto='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const talk='cccccccc-cccc-4ccc-8ccc-cccccccccccc';

test('现班教师逐条查看同校旧班证据与原图，越权路径拒绝',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'student-evidence-'));
  const folder=path.join(root,'class-images',old);
  await fs.mkdir(folder,{recursive:true});
  const compositionFile=path.join(folder,`composition-${photo}.jpg`);
  const timedFile=path.join(folder,`timed-${timedPhoto}.jpg`);
  await fs.writeFile(compositionFile,'synthetic composition image');
  await fs.writeFile(timedFile,'synthetic timed image');
  const parentFolder=path.join(root,'parent-homework',school,student);
  await fs.mkdir(parentFolder,{recursive:true});
  await fs.writeFile(path.join(parentFolder,parentPhoto),'synthetic parent image');
  let assigned=true,grants=['grading.use','timed_homework.use','talks.use','homework.assign.use'];
  const audits=[],workspaces=[],classQueries=[];
  const classDb={async query(sql,args=[]){
    classQueries.push({sql,args});
    if(sql.includes('FROM compositions')&&sql.includes('ORDER BY COALESCE(reviewed_at,created_at)'))return {rows:[{id:composition,title:'旧班作文',teacher_score:{total:30},review_source:'teacher',reviewed_at:'2026-10-01T00:00:00Z',updated_at:'2026-10-01T00:00:00Z'}]};
    if(sql.includes('FROM composition_group_photos g')&&sql.includes('g.composition_id=ANY'))return {rows:[{composition_id:composition,id:photo}]};
    if(sql.includes('FROM timed_homework_groups WHERE'))return {rows:[{id:timed,paper_title:'旧班测试',final_score:'82',score_basis:'教师核对',review_source:'teacher',reviewed_at:'2026-10-02T00:00:00Z'}]};
    if(sql.includes('FROM timed_homework_photos')&&sql.includes('group_id=ANY'))return {rows:[{group_id:timed,id:timedPhoto}]};
    if(sql.includes('FROM teacher_talk_records'))return {rows:[{id:talk,occurred_on:'2026-09-30',content:'合成谈话全文',ratings:{attitude:1},rating_notes:{},created_by:teacher,updated_at:'2026-09-30T00:00:00Z'}]};
    if(sql.includes('SELECT p.image_file,p.image_format'))return {rows:args[0]===composition&&args[1]===student&&args[2]===photo?[{image_file:compositionFile,image_format:'jpeg'}]:[]};
    if(sql.includes('SELECT p.image_file,p.mime_type'))return {rows:args[0]===timed&&args[1]===student&&args[2]===timedPhoto?[{image_file:timedFile,mime_type:'image/jpeg'}]:[]};
    return {rows:[]};
  }};
  const db={async query(sql,args=[]){
    if(sql.includes('FROM account_sessions s JOIN login_accounts'))return {rows:[{
      token_hash:'hash',account_id:teacher,selected_user_id:teacher,selected_role:'teacher',role:'teacher',
      user_id:teacher,organization_id:school,teacher_subjects:['chinese'],account_status:'active',user_status:'active',
      organization_status:'active',must_change_password:false
    }]};
    if(sql.includes('UPDATE account_sessions SET last_seen_at'))return {rows:[]};
    if(sql.includes('FROM organization_users u JOIN organization_teacher_classes tc'))return {rows:assigned&&args[2]===student?[{
      id:student,class_id:current,organization_id:school,display_name:'合成学生',student_number:'8'}]:[]};
    if(sql.includes('SELECT p.key FROM organization_permissions'))return {rows:grants.map(key=>({key}))};
    if(sql.includes('SELECT c.id,c.name,g.name AS grade_name FROM organization_classes c'))return {rows:[{id:old,name:'一班',grade_name:'四年级'}]};
    if(sql.includes('SELECT 1 FROM organization_classes c'))return {rows:args[1]===old?[{ok:1}]:[]};
    if(sql.includes('FROM parent_homework_targets t JOIN parent_homeworks h')&&sql.includes('ORDER BY h.assigned_on'))return {rows:[{
      id:homework,class_id:old,class_name:'一班',grade_name:'四年级',title:'旧班作业',assigned_on:'2026-09-29',due_at:null,homework_status:'published',
      effective_source:'parent',effective_photo_ids:[parentPhoto],effective_submitted_at:'2026-09-29T01:00:00Z'}]};
    if(sql.includes('FROM parent_homework_targets t JOIN parent_homeworks h')&&sql.includes('JOIN parent_homework_receipts'))return {rows:[{class_id:old,effective_source:'parent',effective_photo_ids:[parentPhoto]}]};
    if(sql.includes('FROM parent_homework_photos p JOIN parent_homework_submissions s'))return {rows:[{mime_type:'image/jpeg'}]};
    if(sql.includes('INSERT INTO student_evidence_access_events')){audits.push(args);return {rows:[]};}
    return {rows:[]};
  }};
  const app=express();mountStudentEvidence(app,{db,dataDir:root,getWorkspace:async id=>{workspaces.push(id);return {classDb};}});
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  const base=`http://127.0.0.1:${server.address().port}/api/v1/student-evidence/${student}`;
  const headers={Authorization:'Bearer '+'a'.repeat(64)};
  try{
    assert.equal((await fetch(base)).status,403);
    assigned=false;assert.equal((await fetch(base,{headers})).status,403);assigned=true;
    assert.equal((await fetch(base+'?from=2026-02-30&to=2026-10-01',{headers})).status,422);
    assert.equal((await fetch(base+'?from=2026-10-02&to=2026-10-01',{headers})).status,422);
    const response=await fetch(base,{headers});assert.equal(response.status,200);
    const timeline=await response.json();assert.deepEqual(new Set(timeline.items.map(item=>item.kind)),new Set(['parent','composition','timed','talk']));
    assert.equal(timeline.items.find(item=>item.kind==='talk').content,'合成谈话全文');
    assert.equal(timeline.items.find(item=>item.kind==='parent').eligibleForProfile,false);
    assert.equal((await fetch(base+'?from=2026-09-01&to=2026-10-01',{headers})).status,200);
    assert.ok(classQueries.some(item=>item.sql.includes('occurred_on BETWEEN $2::date AND $3::date')&&item.args[1]==='2026-09-01'));
    assert.ok(workspaces.every(id=>id===old));
    const compositionRoute=`${base}/classes/${old}/composition/${composition}/photos/${photo}`;
    assert.equal(await (await fetch(compositionRoute,{headers})).text(),'synthetic composition image');
    assert.equal(await (await fetch(`${base}/classes/${old}/timed/${timed}/photos/${timedPhoto}`,{headers})).text(),'synthetic timed image');
    assert.equal(await (await fetch(`${base}/parent-homeworks/${homework}/photos/${parentPhoto}`,{headers})).text(),'synthetic parent image');
    assert.equal((await fetch(`${base}/classes/${current}/composition/${composition}/photos/${photo}`,{headers})).status,404);
    assert.equal((await fetch(`${base}/classes/${old}/composition/${composition}/photos/${timedPhoto}`,{headers})).status,404);
    grants=['talks.use'];assert.equal((await fetch(compositionRoute,{headers})).status,403);
    assert.equal(audits.filter(entry=>entry[7]==='original_viewed').length,3);
  }finally{await new Promise(resolve=>server.close(resolve));await fs.rm(root,{recursive:true,force:true});}
});
