import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import {mountParentHomework} from '../src/parent-homework.js';

const school='11111111-1111-4111-8111-111111111111';
const klass='22222222-2222-4222-8222-222222222222';
const student='33333333-3333-4333-8333-333333333333';
const assignment='55555555-5555-4555-8555-555555555555';
const details={schoolName:'合成学校',gradeName:'四年级',className:'4班',studentName:'示例学生',studentNumber:'7',homeroomTeacherName:'张老师全名',guardianRelation:'爸爸',guardianConsent:true};
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');

test('公开名册和旧绑定码关闭，班主任全名与学生资料匹配后才可绑定',async()=>{
  let activeHash='',listArgs,targeted=true;const queries=[],relations=new Map();
  const db={async query(sql,args=[]){
    queries.push(sql);
    if(sql==='BEGIN'||sql==='COMMIT'||sql==='ROLLBACK')return {rows:[]};
    if(sql.includes('SELECT DISTINCT o.name AS name'))return {rows:[{name:'合成学校'},{name:'另一学校'}]};
    if(sql.includes('SELECT c.id,g.name AS grade_name,c.name'))return {rows:args[0]===details.schoolName?[{id:klass,grade_name:'四年级',name:'4班'}]:[]};
    if(sql.includes('FROM organizations o JOIN organization_grades g'))return {rows:args.every((value,index)=>value===Object.values(details)[index])?[{id:student,organization_id:school,class_id:klass,display_name:'示例学生',student_number:'7'}]:[]};
    if(sql.includes('INSERT INTO parent_devices')){activeHash=args[0];relations.set(args[0],args[4]);return {rows:[]};}
    if(sql.includes('FROM parent_devices d JOIN organization_users s'))return {rows:relations.has(args[0])?[{token_hash:args[0],student_id:student,organization_id:school,class_id:klass,display_name:'示例学生',student_number:'7',class_name:'4班',grade_name:'四年级',school_name:'测试学校',guardian_relation:relations.get(args[0])}]:[]};
    if(sql.includes('UPDATE parent_devices SET last_seen_at'))return {rows:[]};
    if(sql.includes('UPDATE parent_devices SET guardian_relation')){relations.set(args[0],args[1]);return {rows:[]};}
    if(sql.includes('SELECT h.id,h.title,h.instructions')&&sql.includes('FROM parent_homeworks h JOIN organizations o')){
      listArgs=args;
      return {rows:args[6]===0?Array.from({length:21},(_,index)=>({id:crypto.randomUUID(),title:'作业'+index,
        subject_name:'语文',teacher_name:'示例教师',mode:'photo',homework_status:'published'})):[]};
    }
    if(sql.includes('SELECT parent_homework_upload_approved FROM organizations'))return {rows:[{parent_homework_upload_approved:true}]};
    if(sql.includes('SELECT h.*, (h.parent_upload_enabled'))return {rows:[{id:assignment,organization_id:school,class_id:klass,mode:'photo',status:'published',parent_upload_enabled:true}]};
    if(sql.includes('SELECT student_id,exempt_at FROM parent_homework_targets'))return {rows:targeted?[{student_id:student,exempt_at:null}]:[]};
    if(sql.includes('UPDATE parent_homework_submissions s SET status'))return {rows:[]};
    return {rows:[]};
  },connect(){return Promise.resolve({query:(...args)=>db.query(...args),release(){}})}};
  const app=express();app.use(express.json());mountParentHomework(app,{db,dataDir:'/tmp/parent-homework-test',origin:'https://school.example.org'});
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  const url=`http://127.0.0.1:${server.address().port}`;
  const send=(route,method='GET',data,auth)=>fetch(url+route,{method,headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+auth}:{})},body:data?JSON.stringify(data):undefined});
  try{
    assert.equal((await send('/api/v1/parent/catalog')).status,410);
    assert.equal((await send('/api/v1/parent/catalog/classes/'+klass+'/students')).status,410);
    const schools=await (await send('/api/v1/parent/catalog/schools')).json();
    assert.deepEqual(schools,{schools:['合成学校','另一学校']});
    assert.match(queries.find(value=>value.includes('SELECT DISTINCT o.name AS name')),
      /o\.kind='school' AND o\.status='active'/);
    const classes=await (await send('/api/v1/parent/catalog/classes?schoolName='+encodeURIComponent(details.schoolName))).json();
    assert.deepEqual(classes.classes,[{id:klass,grade_name:'四年级',name:'4班'}]);
    const lookup={...details};delete lookup.guardianConsent;
    assert.equal((await send('/api/v1/parent/catalog/match-student','POST',{...lookup,homeroomTeacherName:'张老师'})).status,404);
    const found=await (await send('/api/v1/parent/catalog/match-student','POST',lookup)).json();
    assert.deepEqual(found,{student:{name:'示例学生',number:'7'}});
    assert.equal((await send('/api/v1/parent/bind','POST',{...details,guardianConsent:false})).status,422);
    assert.equal((await send('/api/v1/parent/bind','POST',{...details,guardianRelation:''})).status,422);
    assert.equal((await send('/api/v1/parent/bind','POST',{...details,guardianRelation:'其他'})).status,422);
    assert.equal((await send('/api/v1/parent/bind','POST',{...details,homeroomTeacherName:'张老师'})).status,404);
    assert.equal((await send('/api/v1/parent/bind','POST',{...details,studentNumber:'8'})).status,404);
    assert.equal((await send('/api/v1/parent/bind','POST',{bindingCode:'ABCDEF0123456789ABCDEF01',guardianConsent:true})).status,422);
    assert.equal((await send('/api/v1/parent/manage/classes/'+klass+'/students/'+student+'/bind-code','POST',{guardianVerified:true})).status,410);
    const bound=await (await send('/api/v1/parent/bind','POST',details)).json();
    assert.match(bound.token,/^[a-f0-9]{64}$/);assert.equal(activeHash,hash(bound.token));
    const session=await (await send('/api/v1/parent/session','GET',null,bound.token)).json();assert.equal(session.student.name,'示例学生');
    assert.equal(session.guardianRelation,'爸爸');
    assert.equal((await send('/api/v1/parent/session/relation','PATCH',{guardianRelation:'错误关系'},bound.token)).status,422);
    assert.equal((await send('/api/v1/parent/session/relation','PATCH',{guardianRelation:'妈妈'},bound.token)).status,200);
    assert.equal((await (await send('/api/v1/parent/session','GET',null,bound.token)).json()).guardianRelation,'妈妈');
    const second=await (await send('/api/v1/parent/bind','POST',{...details,guardianRelation:'祖母'})).json();
    assert.equal((await (await send('/api/v1/parent/session','GET',null,second.token)).json()).guardianRelation,'祖母');
    assert.equal((await (await send('/api/v1/parent/session','GET',null,bound.token)).json()).guardianRelation,'妈妈');
    targeted=false;
    assert.equal((await send('/api/v1/parent/homeworks/'+assignment,'GET',null,bound.token)).status,404);
    targeted=true;
    const firstPage=await (await send('/api/v1/parent/homeworks?day=2026-12-18','GET',null,bound.token)).json();
    assert.equal(firstPage.homeworks.length,20);assert.equal(firstPage.hasMore,true);
    assert.equal(firstPage.homeworks[0].subject_name,'语文');assert.equal(firstPage.homeworks[0].teacher_name,'示例教师');
    assert.equal(listArgs[4],'2026-12-18');
    const history=await (await send('/api/v1/parent/homeworks?page=2&status=pending','GET',null,bound.token)).json();
    assert.equal(history.page,2);assert.equal(history.hasMore,false);
    assert.equal(listArgs[4],null);assert.equal(listArgs[6],20);assert.equal(listArgs[7],true);
    assert.match(queries.find(value=>value.includes('SELECT h.id,h.title,h.instructions')),/ORDER BY h\.assigned_on DESC,h\.created_at DESC,h\.id DESC/);
    assert.equal((await send('/api/v1/parent/homeworks?day=2026-02-30','GET',null,bound.token)).status,422);
    assert.equal((await send('/api/v1/parent/homeworks?page=0','GET',null,bound.token)).status,422);
    assert.equal((await send('/api/v1/parent/homeworks?status=invalid','GET',null,bound.token)).status,422);
    assert.match(queries.find(value=>value.includes('FROM organizations o JOIN organization_grades g')&&value.includes('s.status')),
      /s\.status='active' OR \(s\.status='disabled' AND s\.account_id IS NULL AND s\.password_hash='unprovisioned'\)/);
    assert.equal((await send('/api/v1/parent/homeworks/'+assignment+'/submit','POST',{},bound.token)).status,422);
    assert.equal((await send('/api/v1/parent/manage/homeworks','POST',{classId:klass,title:'测试',subject:'chinese'})).status,403);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('家长撤回已提交照片后收件状态回到待交，其他设备的提交保留',async()=>{
  const token='b'.repeat(64), current='88888888-8888-4888-8888-888888888888';
  const other='99999999-9999-4999-8999-999999999999';
  const photo='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  let status='submitted', revision=2, deleted=false, otherActive=false, dueAt=null, receipt={
    parent_submission_id:current,teacher_submission_id:null,effective_source:'parent',
    effective_photo_ids:[photo],effective_revision:2,effective_submitted_at:'2026-12-19T10:00:00Z',conflict:false};
  const archived=[];
  const db={async query(sql,args=[]){
    if(['BEGIN','COMMIT','ROLLBACK'].includes(sql))return {rows:[]};
    if(sql.includes('FROM parent_devices d JOIN organization_users s'))return {rows:[{
      token_hash:hash(token),student_id:student,organization_id:school,class_id:klass}]};
    if(sql.includes('UPDATE parent_devices SET last_seen_at'))return {rows:[]};
    if(sql.includes('SELECT h.*, (h.parent_upload_enabled'))return {rows:[{
      id:assignment,organization_id:school,class_id:klass,mode:'photo',status:'published',parent_upload_enabled:true,due_at:dueAt}]};
    if(sql.includes('SELECT student_id,exempt_at FROM parent_homework_targets'))return {rows:[{student_id:student,exempt_at:null}]};
    if(sql.includes('SELECT parent_homework_upload_approved FROM organizations'))return {rows:[{parent_homework_upload_approved:true}]};
    if(sql.includes("device_hash=$3 AND status='submitted' FOR UPDATE"))return {rows:status==='submitted'?[{id:current,revision}]:[]};
    if(sql.includes('FROM parent_homework_receipts')&&sql.includes('FOR UPDATE'))return {rows:[{...receipt}]};
    if(sql.includes('DELETE FROM parent_homework_photos WHERE submission_id')){deleted=true;return {rows:[{
      id:photo,mime_type:'image/jpeg',byte_size:123,content_sha256:'c'.repeat(64)}]};}
    if(sql.includes('INSERT INTO parent_homework_archived_photos')){archived.push(args[0]);return {rows:[]};}
    if(sql.includes("SET status='draft',submitted_at=NULL")){status='draft';revision++;return {rows:[]};}
    if(sql.includes('FROM parent_homework_submissions s JOIN parent_homework_photos p'))return {rows:otherActive?[{
      id:other,revision:1,submitted_at:'2026-12-19T11:00:00Z',photo_ids:['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb']}]:[]};
    if(sql.includes('FROM parent_homework_teacher_submissions s JOIN'))return {rows:[]};
    if(sql.includes('UPDATE parent_homework_receipts SET parent_submission_id')){
      receipt={...receipt,parent_submission_id:args[2],teacher_submission_id:args[3],effective_source:args[4],
        effective_photo_ids:JSON.parse(args[5]),effective_revision:args[6],effective_submitted_at:args[7],conflict:args[8]};
      return {rows:[]};
    }
    if(sql.includes('INSERT INTO parent_homework_collection_events'))return {rows:[]};
    return {rows:[]};
  },connect(){return Promise.resolve({query:(...args)=>db.query(...args),release(){}})}};
  const app=express();app.use(express.json());mountParentHomework(app,{db,dataDir:'/tmp/parent-homework-withdraw-test',origin:'https://school.example.org'});
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  const url=`http://127.0.0.1:${server.address().port}/api/v1/parent/homeworks/${assignment}/submission`;
  const send=()=>fetch(url,{method:'DELETE',headers:{Authorization:'Bearer '+token}});
  try{
    assert.equal((await fetch(url,{method:'DELETE'})).status,401);
    dueAt='2020-01-01T00:00:00Z';assert.equal((await send()).status,409);dueAt=null;
    assert.equal((await send()).status,200);
    assert.equal(status,'draft');assert.equal(deleted,true);assert.deepEqual(archived,[photo]);
    assert.equal(receipt.effective_source,null);assert.deepEqual(receipt.effective_photo_ids,[]);
    assert.equal((await send()).status,409);
    status='submitted';otherActive=true;receipt={...receipt,parent_submission_id:current,effective_source:'parent'};
    assert.equal((await send()).status,200);
    assert.equal(receipt.parent_submission_id,other);assert.equal(receipt.effective_source,'parent');
    assert.deepEqual(receipt.effective_photo_ids,['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb']);
    status='submitted';otherActive=false;receipt={...receipt,parent_submission_id:current,
      effective_source:'teacher',teacher_submission_id:'77777777-7777-4777-8777-777777777777',
      effective_photo_ids:['cccccccc-cccc-4ccc-8ccc-cccccccccccc']};
    assert.equal((await send()).status,200);
    assert.equal(receipt.effective_source,'teacher');
    assert.deepEqual(receipt.effective_photo_ids,['cccccccc-cccc-4ccc-8ccc-cccccccccccc']);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('教师发布可选择目标学生，服务端锁定班级名册并拒绝越权名单',async()=>{
  const teacher='44444444-4444-4444-8444-444444444444';
  const second='66666666-6666-4666-8666-666666666666';
  const outsider='77777777-7777-4777-8777-777777777777';
  const assigned=[];let canAssign=true,ownsClass=true,rollbacks=0;
  const db={async query(sql,args=[]){
    if(sql==='BEGIN'||sql==='COMMIT')return {rows:[]};
    if(sql==='ROLLBACK'){rollbacks++;return {rows:[]};}
    if(sql.includes('FROM account_sessions s JOIN login_accounts'))return {rows:[{
      token_hash:'token',account_id:teacher,selected_user_id:teacher,selected_role:'teacher',role:'teacher',
      user_id:teacher,organization_id:school,teacher_subjects:['chinese'],account_status:'active',
      user_status:'active',organization_status:'active',must_change_password:false
    }]};
    if(sql.includes('UPDATE account_sessions SET last_seen_at'))return {rows:[]};
    if(sql.includes("p.key='homework.assign.use'"))return {rows:canAssign?[{allowed:true}]:[]};
    if(sql.includes('SELECT g.name AS grade_name FROM organization_teacher_classes'))return {rows:ownsClass?[{grade_name:'四年级'}]:[]};
    if(sql.includes('SELECT 1 FROM organization_teacher_classes'))return {rows:ownsClass?[{ok:1}]:[],rowCount:ownsClass?1:0};
    if(sql.includes('SELECT id,display_name,student_number FROM organization_users'))return {rows:[
      {id:student,display_name:'学生甲',student_number:'1'},
      {id:second,display_name:'学生乙',student_number:'2'}]};
    if(sql.includes('SELECT id FROM organization_users')&&sql.includes('FOR SHARE'))return {rows:[{id:student},{id:second}]};
    if(sql.includes('INSERT INTO parent_homeworks'))return {rows:[{id:crypto.randomUUID(),class_id:klass,organization_id:school,status:'published'}]};
    if(sql.includes('INSERT INTO parent_homework_targets')){assigned.push([...args[3]]);return {rows:args[3].map(student_id=>({student_id})),rowCount:args[3].length};}
    if(sql.includes('INSERT INTO parent_homework_collection_events'))return {rows:[]};
    return {rows:[]};
  },connect(){return Promise.resolve({query:(...args)=>db.query(...args),release(){}})}};
  const app=express();app.use(express.json());mountParentHomework(app,{db,dataDir:'/tmp/parent-homework-target-test',origin:'https://school.example.org'});
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  const url=`http://127.0.0.1:${server.address().port}`;
  const auth={Authorization:'Bearer '+'a'.repeat(64)};
  const send=(body)=>fetch(url+'/api/v1/parent/manage/homeworks',{method:'POST',headers:{...auth,'Content-Type':'application/json'},body:JSON.stringify({classId:klass,subject:'chinese',title:'合成作业',...body})});
  try{
    const roster=await fetch(url+'/api/v1/parent/manage/classes/'+klass+'/students',{headers:auth});
    assert.equal(roster.status,200);assert.equal((await roster.json()).students.length,2);
    assert.equal((await send({targetStudentIds:[student]})).status,201);
    assert.deepEqual(assigned[0],[student]);
    assert.equal((await send({})).status,201);
    assert.deepEqual(new Set(assigned[1]),new Set([student,second]));
    for(const ids of [[],[student,student],[outsider],['bad-id']]){
      const response=await send({targetStudentIds:ids});assert.ok([409,422].includes(response.status));
    }
    assert.equal(assigned.length,2);assert.ok(rollbacks>=1);
    ownsClass=false;
    assert.equal((await send({targetStudentIds:[student]})).status,403);
    assert.equal((await fetch(url+'/api/v1/parent/manage/classes/'+klass+'/students',{headers:auth})).status,403);
    ownsClass=true;canAssign=false;
    assert.equal((await send({targetStudentIds:[student]})).status,403);
    assert.equal(assigned.length,2);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('收件矩阵按教师班级分页，兼容每日分享日期范围，只返回目标学生轻量状态',async()=>{
  const teacher='44444444-4444-4444-8444-444444444444';
  const oldStudent='66666666-6666-4666-8666-666666666666';
  const secondHomework='77777777-7777-4777-8777-777777777777';
  let owns=true,taskArgs,taskSql,entryArgs;
  const db={async query(sql,args=[]){
    if(sql.includes('FROM account_sessions s JOIN login_accounts'))return {rows:[{
      token_hash:'token',account_id:teacher,selected_user_id:teacher,selected_role:'teacher',role:'teacher',
      user_id:teacher,organization_id:school,teacher_subjects:['chinese'],account_status:'active',
      user_status:'active',organization_status:'active',must_change_password:false
    }]};
    if(sql.includes('UPDATE account_sessions SET last_seen_at'))return {rows:[]};
    if(sql.includes("p.key='homework.assign.use'"))return {rows:[{allowed:true}]};
    if(sql.includes('SELECT 1 FROM organization_teacher_classes'))return {rows:owns?[{ok:1}]:[]};
    if(sql.includes('FROM parent_homeworks h JOIN organization_classes c')){
      taskArgs=args;taskSql=sql;
      return {rows:args[5]===0?[
        {id:assignment,class_id:klass,title:'本周练习',subject_name:'语文',teacher_name:'示例教师',assigned_on:'2026-12-08',due_at:'2026-12-08T08:00:00Z',status:'published'},
        {id:secondHomework,class_id:klass,title:'阅读',subject_name:'数学',teacher_name:'另一教师',assigned_on:'2026-12-07',due_at:null,status:'published'}]:[]};
    }
    if(sql.includes('FROM parent_homework_targets t')){
      entryArgs=args;
      return {rows:[
        {homework_id:assignment,student_id:student,display_name:'学生甲',student_number:'1',exempt_at:null,
          effective_source:'parent',effective_submitted_at:'2026-12-08T09:00:00Z',conflict:true,grading_status:'ready',draft_count:0},
        {homework_id:secondHomework,student_id:oldStudent,display_name:'已转班学生',student_number:'2',exempt_at:null,
          effective_source:null,paper_received_at:'2026-12-07T08:00:00Z',conflict:false,grading_status:null,draft_count:0}
      ]};
    }
    return {rows:[]};
  }};
  const app=express();app.use(express.json());mountParentHomework(app,{db,dataDir:'/tmp/parent-homework-matrix-test',origin:'https://school.example.org'});
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  const url=`http://127.0.0.1:${server.address().port}/api/v1/parent/manage/collection-matrix`;
  const auth={Authorization:'Bearer '+'a'.repeat(64)};
  const send=(queryString,headers=auth)=>fetch(url+queryString,{headers});
  try{
    const params=`?classId=${klass}&from=2026-12-01&to=2026-12-08`;
    assert.equal((await send(params,{})).status,403);
    for(const bad of [`?classId=${klass}&from=2026-02-30&to=2026-12-08`,
      `?classId=${klass}&from=2026-12-09&to=2026-12-08`,`${params}&page=0`])assert.equal((await send(bad)).status,422);
    owns=false;assert.equal((await send(params)).status,403);owns=true;
    const response=await send(params);assert.equal(response.status,200);
    const body=await response.json();assert.equal(body.homeworks.length,2);assert.equal(body.hasMore,false);
    assert.equal(body.homeworks[0].subject_name,'语文');assert.equal(body.homeworks[0].teacher_name,'示例教师');
    assert.equal(body.homeworks[0].target_count,1);assert.equal(body.homeworks[0].submitted_count,1);
    assert.equal(body.homeworks[0].conflict_count,1);assert.equal(body.homeworks[1].paper_received_count,1);
    assert.deepEqual(body.details.map(item=>item.students.map(s=>s.status)),[['late'],['paper_received']]);
    assert.equal(body.details[0].students[0].conflict,true);
    assert.equal(body.details[0].students[0].grading_status,'ready');
    assert.deepEqual(taskArgs.slice(0,4),[school,klass,'2026-12-01','2026-12-08']);
    assert.match(taskSql,/JOIN platform_subjects ps/);assert.match(taskSql,/JOIN organization_users author/);
    assert.match(taskSql,/ORDER BY h\.assigned_on DESC,h\.created_at DESC,h\.id DESC/);
    assert.equal(entryArgs[1],school);assert.deepEqual(new Set(entryArgs[0]),new Set([assignment,secondHomework]));
    const next=await (await send(params+'&page=2')).json();assert.equal(next.homeworks.length,0);
    assert.equal((await send(`?classId=${klass}&from=2026-12-01`)).status,422);
    assert.equal((await send(`?classId=${klass}&status=invalid`)).status,422);
    const history=await (await send(`?classId=${klass}&status=pending`)).json();
    assert.equal(history.homeworks.length,2);assert.deepEqual(taskArgs.slice(0,4),[school,klass,null,null]);
    assert.equal(taskArgs[6],true);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
