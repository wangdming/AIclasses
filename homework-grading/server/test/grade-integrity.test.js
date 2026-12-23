import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {mountTimedHomework} from '../src/timed-homework.js';
import {createConfigurableDbPool} from '../src/configurable-db-pool.js';
import {assertNoClassHistory} from '../src/class-history.js';
import {schemaVersions} from '../src/schema-control.js';

const pg=new PGlite(),[batch,group,job,teacher,student,org,klass,lease]=Array.from({length:8},()=>randomUUID());
const schema='workspace';
const query=(statement,args=[])=>pg.query(statement,args);
const db={query,connect:async()=>({query,release(){}})};
let subjectCode='chinese';
const routes=new Map(),app=new Proxy({},{get:(_,method)=>(path,...handlers)=>routes.set(method+' '+path,handlers.at(-1))});
const mount=database=>mountTimedHomework(app,{db:database,rosterDb:{query:async()=>({rows:[{name:'四年级'}]})},imageDir:process.cwd()});
async function call(route,body={},currentLease=lease,actor=teacher){
  const res={code:200,status(n){this.code=n;return this;},json(value){this.body=value;}};
  const [method,path]=route.split(' ');
  if(path.startsWith('groups/')&&!Object.hasOwn(body,'editVersion'))body={...body,editVersion:(await get()).edit_version};
  await routes.get(method+' /api/v1/timed-homework/'+path)({params:{id:path.startsWith('groups/')?group:path.startsWith('batches/')?batch:job},
    teacherId:actor,homeworkSubject:subjectCode,get:key=>key==='x-worker-lease'?currentLease:null,body},res);
  return res;
}
const item={sequenceNo:1,questionIndex:0,questionNumber:'一-1',studentAnswer:'甲',referenceAnswer:'甲',
  maxScore:70,awardedScore:70,needsReview:false,isComposition:false,basis:'示例'};
const essay={...item,questionIndex:1,questionNumber:'二-1',isComposition:true,maxScore:30,awardedScore:30};
const get=async()=> (await query('SELECT * FROM timed_homework_groups')).rows[0];
const save=questionScores=>call('patch groups/:id/review',{result:{questionScores}});
async function seed(rows,subject='chinese'){
  subjectCode=subject;
  const viewerPlacements=Object.fromEntries(rows.map((r,i)=>['1-'+i,{questionNumber:r.questionNumber,
    target:1,anchor:{x:.1+i*.2,y:.1,w:.1,h:.1}}]));
  const totalScore=rows.reduce((s,q)=>s+q.maxScore,0);
  const report={viewerPlacements,questionScores:rows,pages:[{sequenceNo:1,questions:rows.map(r=>({number:r.questionNumber}))}],
    pendingItems:[],scoring:{sourceType:'uploaded_reference',fullScore:totalScore}};
  await query("UPDATE timed_homework_batches SET status='ready',subject_code=$1,canonical_rubric=$2",
    [subject,JSON.stringify({documents:[{totalScore,questions:rows.map(r=>({number:r.questionNumber,maxScore:r.maxScore,isComposition:r.isComposition}))}]})]);
  await query("UPDATE timed_homework_groups SET status='ready',analysis=$1,edited_result=NULL,final_score=NULL",[JSON.stringify(report)]);
}
before(async()=>{
  const sql=await readFile(new URL('../src/schema.sql',import.meta.url),'utf8');
  await pg.exec(sql.slice(sql.indexOf('CREATE TABLE IF NOT EXISTS timed_homework_batches (')));
  await query("INSERT INTO timed_homework_batches(id,created_by,manifest,status,canonical_rubric) VALUES($1,$2,'[]','ready','{}')",[batch,teacher]);
  await query("INSERT INTO timed_homework_groups(id,batch_id,group_no,status,student_id,identity_decision) VALUES($1,$2,1,'ready',$3,'{}')",[group,batch,student]);
  await query("INSERT INTO timed_homework_jobs(id,group_id,status,claim_lease_id) VALUES($1,$2,'done',$3)",[job,group,lease]);
  for(const i of [0,1])await query("INSERT INTO timed_homework_question_scores(id,group_id,sequence_no,question_index,question_number,source_type) VALUES($1,$2,1,$3,$4,'uploaded_reference')",[randomUUID(),group,i,'一-'+(i+1)]);
  mount(db);
});
after(()=>pg.close());
test('迟到失败不能倒退已完成的任务；过期执行者不得续期或结束新任务',async()=>{
  await seed([item,essay]);
  assert.equal((await call('post jobs/:id/fail')).body.alreadyFinished,true);
  assert.equal((await get()).status,'ready');
  assert.equal((await query('SELECT status FROM timed_homework_jobs')).rows[0].status,'done');
  assert.equal((await call('post jobs/:id/result',{report:{pages:[],pendingItems:[],confirmedErrors:[],identity:{}}})).body.alreadyDone,true);
  await pg.exec("UPDATE timed_homework_jobs SET status='processing';UPDATE timed_homework_groups SET status='processing'");
  for(const action of ['heartbeat','fail'])assert.equal((await call('post jobs/:id/'+action,{},randomUUID())).code,409);
  assert.equal((await get()).status,'processing');
  assert.equal((await call('post jobs/:id/heartbeat')).code,200);
  assert.equal((await call('post jobs/:id/fail')).body.status,'failed');
  assert.equal((await get()).status,'failed');
  assert.equal((await query('SELECT status FROM timed_homework_batches')).rows[0].status,'failed');
});
test('数据库仅一个名额也能领取，确定附件查询不会等待自己的连接',async()=>{
  await pg.exec("UPDATE timed_homework_jobs SET status='queued';UPDATE timed_homework_groups SET status='queued';UPDATE timed_homework_batches SET status='queued'");
  class MemoryPool {waitingCount=0;async connect(){return {query,release(){}}}async end(){}}
  const pool=createConfigurableDbPool({Pool:MemoryPool,max:1});
  mount(pool);
  const rescue=setTimeout(()=>pool.setMaxConnections(2),1800);
  try{
    const got=await call('get jobs/next');
    assert.equal(got.body.job.id,job);
    assert.equal(pool.maxConnections,1);
    assert.equal(pool.activeCount,0);
  }finally{clearTimeout(rescue);await pool.end();mount(db);}
});
test('班级历史不依赖看板，有任何新谈话、限时作业、练习等历史即保护，空班可通过',async()=>{
  const local=['homework_designs','homeworks','pages','composition_batches','compositions','essay_drafts','talk_notes','teacher_talk_records','timed_homework_batches','timed_homework_groups'];
  const common=['teaching_cycles','parent_homeworks','student_profile_versions','student_profile_jobs','student_practice_versions','student_practice_jobs'];
  await pg.exec('CREATE TABLE organization_classes(id uuid, organization_id uuid); CREATE TABLE grading_schema_versions(scope text,sha256 text); CREATE SCHEMA '+schema);
  await query('INSERT INTO organization_classes VALUES($1,$2)',[klass,org]);
  await query('INSERT INTO grading_schema_versions VALUES($1,$2)',['class:'+klass,schemaVersions.workspace]);
  for(const name of [...local.map(n=>schema+'.'+n),...common])await pg.exec('CREATE TABLE '+name+'(organization_id uuid,class_id uuid)');
  const check=async()=>{await pg.exec('BEGIN');try{await assertNoClassHistory(pg,org,klass);}finally{await pg.exec('ROLLBACK');}};
  await check();
  for(const name of [...local.map(n=>schema+'.'+n),...common]){
    await query('INSERT INTO '+name+' VALUES($1,$2)',[org,klass]);
    await assert.rejects(check,{status:409},name);
    await pg.exec('DELETE FROM '+name);
  }
  await check();
});
test('语文按原卷逐题校验，101 分和挪动分值均拦截，合法 100、70 分通过',async()=>{
  await seed([item,essay]);
  for(const delta of [0,-1]){
    assert.ok([409,422].includes((await save([{...item,maxScore:71,awardedScore:71},{...essay,maxScore:30+delta,awardedScore:30+delta}])).code));
    assert.equal((await get()).final_score,null);
  }
  for(const rows of [[item,essay],[item]]){
    await seed(rows);assert.equal((await save(rows)).code,200);
    assert.equal((await call('post groups/:id/approve')).code,200);
  }
});
test('已停用科目不能保存或审定历史成绩',async()=>{
  await seed([item],'english');
  assert.equal((await save([item])).code,410);
  assert.equal((await call('post groups/:id/approve')).code,410);
  assert.equal((await get()).edited_result,null);
  assert.equal((await get()).final_score,null);
});
test('批次疑点由教师单独记录，反向重试幂等，忽略客户端传分，不影响任何成绩或审定',async()=>{
  const numbers=['三-2','三-3'];
  await seed([{...item,questionNumber:numbers[0],maxScore:4,awardedScore:2},
    {...item,questionIndex:1,questionNumber:numbers[1],maxScore:3,awardedScore:1}]);
  const before=await get(),route='post batches/:id/scale-notices';
  const body={documentIndex:0,numbers,maxScore:100};
  assert.equal((await call(route,body,lease,randomUUID())).code,404);
  for(const values of [['三-2','三2'],['三-2','四3']])
    assert.equal((await call(route,{...body,numbers:values})).code,400);
  const first=await call(route,body);
  assert.equal(first.code,200);
  assert.deepEqual(first.body.notices[0].entries.map(r=>r.adopted),[4,3]);
  const again=await call(route,{...body,numbers:[...numbers].reverse()});
  assert.deepEqual(again.body,first.body);
  const detail=await call('get batches/:id');
  assert.equal(detail.code,200);
  assert.deepEqual(detail.body.scaleNotices,first.body.notices);
  assert.deepEqual(await get(),before);
  subjectCode='english';
  assert.equal((await call(route,body)).code,403);
  subjectCode='chinese';
});
test('有互换提示仍可按本批 4/3 正常保存和审定，只有单份另改为 3/4 才拒绝',async()=>{
  const rows=[{...item,questionNumber:'三-2',maxScore:4,awardedScore:4},
    {...item,questionIndex:1,questionNumber:'三-3',maxScore:3,awardedScore:3},
    {...item,questionIndex:2,questionNumber:'四-1',maxScore:63,awardedScore:63},
    {...essay,questionIndex:3,questionNumber:'五-1'}];
  await seed(rows);
  for(const i of [2,3])await query("INSERT INTO timed_homework_question_scores(id,group_id,sequence_no,question_index,question_number,source_type) VALUES($1,$2,1,$3,$4,'uploaded_reference')",[randomUUID(),group,i,rows[i].questionNumber]);
  assert.equal((await call('post batches/:id/scale-notices',{documentIndex:0,numbers:['三-2','三-3']})).code,200);
  assert.equal((await save(rows)).code,200);
  const changed=[{...rows[0],maxScore:3,awardedScore:3},{...rows[1],maxScore:4,awardedScore:4},...rows.slice(2)];
  assert.equal((await save(changed)).code,409);
  assert.equal((await call('post groups/:id/approve')).code,200);
  const saved=await get();
  assert.equal(Number(saved.final_score),100);
  assert.deepEqual(saved.edited_result.questionScores.map(q=>q.maxScore),[4,3,63,30]);
  assert.equal(saved.review_source,'teacher');
  assert.equal((await call('get batches/:id')).body.scaleNotices.length,1);
});
test('批次标准保存必须属于本批活跃分组或单份任务，保留原始标准和两题提示',async()=>{
  const ref=randomUUID(),grouping=randomUUID();
  await query(`INSERT INTO timed_homework_references(id,batch_id,file_name,mime_type,source_file,sha256,byte_size,extracted_text)
    VALUES($1,$2,'示例.pdf','application/pdf','synthetic',$3,12,$4)`,[ref,batch,'a'.repeat(64),'三、练习\n2.3分题目甲\n3.4分题目乙']);
  await query('UPDATE timed_homework_batches SET canonical_rubric=NULL');
  await query("INSERT INTO timed_homework_grouping_jobs(id,batch_id,status,claim_lease_id) VALUES($1,$2,'processing',$3)",[grouping,batch,lease]);
  const saveRubric=async current=>{
    const res={code:200,status(n){this.code=n;return this;},json(data){this.data=data;}};
    const questions=[['一-1',63],['三-2',4],['三-3',3],['五-1',30]].map(([number,maxScore],i)=>
      ({number,maxScore,category:i===3?'表达类':'语言基础类',isComposition:i===3,answer:'示例',criteria:'示例'}));
    await routes.get('post /api/v1/timed-homework/batches/:id/canonical-rubric')({isWorker:true,params:{id:batch},
      get:()=>current,body:{rubric:{version:1,documents:[{sourceFile:ref+' · 示例.pdf',totalScore:100,questions}]}}},res);
    return res;
  };
  await query("UPDATE timed_homework_jobs SET status='done'");
  assert.equal((await saveRubric(randomUUID())).code,409);
  assert.equal((await query('SELECT canonical_rubric FROM timed_homework_batches')).rows[0].canonical_rubric,null);
  const result=await saveRubric(lease);
  assert.equal(result.code,200);
  assert.equal(result.data.rubric.documents[0].scaleNotices.length,1);
  await query("UPDATE timed_homework_grouping_jobs SET status='done'");
  assert.equal((await saveRubric(lease)).code,409);
  await query("UPDATE timed_homework_jobs SET status='processing',claim_lease_id=$1",[lease]);
  assert.deepEqual((await saveRubric(lease)).data,result.data);
});
test('空白底稿重领后拒绝旧提交，迟到失败不能替换已提交文件',async t=>{
  const {mountTimedBlankTemplate}=await import('../src/timed-blank-template.js');
  const {mkdtemp,rm,readFile}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const dir=await mkdtemp(tmpdir()+'/blank-lease-');
  t.after(()=>rm(dir,{recursive:true,force:true}));
  mountTimedBlankTemplate(app,{db,imageDir:dir});
  await query(`INSERT INTO timed_blank_template_jobs (id,created_by,source_file,file_name,input_type,source_sha256)
    VALUES($1,$2,'sample','sample.pdf','pdf',$3)`,[job,teacher,'b'.repeat(64)]);
  const next='get blank-template/jobs/next',newLease=randomUUID();
  assert.equal((await call(next)).body.job.id,job);
  await query("UPDATE timed_blank_template_jobs SET claimed_at=now()-interval '21 minutes'");
  assert.equal((await call(next,{},newLease)).body.job.id,job);
  const result=async current=>{
    const res={code:200,status(n){this.code=n;return this;},json(){}};
    await routes.get('post /api/v1/timed-homework/blank-template/jobs/:id/result')({params:{id:job},
      get:()=>current,body:{decision:'add',placement:'{"x":0,"y":0,"w":0.1,"h":0.1}'},
      file:{buffer:Buffer.from(current===newLease?'%PDF-ok':'%PDF-old')}},res);
    return res.code;
  };
  assert.equal(await result(lease),409);
  assert.equal(await result(newLease),200);
  assert.equal(await result(lease),409);
  assert.equal((await call('post blank-template/jobs/:id/fail',{},newLease)).code,409);
  const row=(await query('SELECT status,output_file FROM timed_blank_template_jobs')).rows[0];
  assert.equal(row.status,'done');
  assert.equal(await readFile(row.output_file,'utf8'),'%PDF-ok');
});
test('两个编辑器使用同一版本，后写者不能覆盖新成绩或审定，缺少分项行时全部回滚',async()=>{
  await seed([item,essay]);
  const {edit_version:editVersion}=await get();
  const first=await call('patch groups/:id/review',{editVersion,result:{questionScores:[item,essay]}});
  assert.equal(first.code,200);
  const saved=await get();
  assert.ok(saved.edit_version>editVersion);
  for(const [method,body] of [['patch groups/:id/total-score',{score:1}],['post groups/:id/approve',{}],
    ['patch groups/:id/identity',{studentId:student}],['patch groups/:id/review',{result:{questionScores:[item,essay]}}]]){
    assert.equal((await call(method,{...body,editVersion})).code,409);
    assert.deepEqual(await get(),saved);
  }
  await query('DELETE FROM timed_homework_question_scores WHERE group_id=$1 AND question_index=1',[group]);
  assert.equal((await save([item,essay])).code,409);
  assert.deepEqual(await get(),saved);
});
