import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import express from 'express';
import sharp from 'sharp';
import {PGlite} from '@electric-sql/pglite';
import {workspaceSql} from '../src/schema-control.js';
import {mountParentHomework} from '../src/parent-homework.js';
import {mountStudentEvidence} from '../src/student-evidence.js';
import {mountSchoolManagement} from '../src/school-management.js';
import {mountStudentProfiles} from '../src/student-profiles.js';
import {mountStudentPractice} from '../src/student-practice.js';

const school='11111111-1111-4111-8111-111111111111';
const current='22222222-2222-4222-8222-222222222222';
const old='33333333-3333-4333-8333-333333333333';
const student='44444444-4444-4444-8444-444444444444';
const teacher='55555555-5555-4555-8555-555555555555';
const grade='66666666-6666-4666-8666-666666666666';
const currentHomework='77777777-7777-4777-8777-777777777777';
const oldHomework='88888888-8888-4888-8888-888888888888';
const batch='99999999-9999-4999-8999-999999999999';
const composition='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const compositionPhoto='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const timedBatch='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const timedGroup='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const timedPhoto='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const talk='ffffffff-ffff-4fff-8fff-ffffffffffff';
const unreviewedComposition='12345678-1234-4234-8234-123456789ac2';
const parentTeacherSubmission='12345678-1234-4234-8234-123456789ac3';
const parentRun='12345678-1234-4234-8234-123456789ac4';
const parentClassHomework='12345678-1234-4234-8234-123456789ac5';
const parentPage='12345678-1234-4234-8234-123456789ac6';
const schemaName='workspace';
const schoolAdmin='12345678-1234-4234-8234-123456789abc';
const otherSchool='12345678-1234-4234-8234-123456789abd';
const otherGrade='12345678-1234-4234-8234-123456789abe';
const otherClass='12345678-1234-4234-8234-123456789abf';
const workerLease='12345678-1234-4234-8234-123456789ac0';
const workerKey='12345678-1234-4234-8234-123456789ac1';
const secondStudent='12345678-1234-4234-8234-123456789ad0';
const secondComposition='12345678-1234-4234-8234-123456789ad1';
const secondCompositionPhoto='12345678-1234-4234-8234-123456789ad2';
const secondTimed='12345678-1234-4234-8234-123456789ad3';
const secondTimedPhoto='12345678-1234-4234-8234-123456789ad4';
const roleStudent='12345678-1234-4234-8234-123456789ad5';
const platformAccount='12345678-1234-4234-8234-123456789ad6';

test('显式迁移为已有学校补齐新权限且保留人工禁用',async()=>{
  const pg=new PGlite();
  try{
    const full=await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)),'../src/schema.sql'),'utf8');
    await pg.exec(full);
    await pg.query(`INSERT INTO organizations(id,code,name,kind)
      VALUES($1,'existing-school','已有学校','school')`,[school]);
    await pg.query(`INSERT INTO organization_role_permissions(organization_id,role,permission_key,allowed)
      VALUES($1,'teacher','student.profile.use',false)`,[school]);
    await pg.exec(full);
    const {rows}=await pg.query(`SELECT permission_key,allowed FROM organization_role_permissions
      WHERE organization_id=$1 AND role='teacher'
        AND permission_key IN ('student.profile.use','student.practice.use')
      ORDER BY permission_key`,[school]);
    assert.deepEqual(rows,[
      {permission_key:'student.practice.use',allowed:true},
      {permission_key:'student.profile.use',allowed:false}
    ]);
  }finally{await pg.close();}
});

test('嵌入式 PostgreSQL 执行收件矩阵和跨班证据授权查询',async()=>{
  const pg=new PGlite(),dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'wswy-sql-test-'));
  let server;
  try{
    const full=await fs.readFile(path.join(path.dirname(fileURLToPath(import.meta.url)),'../src/schema.sql'),'utf8');
    await pg.exec(full);
    await pg.exec(workspaceSql);
    await pg.exec(`SET wswy.classes='${old}'`);
    await pg.exec('SET search_path TO public');
    const q=(sql,args=[])=>pg.query(sql,args);
    const workerDir=path.join(path.dirname(fileURLToPath(import.meta.url)),'../../worker');
    const promptHashes={};
    for(const [key,file] of [['student_profile','student-profile-v1'],['student_practice','student-practice-v1']]){
      const prompt=await fs.readFile(path.join(workerDir,'prompts',file+'.txt'),'utf8');
      const contract=JSON.parse(await fs.readFile(path.join(workerDir,file+'.schema.json'),'utf8'));
      promptHashes[key]=crypto.createHash('sha256').update(prompt).digest('hex');
      await q(`INSERT INTO ai_prompt_versions
        (id,task_key,version,title,prompt_text,sha256,output_contract)
        VALUES($1,$2,1,$3,$4,$5,$6::jsonb)`,
        [crypto.randomUUID(),key,key,prompt,promptHashes[key],JSON.stringify(contract)]);
    }
    await q(`CREATE TABLE grading_schema_versions(scope text PRIMARY KEY,sha256 char(64) NOT NULL)`);
    await q(`INSERT INTO grading_schema_versions(scope,sha256) VALUES($1,$2)`,['workspace','0'.repeat(64)]);
    await q(`INSERT INTO organizations(id,code,name,kind) VALUES($1,'sample-school','合成学校','school')`,[school]);
    await q(`INSERT INTO organization_grades(id,organization_id,name) VALUES($1,$2,'四年级')`,[grade,school]);
    await q(`INSERT INTO organization_classes(id,organization_id,grade_id,name) VALUES
      ($1,$3,$4,'现班'),($2,$3,$4,'旧班')`,[current,old,school,grade]);
    await q(`INSERT INTO organizations(id,code,name,kind) VALUES($1,'other-school','其他学校','school')`,[otherSchool]);
    await q(`INSERT INTO organization_grades(id,organization_id,name) VALUES($1,$2,'四年级')`,[otherGrade,otherSchool]);
    await q(`INSERT INTO organization_classes(id,organization_id,grade_id,name) VALUES($1,$2,$3,'外校班级')`,[otherClass,otherSchool,otherGrade]);
    await q(`INSERT INTO organization_users(id,organization_id,login_name,display_name,role,password_hash)
      VALUES($1,$2,'schooladmin','合成管理员','school_admin','synthetic')`,[schoolAdmin,school]);
    await q(`INSERT INTO login_accounts(id,phone,password_hash,must_change_password)
      VALUES($1,'13800000000','synthetic',false)`,[teacher]);
    await q(`INSERT INTO organization_users(id,organization_id,login_name,display_name,role,password_hash,account_id,teacher_subjects)
      VALUES($1,$2,'teacher01','合成教师','teacher','synthetic',$1,ARRAY['chinese'])`,[teacher,school]);
    await q(`INSERT INTO organization_users(id,organization_id,class_id,login_name,display_name,role,student_number,password_hash,status)
      VALUES($1,$2,$3,'student01','合成学生','student',8,'unprovisioned','disabled')`,[student,school,current]);
    await q(`INSERT INTO organization_teacher_classes(organization_id,teacher_id,class_id)
      VALUES($1,$2,$3)`,[school,teacher,current]);
    await q(`INSERT INTO worker_school_leases(id,organization_id,class_id,worker_key,expires_at)
      VALUES($1,$2,$3,$4,now()+interval '1 hour')`,[workerLease,school,current,workerKey]);
    await q(`INSERT INTO organization_role_permissions(organization_id,role,permission_key,allowed)
      SELECT $1,'teacher',key,true FROM organization_permissions
      WHERE key IN ('homework.assign.use','grading.use','timed_homework.use','talks.use','student.profile.use','student.practice.use')`,[school]);
    const token='a'.repeat(64),tokenHash=crypto.createHash('sha256').update(token).digest('hex');
    await q(`INSERT INTO account_sessions(token_hash,account_id,selected_user_id,selected_role,client_type,login_ip)
      VALUES($1,$2,$2,'teacher','mini','127.0.0.1')`,[tokenHash,teacher]);
    await q(`INSERT INTO parent_homeworks(id,organization_id,class_id,teacher_id,subject_code,title,mode,assigned_on)
      VALUES($1,$3,$4,$5,'chinese','当天练习','photo','2026-12-08'),
      ($2,$3,$6,$5,'chinese','旧班作业','photo','2026-10-01')`,[currentHomework,oldHomework,school,current,teacher,old]);
    await q(`INSERT INTO parent_homework_targets(homework_id,student_id,organization_id)
      VALUES($1,$3,$4),($2,$3,$4)`,[currentHomework,oldHomework,student,school]);
    await q(`INSERT INTO parent_homework_receipts(homework_id,student_id,organization_id,paper_received_at)
      VALUES($1,$2,$3,now())`,[currentHomework,student,school]);
    await q(`INSERT INTO parent_homework_teacher_submissions
      (id,homework_id,student_id,organization_id,teacher_id,status,revision,submitted_at)
      VALUES($1,$2,$3,$4,$5,'submitted',0,'2026-10-02')`,
      [parentTeacherSubmission,oldHomework,student,school,teacher]);
    await q(`INSERT INTO parent_homework_receipts
      (homework_id,student_id,organization_id,teacher_submission_id,effective_source,effective_revision,effective_submitted_at)
      VALUES($1,$2,$3,$4,'teacher',0,'2026-10-02')`,
      [oldHomework,student,school,parentTeacherSubmission]);
    await q(`INSERT INTO parent_homework_grading_runs
      (id,homework_id,student_id,source,source_submission_id,source_revision,class_homework_id,status)
      VALUES($1,$2,$3,'teacher',$4,0,$5,'ready')`,
      [parentRun,oldHomework,student,parentTeacherSubmission,parentClassHomework]);
    const imageDir=path.join(dataDir,'class-images',old);
    await fs.mkdir(imageDir,{recursive:true});
    const compositionFile=path.join(imageDir,`composition-${compositionPhoto}.jpg`);
    const englishBatch=crypto.randomUUID(),englishGroup=crypto.randomUUID(),englishPhoto=crypto.randomUUID();
    const timedFile=path.join(imageDir,`timed-${timedPhoto}.jpg`);
    await fs.writeFile(compositionFile,'synthetic composition bytes');
    await fs.writeFile(timedFile,'synthetic timed bytes');
    await q(`SET search_path TO "${schemaName}",public`);
    await q(`INSERT INTO homeworks(id,title,subject) VALUES($1,'旧班作业批改','语文')`,[parentClassHomework]);
    await q(`INSERT INTO pages(id,homework_id,image_file,width,height,status,overall_comment)
      VALUES($1,$2,$3,100,100,'graded','合成批改建议')`,
      [parentPage,parentClassHomework,path.join(imageDir,'synthetic-parent.jpg')]);
    await q(`INSERT INTO composition_batches(id,grade_level,class_name) VALUES($1,'四年级','旧班')`,[batch]);
    await q(`INSERT INTO composition_photos(id,batch_id,slot_no,source_fingerprint,image_file,image_format)
      VALUES($1,$2,1,$3,$4,'jpeg')`,[compositionPhoto,batch,'a'.repeat(40),compositionFile]);
    await q(`INSERT INTO compositions(id,batch_id,title,student_id,identity_status,completion,source_photo_numbers,status,review_source,reviewed_at,teacher_score)
      VALUES($1,$2,'旧班作文',$3,'matched','complete',ARRAY[1],'reviewed','teacher','2026-10-02',
        '{"total":30}'::jsonb)`,[composition,batch,student]);
    await q(`INSERT INTO compositions(id,batch_id,title,student_id,identity_status,completion,source_photo_numbers,status,overall_comment,created_at)
      VALUES($1,$2,'未人工审定作文',$3,'matched','complete',ARRAY[1],'done','系统待核建议','2026-10-02')`,
      [unreviewedComposition,batch,student]);
    await q(`INSERT INTO composition_group_photos(composition_id,photo_id,page_order) VALUES($1,$2,1)`,[composition,compositionPhoto]);
    await q(`INSERT INTO timed_homework_batches(id,created_by,manifest,status) VALUES($1,$2,'[]'::jsonb,'ready')`,[timedBatch,teacher]);
    await q(`INSERT INTO timed_homework_groups(id,batch_id,group_no,status,student_id,identity_decision,review_source,reviewed_at,final_score,paper_title)
      VALUES($1,$2,1,'reviewed',$3,'{"studentId":"matched"}'::jsonb,'teacher','2026-10-03',82,'旧班测试')`,[timedGroup,timedBatch,student]);
    await q(`INSERT INTO timed_homework_photos(id,batch_id,group_id,file_name,group_no,sequence_no,image_file,mime_type,sha256,byte_size)
      VALUES($1,$2,$3,'synthetic.jpg',1,1,$4,'image/jpeg',$5,24)`,[timedPhoto,timedBatch,timedGroup,timedFile,'b'.repeat(64)]);
    await q(`INSERT INTO timed_homework_batches(id,created_by,manifest,status,subject_code) VALUES($1,$2,'[]','ready','english')`,[englishBatch,teacher]);
    await q(`INSERT INTO timed_homework_groups(id,batch_id,group_no,status,student_id,identity_decision,review_source,reviewed_at,final_score)
      VALUES($1,$2,1,'reviewed',$3,'{}','teacher','2026-10-03',97)`,[englishGroup,englishBatch,student]);
    await q(`INSERT INTO timed_homework_photos(id,batch_id,group_id,file_name,group_no,sequence_no,image_file,mime_type,sha256,byte_size)
      VALUES($1,$2,$3,'synthetic.jpg',1,1,$4,'image/jpeg',$5,24)`,[englishPhoto,englishBatch,englishGroup,timedFile,'c'.repeat(64)]);
    await q(`INSERT INTO teacher_talk_records(id,student_id,created_by,occurred_on,content)
      VALUES($1,$2,$3,'2026-10-04','合成谈话全文')`,[talk,student,teacher]);
    await q('SET search_path TO public');
    const db={query:async(sql,args=[])=>{await pg.exec('SET search_path TO public');return pg.query(sql,args);},
      connect:async()=>({query:(sql,args=[])=>sql.startsWith('BEGIN READ ONLY;')?pg.exec(sql):pg.query(sql,args),release:()=>{}})};
    const classDb={query:async(sql,args=[])=>{await pg.exec(`SET search_path TO "${schemaName}",public`);return pg.query(sql,args);}};
    const app=express();app.use(express.json());
    app.use((req,res,next)=>{if(req.headers.authorization==='SchoolAdmin')req.organizationUser={organization_id:school,user_id:schoolAdmin,role:'school_admin'};next();});
    const need=(permission,handler)=>(req,res,next)=>req.organizationUser?handler(req,res,next):res.status(403).json({error:'无权限'});
    mountSchoolManagement(app,{db,need});
    mountParentHomework(app,{db,dataDir,origin:'https://school.example.org'});
    mountStudentEvidence(app,{db,dataDir,getWorkspace:async()=>({classDb})});
    mountStudentProfiles(app,{db,getWorkspace:async()=>({classDb}),
      isWorker:req=>req.headers.authorization==='Worker'});
    mountStudentPractice(app,{db,isWorker:req=>req.headers.authorization==='Worker'});
    server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
    const base=`http://127.0.0.1:${server.address().port}/api/v1`;
    const headers={Authorization:'Bearer '+token};
    const schoolHeaders={Authorization:'SchoolAdmin','Content-Type':'application/json'};
    const settings=await fetch(`${base}/identity/manage/student-profile-settings`,{headers:schoolHeaders});
    assert.equal(settings.status,200);
    assert.equal((await settings.json()).classes.find(x=>x.id===current).enabled,false);
    assert.equal((await fetch(`${base}/identity/manage/student-profile-settings/${current}`,{
      method:'PATCH',headers:schoolHeaders,body:JSON.stringify({enabled:true})})).status,422);
    assert.equal((await fetch(`${base}/identity/manage/student-profile-settings/${otherClass}`,{
      method:'PATCH',headers:schoolHeaders,body:JSON.stringify({enabled:true,schoolReviewed:true})})).status,403);
    assert.equal((await fetch(`${base}/identity/manage/student-profile-settings/${current}`,{
      method:'PATCH',headers:schoolHeaders,body:JSON.stringify({enabled:true,schoolReviewed:true})})).status,200);
    assert.equal((await fetch(`${base}/identity/manage/student-profile-settings/${current}`,{
      method:'PATCH',headers:schoolHeaders,body:JSON.stringify({enabled:false})})).status,200);
    const profileHeaders={...headers,'Content-Type':'application/json'};
    const workerHeaders={Authorization:'Worker','X-Worker-Lease':workerLease,'X-Worker-Key':workerKey,
      'Content-Type':'application/json'};
    const refs=[{kind:'composition',sourceClassId:old,recordId:composition},
      {kind:'timed',sourceClassId:old,recordId:timedGroup}];
    const keys=refs.map(ref=>`${ref.kind}:${ref.sourceClassId}:${ref.recordId}`);
    const body={evidence:refs,claims:[{category:'repeated',text:'合成证据中的待核练习问题',evidenceKeys:keys}]};
    const parentDraft=await fetch(`${base}/student-profiles/${student}/drafts`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({
        evidence:[{kind:'parent',sourceClassId:old,recordId:oldHomework},refs[1]],
        claims:[],caveats:['只保存待核来源']})});
    assert.equal(parentDraft.status,403);
    assert.equal((await fetch(`${base}/student-profiles/${student}/drafts`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify(body)})).status,403);
    await fetch(`${base}/identity/manage/student-profile-settings/${current}`,{
      method:'PATCH',headers:schoolHeaders,body:JSON.stringify({enabled:true,schoolReviewed:true})});
    const forgedAuthCookie={Cookie:`wswy_session=${token}`,Authorization:'junk',
      Origin:'https://other.example','Content-Type':'application/json'};
    assert.equal((await fetch(`${base}/student-profiles/${student}/drafts`,{
      method:'POST',headers:forgedAuthCookie,body:JSON.stringify(body)})).status,403);
    const parentDraftAfter=await fetch(`${base}/student-profiles/${student}/drafts`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({
        evidence:[{kind:'parent',sourceClassId:old,recordId:oldHomework},refs[1]],
        claims:[],caveats:['只保存待核来源']})});
    assert.equal(parentDraftAfter.status,201);
    const generation=await fetch(`${base}/student-profiles/${student}/generate`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({evidence:[
        {kind:'composition',sourceClassId:old,recordId:unreviewedComposition},refs[1]]})});
    assert.equal(generation.status,202);
    const jobId=(await generation.json()).jobId;
    assert.equal((await fetch(`${base}/worker/student-profile-jobs/next?classId=${current}`,{
      headers:{Authorization:'Worker'}})).status,403);
    const next=await fetch(`${base}/worker/student-profile-jobs/next?classId=${current}`,{headers:workerHeaders});
    assert.equal(next.status,200);
    const claimed=(await next.json()).job;
    assert.equal(claimed.id,jobId);
    assert.equal(claimed.evidence[0].reviewSource,null);
    const aiKeys=claimed.evidence.map(ref=>`${ref.kind}:${ref.sourceClassId}:${ref.recordId}`);
    assert.equal((await fetch(`${base}/worker/student-profile-jobs/${jobId}/result`,{
      method:'POST',headers:workerHeaders,body:JSON.stringify({
        claims:[{category:'repeated',text:'未经审定的确定结论',evidenceKeys:aiKeys}],
        caveats:['待核'],modelId:'synthetic-model',promptHash:promptHashes.student_profile})})).status,422);
    const aiResult=await fetch(`${base}/worker/student-profile-jobs/${jobId}/result`,{
      method:'POST',headers:workerHeaders,body:JSON.stringify({
        claims:[{category:'insufficient',text:'包含未审定内容，需教师核对',evidenceKeys:aiKeys}],
        caveats:['未人工审定的结果仅是待核线索'],modelId:'synthetic-model',
        promptHash:promptHashes.student_profile})});
    assert.equal(aiResult.status,200);
    const aiDraftId=(await aiResult.json()).draftVersionId;
    assert.equal((await fetch(`${base}/student-profiles/${student}/jobs/${jobId}`,{headers})).status,200);
    const draftResponse=await fetch(`${base}/student-profiles/${student}/drafts`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify(body)});
    assert.equal(draftResponse.status,201);
    const draft=(await draftResponse.json()).version;
    assert.equal(draft.status,'draft');
    assert.equal(draft.evidence.length,2);
    await q('SET search_path TO public');
    const historical=JSON.stringify(draft.evidence.map(r=>r.kind==='timed'?{...r,recordId:englishGroup}:r));
    await q('UPDATE student_profile_versions SET evidence_snapshot=$2 WHERE id=$1',[draft.id,historical]);
    const guarded=await (await fetch(`${base}/student-profiles/${student}`,{headers})).json();
    assert.ok(guarded.excludedCount>=1);
    assert.ok(!guarded.versions.some(v=>v.id===draft.id));
    assert.ok(!JSON.stringify(guarded).includes(englishGroup));
    await q('SET search_path TO public');
    await q('UPDATE student_profile_versions SET evidence_snapshot=$2 WHERE id=$1',[draft.id,JSON.stringify(draft.evidence)]);
    assert.equal((await fetch(`${base}/student-profiles/${student}`,{headers})).status,200);
    assert.equal((await fetch(`${base}/student-profiles/${student}/versions/${draft.id}/publish`,{
      method:'POST',headers:profileHeaders,body:'{}'})).status,422);
    await q(`SET search_path TO "${schemaName}",public`);
    await q(`UPDATE timed_homework_groups SET score_basis='更正后依据' WHERE id=$1`,[timedGroup]);
    await q('SET search_path TO public');
    assert.equal((await fetch(`${base}/student-profiles/${student}/versions/${draft.id}/publish`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({teacherChecked:true})})).status,409);
    await q(`SET search_path TO "${schemaName}",public`);
    await q(`UPDATE timed_homework_groups SET score_basis=NULL WHERE id=$1`,[timedGroup]);
    await q('SET search_path TO public');
    assert.equal((await fetch(`${base}/student-profiles/${student}/versions/${draft.id}/publish`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({teacherChecked:true})})).status,200);
    await q(`INSERT INTO student_profile_versions
      (id,organization_id,student_id,class_id,status,created_by,created_at)
      SELECT md5('extra-profile-'||g)::uuid,$1,$2,$3,'draft',$4,now()+(g||' seconds')::interval
      FROM generate_series(1,60) g`,[school,student,current,teacher]);
    const manyVersions=await fetch(`${base}/student-profiles/${student}`,{headers});
    assert.equal(manyVersions.status,200);
    const visibleVersions=(await manyVersions.json()).versions;
    assert.equal(visibleVersions.length,50);
    assert.ok(visibleVersions.some(version=>version.id===draft.id&&version.status==='published'));
    const practiceSettings=await fetch(`${base}/identity/manage/student-practice-settings`,{headers:schoolHeaders});
    assert.equal(practiceSettings.status,200);
    assert.equal((await practiceSettings.json()).classes.find(x=>x.id===current).enabled,false);
    assert.equal((await fetch(`${base}/student-practice/classes/${current}/resources`,{headers})).status,200);
    assert.equal((await fetch(`${base}/student-practice/classes/${current}/resources`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({
        title:'教师原创练习',sourceText:'读短文并概括主要内容。',answerKey:'写出事件与结果。',
        teacherOriginalConfirmed:true})})).status,403);
    assert.equal((await fetch(`${base}/identity/manage/student-practice-settings/${otherClass}`,{
      method:'PATCH',headers:schoolHeaders,body:JSON.stringify({enabled:true,schoolReviewed:true})})).status,403);
    assert.equal((await fetch(`${base}/identity/manage/student-practice-settings/${current}`,{
      method:'PATCH',headers:schoolHeaders,body:JSON.stringify({enabled:true})})).status,422);
    assert.equal((await fetch(`${base}/identity/manage/student-practice-settings/${current}`,{
      method:'PATCH',headers:schoolHeaders,body:JSON.stringify({enabled:true,schoolReviewed:true})})).status,200);
    assert.equal((await fetch(`${base}/student-practice/classes/${current}/resources`,{
      method:'POST',headers:forgedAuthCookie,body:JSON.stringify({title:'伪造',sourceText:'题目',
        answerKey:'答案',teacherOriginalConfirmed:true})})).status,403);
    const resourceResponse=await fetch(`${base}/student-practice/classes/${current}/resources`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({
        title:'教师原创练习',sourceText:'读短文并概括主要内容。',answerKey:'写出事件与结果。',
        teacherOriginalConfirmed:true})});
    assert.equal(resourceResponse.status,201);
    const resourceId=(await resourceResponse.json()).resourceId;
    const practiceJobResponse=await fetch(`${base}/student-practice/${student}/generate`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({profileVersionId:draft.id,resourceId})});
    assert.equal(practiceJobResponse.status,202);
    const practiceJobId=(await practiceJobResponse.json()).jobId;
    assert.equal((await fetch(`${base}/worker/student-practice-jobs/next?classId=${current}`,{
      headers:{Authorization:'Worker'}})).status,403);
    const practiceNext=await fetch(`${base}/worker/student-practice-jobs/next?classId=${current}`,{headers:workerHeaders});
    assert.equal(practiceNext.status,200);
    assert.equal((await practiceNext.json()).job.id,practiceJobId);
    const proposal={difficulty:'基础',rationale:'针对合成薄弱点安排阅读练习',
      items:[{question:'概括短文中的事件与结果。',answer:'写出事件与结果。',
        rubric:'事件和结果各 1 分。',sourceExcerpt:'概括主要内容',focusClaimIndex:0}],
      modelId:'synthetic-model',promptHash:promptHashes.student_practice};
    assert.equal((await fetch(`${base}/worker/student-practice-jobs/${practiceJobId}/result`,{
      method:'POST',headers:workerHeaders,body:JSON.stringify({...proposal,
        items:[{...proposal.items[0],sourceExcerpt:'不存在的来源'}]})})).status,422);
    const practiceResult=await fetch(`${base}/worker/student-practice-jobs/${practiceJobId}/result`,{
      method:'POST',headers:workerHeaders,body:JSON.stringify(proposal)});
    assert.equal(practiceResult.status,200);
    const practiceVersionId=(await practiceResult.json()).draftVersionId;
    assert.equal((await fetch(`${base}/student-practice/${student}/versions/${practiceVersionId}/approve`,{
      method:'POST',headers:profileHeaders,body:'{}'})).status,422);
    assert.equal((await fetch(`${base}/student-practice/${student}/versions/${practiceVersionId}/approve`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({teacherChecked:true})})).status,200);
    const publishedPractice=await fetch(`${base}/student-practice/${student}/versions/${practiceVersionId}/publish`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({assignedOn:'2026-12-08',title:'合成逐人练习'})});
    assert.equal(publishedPractice.status,201);
    const publishedPracticeHomework=(await publishedPractice.json()).homeworkId;
    const target=(await q(`SELECT t.student_id,h.instructions FROM parent_homework_targets t
      JOIN parent_homeworks h ON h.id=t.homework_id WHERE h.id=$1`,[publishedPracticeHomework])).rows;
    assert.equal(target.length,1);
    assert.equal(target[0].student_id,student);
    assert.ok(!target[0].instructions.includes(proposal.items[0].answer));
    assert.equal((await fetch(`${base}/student-practice/${student}/versions/${practiceVersionId}/publish`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({assignedOn:'2026-12-08'})})).status,409);
    const followupUrl=`${base}/student-practice/${student}/versions/${practiceVersionId}/followup/0`;
    const beforeResponse=await fetch(followupUrl,{headers});
    assert.equal(beforeResponse.status,200);
    assert.equal((await beforeResponse.json()).hasNewWork,false);
    assert.equal((await fetch(followupUrl,{headers:schoolHeaders})).status,403);
    assert.equal((await fetch(followupUrl)).status,403);
    assert.equal((await fetch(`${base}/student-practice/classes/${otherClass}/approved`,{headers})).status,403);
    await q(`INSERT INTO login_accounts(id,phone,password_hash,must_change_password,is_platform_admin)
      VALUES($1,'13800000001','synthetic',false,false),
        ($2,'13800000002','synthetic',false,true),
        ($3,'13800000003','synthetic',false,false)`,
      [roleStudent,platformAccount,schoolAdmin]);
    await q(`INSERT INTO organization_users(id,organization_id,class_id,login_name,display_name,role,
      student_number,password_hash,account_id,status)
      VALUES($1,$2,$3,'role-student','合成学生身份','student',10,'synthetic',$1,'active')`,
      [roleStudent,school,current]);
    await q(`UPDATE organization_users SET account_id=$2 WHERE id=$1`,[schoolAdmin,schoolAdmin]);
    const roleTokens=[['b'.repeat(64),roleStudent,roleStudent,'student'],
      ['c'.repeat(64),platformAccount,null,'platform_admin'],
      ['d'.repeat(64),schoolAdmin,schoolAdmin,'school_admin']];
    for(const [raw,accountId,userId,role] of roleTokens){
      await q(`INSERT INTO account_sessions(token_hash,account_id,selected_user_id,selected_role,client_type,login_ip)
        VALUES($1,$2,$3,$4,'mini','127.0.0.1')`,
        [crypto.createHash('sha256').update(raw).digest('hex'),accountId,userId,role]);
      const roleHeaders={Authorization:'Bearer '+raw};
      assert.equal((await fetch(`${base}/student-evidence/${student}`,{headers:roleHeaders})).status,403);
      assert.equal((await fetch(`${base}/student-profiles/${student}`,{headers:roleHeaders})).status,403);
      assert.equal((await fetch(`${base}/student-practice/${student}`,{headers:roleHeaders})).status,403);
      assert.equal((await fetch(followupUrl,{headers:roleHeaders})).status,403);
    }
    const reviewInput={teacherCheckedNewWork:true,comparable:false,comparisonReason:'尚缺可比作答',
      newObservation:'纸本尚未收到',judgement:'insufficient',uncertainty:'缺少新作答',nextStep:'等待纸本'};
    assert.equal((await fetch(followupUrl,{method:'POST',headers:profileHeaders,
      body:JSON.stringify(reviewInput)})).status,409);
    assert.equal((await fetch(`${base}/parent/manage/homeworks/${publishedPracticeHomework}/students/${student}/paper`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({received:true})})).status,200);
    assert.equal((await fetch(followupUrl,{method:'POST',headers:profileHeaders,
      body:JSON.stringify({...reviewInput,judgement:'improved'})})).status,422);
    const reviewResult=await fetch(followupUrl,{method:'POST',headers:profileHeaders,
      body:JSON.stringify({...reviewInput,newObservation:'教师已逐题看过纸本，作答尚不完整',
        nextStep:'另用同技能题复核'})});
    assert.equal(reviewResult.status,200);
    const followup=await (await fetch(followupUrl,{headers})).json();
    assert.equal(followup.review.judgement,'insufficient');
    assert.equal(followup.review.stale,false);
    assert.equal(followup.oldClaim.category,'repeated');
    assert.equal(followup.oldEvidence.length,2);
    await q(`UPDATE parent_homework_receipts SET paper_received_at=paper_received_at+interval '1 second'
      WHERE homework_id=$1 AND student_id=$2`,[publishedPracticeHomework,student]);
    assert.equal((await (await fetch(followupUrl,{headers})).json()).review.stale,true);
    assert.equal((await fetch(`${base}/identity/manage/student-practice-settings/${current}`,{
      method:'PATCH',headers:schoolHeaders,body:JSON.stringify({enabled:false})})).status,200);
    assert.equal((await fetch(followupUrl,{method:'POST',headers:profileHeaders,
      body:JSON.stringify(reviewInput)})).status,403);
    assert.equal((await fetch(followupUrl+'/retract',{method:'POST',headers:profileHeaders,
      body:'{}'})).status,200);
    assert.equal((await fetch(`${base}/identity/manage/student-practice-settings/${current}`,{
      method:'PATCH',headers:schoolHeaders,body:JSON.stringify({enabled:true,schoolReviewed:true})})).status,200);
    const followupAudit=await q(`SELECT action FROM student_practice_followup_events ORDER BY created_at`);
    assert.deepEqual(followupAudit.rows.map(x=>x.action),['review_saved','review_retracted']);
    const secondJob=await fetch(`${base}/student-practice/${student}/generate`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({profileVersionId:draft.id,resourceId})});
    assert.equal(secondJob.status,202);
    const secondJobId=(await secondJob.json()).jobId;
    assert.equal((await fetch(`${base}/worker/student-practice-jobs/next?classId=${current}`,{
      headers:workerHeaders})).status,200);
    const secondResult=await fetch(`${base}/worker/student-practice-jobs/${secondJobId}/result`,{
      method:'POST',headers:workerHeaders,body:JSON.stringify({...proposal,
        items:[{...proposal.items[0],question:'再概括一段文字中的事件和结果。'}]})});
    assert.equal(secondResult.status,200);
    const secondVersionId=(await secondResult.json()).draftVersionId;
    assert.equal((await fetch(`${base}/student-practice/${student}/versions/${secondVersionId}/approve`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({teacherChecked:true})})).status,200);
    const approved=await (await fetch(`${base}/student-practice/classes/${current}/approved`,{headers})).json();
    assert.ok(approved.versions.some(item=>item.id===secondVersionId));
    assert.equal((await fetch(`${base}/student-practice/classes/${current}/publish-batch`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({assignedOn:'2026-12-08',
        versions:[secondVersionId,secondVersionId]})})).status,422);
    const batchResult=await fetch(`${base}/student-practice/classes/${current}/publish-batch`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({assignedOn:'2026-12-08',versions:[secondVersionId]})});
    assert.equal(batchResult.status,201);
    const batchBody=await batchResult.json();
    assert.equal(batchBody.released.length,1);
    const batchHomework=batchBody.released[0].homeworkId;
    const practicePhoto=await sharp({create:{width:4,height:4,channels:3,background:'white'}}).png().toBuffer();
    const form=new FormData();form.append('photo',new Blob([practicePhoto],{type:'image/png'}),'work.png');
    const uploadResponse=await fetch(`${base}/parent/manage/homeworks/${batchHomework}/students/${student}/photos`,{
      method:'POST',headers,body:form});
    assert.equal(uploadResponse.status,201);
    assert.equal((await fetch(`${base}/parent/manage/homeworks/${batchHomework}/students/${student}/submit`,{
      method:'POST',headers:profileHeaders,body:'{}'})).status,200);
    const photoFollowup=await (await fetch(`${base}/student-practice/${student}/versions/${secondVersionId}/followup/0`,
      {headers})).json();
    assert.equal(photoFollowup.newPhotos.length,1);
    const original=await fetch(`http://127.0.0.1:${server.address().port}`+photoFollowup.newPhotos[0].url
      .replace('/grading-api',''),{headers});
    assert.equal(original.status,200);
    assert.deepEqual(Buffer.from(await original.arrayBuffer()),practicePhoto);
    assert.equal((await fetch(`${base}/student-practice/classes/${current}/publish-batch`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({assignedOn:'2026-12-08',
        versions:[secondVersionId]})})).status,409);
    await q(`INSERT INTO organization_users(id,organization_id,class_id,login_name,display_name,role,student_number,password_hash,status)
      VALUES($1,$2,$3,'student02','另一名合成学生','student',9,'unprovisioned','disabled')`,
      [secondStudent,school,current]);
    const secondImageDir=path.join(dataDir,'class-images',old);
    const secondCompositionFile=path.join(secondImageDir,`composition-${secondCompositionPhoto}.jpg`);
    const secondTimedFile=path.join(secondImageDir,`timed-${secondTimedPhoto}.jpg`);
    await fs.writeFile(secondCompositionFile,'second composition synthetic bytes');
    await fs.writeFile(secondTimedFile,'second timed synthetic bytes');
    await q(`SET search_path TO "${schemaName}",public`);
    await q(`INSERT INTO composition_photos(id,batch_id,slot_no,source_fingerprint,image_file,image_format)
      VALUES($1,$2,2,$3,$4,'jpeg')`,[secondCompositionPhoto,batch,'c'.repeat(40),secondCompositionFile]);
    await q(`INSERT INTO compositions(id,batch_id,title,student_id,identity_status,completion,source_photo_numbers,
      status,review_source,reviewed_at,teacher_score,teacher_comment)
      VALUES($1,$2,'另一名学生作文',$3,'matched','complete',ARRAY[2],'reviewed','teacher',
        '2026-10-02','{"total":27}'::jsonb,'表达清楚')`,[secondComposition,batch,secondStudent]);
    await q(`INSERT INTO composition_group_photos(composition_id,photo_id,page_order)
      VALUES($1,$2,1)`,[secondComposition,secondCompositionPhoto]);
    await q(`INSERT INTO timed_homework_groups(id,batch_id,group_no,status,student_id,identity_decision,
      review_source,reviewed_at,final_score,paper_title)
      VALUES($1,$2,2,'reviewed',$3,'{"studentId":"matched"}'::jsonb,
        'teacher','2026-10-03',91,'另一名学生测试')`,[secondTimed,timedBatch,secondStudent]);
    await q(`INSERT INTO timed_homework_photos(id,batch_id,group_id,file_name,group_no,sequence_no,
      image_file,mime_type,sha256,byte_size)
      VALUES($1,$2,$3,'second.jpg',2,1,$4,'image/jpeg',$5,28)`,
      [secondTimedPhoto,timedBatch,secondTimed,secondTimedFile,'d'.repeat(64)]);
    await q('SET search_path TO public');
    assert.equal((await fetch(`${base}/student-practice/${secondStudent}/generate`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({profileVersionId:draft.id,resourceId})})).status,409);
    const secondRefs=[{kind:'composition',sourceClassId:old,recordId:secondComposition},
      {kind:'timed',sourceClassId:old,recordId:secondTimed}];
    const secondKeys=secondRefs.map(ref=>`${ref.kind}:${ref.sourceClassId}:${ref.recordId}`);
    const secondProfileResponse=await fetch(`${base}/student-profiles/${secondStudent}/drafts`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({evidence:secondRefs,
        claims:[{category:'stable',text:'两次合成证据显示基础稳定',evidenceKeys:secondKeys}],caveats:[]})});
    assert.equal(secondProfileResponse.status,201);
    const secondProfile=(await secondProfileResponse.json()).version;
    assert.equal((await fetch(`${base}/student-profiles/${secondStudent}/versions/${secondProfile.id}/publish`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({teacherChecked:true})})).status,200);
    const secondPracticeJobResponse=await fetch(`${base}/student-practice/${secondStudent}/generate`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({profileVersionId:secondProfile.id,resourceId})});
    assert.equal(secondPracticeJobResponse.status,202);
    const secondPracticeJobId=(await secondPracticeJobResponse.json()).jobId;
    const secondPracticeNext=await fetch(`${base}/worker/student-practice-jobs/next?classId=${current}`,{
      headers:workerHeaders});
    const secondClaim=(await secondPracticeNext.json()).job.profile.claims[0];
    assert.notEqual(secondClaim.text,body.claims[0].text);
    const secondProposal={...proposal,difficulty:'进阶',
      items:[{...proposal.items[0],question:'找出短文中最能概括中心的一句，并说明理由。',
        sourceExcerpt:'读短文'}]};
    const secondPracticeResult=await fetch(`${base}/worker/student-practice-jobs/${secondPracticeJobId}/result`,{
      method:'POST',headers:workerHeaders,body:JSON.stringify(secondProposal)});
    assert.equal(secondPracticeResult.status,200);
    assert.notEqual(secondProposal.items[0].question,proposal.items[0].question);
    assert.equal((await fetch(`${base}/student-profiles/${student}/versions/${draft.id}/publish`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({teacherChecked:true})})).status,409);
    assert.equal((await fetch(`${base}/student-profiles/${student}/drafts`,{
      method:'POST',headers:profileHeaders,body:JSON.stringify({...body,claims:[{...body.claims[0],evidenceKeys:[keys[0]]}]})})).status,422);
    assert.equal((await fetch(`${base}/identity/manage/student-profile-settings/${current}`,{
      method:'PATCH',headers:schoolHeaders,body:JSON.stringify({enabled:false})})).status,200);
    assert.equal((await fetch(`${base}/student-profiles/${student}/versions/${aiDraftId}/reject`,{
      method:'POST',headers:profileHeaders,body:'{}'})).status,200);
    assert.equal((await fetch(`${base}/identity/manage/student-profile-settings/${current}`,{
      method:'PATCH',headers:schoolHeaders,body:JSON.stringify({enabled:true,schoolReviewed:true})})).status,200);
    const profileAudit=await q(`SELECT action FROM student_profile_events ORDER BY created_at`);
    assert.deepEqual(profileAudit.rows.map(x=>x.action),
      ['draft_saved','draft_saved','draft_saved','profile_published','draft_saved','profile_published',
        'draft_rejected']);
    assert.equal((await fetch(`${base}/identity/manage/student-profile-settings`,{headers})).status,403);
    const settingsAudit=await q(`SELECT action FROM organization_account_audit WHERE action LIKE 'student_profile_class_%' ORDER BY created_at`);
    assert.deepEqual(settingsAudit.rows.map(x=>x.action),
      ['student_profile_class_enabled','student_profile_class_disabled','student_profile_class_enabled',
        'student_profile_class_disabled','student_profile_class_enabled']);
    const matrix=await fetch(`${base}/parent/manage/collection-matrix?classId=${current}&from=2026-12-01&to=2026-12-08`,{headers});
    assert.equal(matrix.status,200);
    const matrixBody=await matrix.json();assert.equal(matrixBody.homeworks.length,3);
    assert.equal(matrixBody.details[matrixBody.homeworks.findIndex(item=>item.id===currentHomework)]
      .students[0].status,'paper_received');
    assert.equal((await fetch(`${base}/parent/manage/collection-matrix?classId=${old}&from=2026-10-01&to=2026-10-01`,{headers})).status,403);
    const evidence=await fetch(`${base}/student-evidence/${student}?from=2026-10-01&to=2026-10-04`,{headers});
    assert.equal(evidence.status,200);
    const timeline=await evidence.json();
    assert.equal(timeline.items.some(item=>item.recordId===englishGroup),false);
    assert.equal((await fetch(`${base}/student-evidence/${student}/classes/${old}/timed/${englishGroup}/photos/${englishPhoto}`,{headers})).status,404);
    assert.deepEqual(new Set(timeline.items.map(item=>item.kind)),new Set(['parent','composition','timed','talk']));
    assert.equal(timeline.items.find(item=>item.recordId===unreviewedComposition).eligibleForProfile,true);
    assert.equal(timeline.items.find(item=>item.recordId===oldHomework).eligibleForProfile,true);
    assert.equal(timeline.items.find(item=>item.kind==='talk').content,'合成谈话全文');
    assert.equal(timeline.items.find(item=>item.kind==='talk').eligibleForProfile,false);
    assert.equal(await (await fetch(`${base}/student-evidence/${student}/classes/${old}/composition/${composition}/photos/${compositionPhoto}`,{headers})).text(),'synthetic composition bytes');
    assert.equal(await (await fetch(`${base}/student-evidence/${student}/classes/${old}/timed/${timedGroup}/photos/${timedPhoto}`,{headers})).text(),'synthetic timed bytes');
    const audit=await q(`SELECT action,source_kind FROM public.student_evidence_access_events ORDER BY created_at`);
    assert.equal(audit.rows.length,4);
    assert.equal(audit.rows.filter(item=>item.source_kind==='parent'&&item.action==='original_viewed').length,1);
    await q(`INSERT INTO organization_user_permissions(user_id,permission_key,allowed)
      VALUES($1,'timed_homework.use',false)`,[teacher]);
    assert.equal((await fetch(`${base}/student-practice/${student}`,{headers})).status,403);
    assert.equal((await fetch(followupUrl,{headers})).status,403);
    await q(`DELETE FROM organization_user_permissions WHERE user_id=$1 AND permission_key='timed_homework.use'`,[teacher]);
    await q(`SET search_path TO "${schemaName}",public`);
    await q(`INSERT INTO teacher_talk_records(id,student_id,created_by,occurred_on,content)
      SELECT ('00000000-0000-4000-8000-'||lpad(to_hex(n),12,'0'))::uuid,
        $1,$2,'2026-10-04','合成同日记录'
      FROM generate_series(1,505) AS n`,[student,teacher]);
    await q(`INSERT INTO compositions(id,batch_id,title,student_id,identity_status,completion,
      source_photo_numbers,status,created_at)
      VALUES('00000000-0000-4000-8000-000000000007',$1,'同 ID 不同来源',$2,
        'matched','complete',ARRAY[1],'done','2026-10-04')`,[batch,student]);
    await q('SET search_path TO public');
    const pageUrl=`${base}/student-evidence/${student}?from=2026-10-04&to=2026-10-04`;
    const firstPageResponse=await fetch(pageUrl,{headers});
    const firstPage=await firstPageResponse.json();
    assert.equal(firstPageResponse.status,200,firstPage.error);
    assert.equal(firstPage.items.length,500);
    assert.ok(firstPage.nextCursor);
    const secondPageResponse=await fetch(pageUrl+'&cursor='+encodeURIComponent(firstPage.nextCursor),{headers});
    const secondPage=await secondPageResponse.json();
    assert.equal(secondPageResponse.status,200,secondPage.error);
    assert.equal(secondPage.items.length,7);
    assert.equal(secondPage.nextCursor,null);
    assert.equal(new Set([...firstPage.items,...secondPage.items]
      .map(item=>`${item.kind}:${item.sourceClassId}:${item.recordId}`)).size,507);
    assert.equal((await fetch(pageUrl+'&cursor=invalid',{headers})).status,422);
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));
    await pg.close();await fs.rm(dataDir,{recursive:true,force:true});
  }
});
