import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {failCollectionJob,syncCollectionGrading} from '../src/collection-result.js';
import {getUsageDimensions} from '../src/usage-dimensions.js';
import {pdfExecutor} from '../src/pdf-queue.js';
import {buildTimedPaperAnalysis} from '../src/timed-paper-analysis.js';
import {mountDrafts} from '../src/drafts.js';
import {mountTeacherTalkRecords} from '../src/talk-records.js';
import {randomUUID} from 'node:crypto';

test('同一主机不同 PDF 转换上限 1，重复通知合并，错误后恢复',async()=>{
  const q=pdfExecutor(),events=[];
  let done;
  const complete=new Promise(resolve=>done=resolve);
  for(const name of ['timed','draft','composition']){
    q.enqueue(name,async()=>{
      events.push(name);
      await new Promise(resolve=>setImmediate(resolve));
      events.push('end');
      if(name==='composition')done();
      if(name==='timed')throw Object.assign(Error(),{code:'synthetic'});
    });
    assert.equal(q.enqueue(name,()=>{}),false);
  }
  await complete;
  assert.deepEqual(events,['timed','end','draft','end','composition','end']);
});
test('输入用量未知、已知零、部分缺失分别展示',async()=>{
  const db={query:async()=>({rows:[{organization_id:'o',user_id:null,requests:1,failed:0,missing_token_records:1,
    input_tokens:null,cached_input_tokens:0,output_tokens:14}]})};
  const result=await getUsageDimensions(db,7);
  assert.equal(result.school[0].inputTokens,null);
  assert.equal(result.school[0].cachedInputTokens,0);
  assert.equal(result.school[0].outputTokens,14);
  assert.equal(result.school[0].missingTokenRecords,1);
});
test('试卷分析把待核、未设题和未归类分开',()=>{
  const row={questionNumber:'一-1',category:'语言基础类',maxScore:3,awardedScore:3};
  const result=buildTimedPaperAnalysis([row,{...row,category:'阅读类',needsReview:true},{...row,category:null}]);
  assert.equal(result.statistics.find(x=>x.category==='阅读类').mastery,'待核对');
  assert.equal(result.statistics.find(x=>x.category==='表达类').mastery,'未设题');
  assert.equal(result.unclassified,1);
});
test('收件失败及页状态同进退，草稿保存事件失败回滚，谈话同日跨页和 5001 条汇总',async t=>{
  const pg=new PGlite();t.after(()=>pg.close());
  const db={query:(...args)=>pg.query(...args),connect:async()=>({...db,release(){}})};
  await pg.exec(`CREATE TABLE parent_homeworks(id int,class_id int);
    INSERT INTO parent_homeworks VALUES (1,1),(2,2);
    CREATE TABLE parent_homework_grading_runs(id int,class_homework_id int,status text,error_message text,homework_id int DEFAULT 1);
    CREATE TABLE pages(id int,homework_id int,status text,error_message text,workspace_id int DEFAULT 1);
    CREATE TABLE grading_jobs(id int,page_id int,status text,error_message text,completed_at timestamptz);
    INSERT INTO parent_homework_grading_runs VALUES (2,1,'queued',null,2),(1,1,'queued',null,1);
    INSERT INTO pages VALUES (1,1,'graded',null),(2,1,'processing',null);
    INSERT INTO grading_jobs VALUES(2,2,'claimed',null,null);
    ALTER TABLE parent_homework_grading_runs ADD CONSTRAINT test_failure CHECK(status!='failed');`);
  await assert.rejects(failCollectionJob(db,2,'sample',true));
  assert.equal((await pg.query('SELECT status FROM grading_jobs')).rows[0].status,'claimed');
  await pg.exec('ALTER TABLE parent_homework_grading_runs DROP CONSTRAINT test_failure');
  await failCollectionJob(db,2,'sample',true);
  assert.equal((await pg.query('SELECT status FROM parent_homework_grading_runs WHERE id=1')).rows[0].status,'failed');
  assert.equal(await failCollectionJob(db,2,'sample',true),false);
  await pg.exec("UPDATE pages SET status='graded'");
  await syncCollectionGrading(db,2);
  assert.equal((await pg.query('SELECT status FROM parent_homework_grading_runs WHERE id=2')).rows[0].status,'queued');
  assert.equal((await pg.query('SELECT status FROM parent_homework_grading_runs WHERE id=1')).rows[0].status,'ready');
  const routes=new Map(),app=new Proxy({},{get:(_,method)=>(path,...items)=>routes.set(method+' '+path,items.at(-1))});
  const teacherId=randomUUID(),studentId=randomUUID(),job=randomUUID();
  const invoke=async(path,query={},body={})=>{
    const res={code:200,status(code){this.code=code;return this;},json(data){this.data=data;}};
    await routes.get(path)({params:{id:job},get:()=>'',query,body,teacherId,organizationId:randomUUID()},res);
    return res;
  };
  await pg.exec(`CREATE TABLE essay_draft_jobs(id uuid,draft_id uuid,teacher_original_text text,teacher_polished_text text,
    reviewed_at timestamptz,review_source text,status text,edit_version int);
    CREATE TABLE essay_draft_events(id uuid,draft_id uuid,job_id uuid,action text,changed_fields text[],actor_key text,
      before_state jsonb,after_state jsonb);
    INSERT INTO essay_draft_jobs VALUES('${job}',gen_random_uuid(),'old','before',null,null,'done',1);`);
  const storage={...db,connect:async()=>({release(){},query:async(sql,args)=>{
    if(sql.startsWith('INSERT INTO essay_draft_events'))throw Object.assign(Error('test'),{status:409});
    return pg.query(sql,args);
  }})};
  mountDrafts(app,{db:storage,imageDir:'/tmp',secret:'synthetic'});
  const save=()=>invoke('patch /api/v1/draft-jobs/:id/review',{}, {originalText:'A',polishedText:'B',editVersion:1});
  assert.equal((await save()).code,409);
  assert.equal((await pg.query('select teacher_original_text from essay_draft_jobs')).rows[0].teacher_original_text,'old');
  storage.connect=db.connect;
  assert.equal((await save()).code,200);
  assert.equal((await pg.query('select count(*)::int AS n from essay_draft_events')).rows[0].n,1);
  await pg.exec(`CREATE TABLE teacher_talk_records (id uuid,student_id uuid,created_by uuid,occurred_on date,content text,
    ratings jsonb,rating_notes jsonb,created_at timestamptz,updated_at timestamptz);
    INSERT INTO teacher_talk_records SELECT gen_random_uuid(),'${studentId}','${teacherId}','2026-12-01','',
      '{"academic":1}',null,now(),now() FROM generate_series(1,5001);
    CREATE TABLE teacher_talk_rating_items(key text,created_by uuid,label text,active bool,deleted bool,builtin bool,sort_order int,created_at timestamptz);`);
  const rosterDb={query:async(sql,args)=>sql.includes('organization_users')?{rowCount:1,rows:[{id:studentId}]}:db.query(sql,args)};
  mountTeacherTalkRecords(app,{db,rosterDb,rosterClassId:randomUUID()});
  const params={studentId,from:'2026-12-01',to:'2026-12-02'};
  const first=await invoke('get /api/v1/talks/records',params);
  assert.equal(first.code,200);assert.equal(first.data.records.length,200);
  const next=await invoke('get /api/v1/talks/records',{...params,cursor:first.data.nextCursor});
  assert.equal(new Set([...first.data.records,...next.data.records].map(x=>x.id)).size,400);
  const trend=await invoke('get /api/v1/talks/trends',params);
  assert.equal(trend.data.recordCount,5001);
  assert.equal(trend.data.totals.academic,5001);
});

test('PDF 在主机内存不足时保留排队，恢复时只执行一次',async()=>{
  const {pdfAvailableMemory}=await import('../src/pdf-queue.js');
  assert.equal(pdfAvailableMemory(()=> 'MemFree: 50 kB\nMemAvailable: 800000 kB\n'),819200000);
  let capacity=0,runs=0;
  const q=pdfExecutor({available:()=>capacity,minimum:512,retryMs:10});
  q.enqueue('only',async()=>{runs++;});
  await new Promise(r=>setTimeout(r,30));
  assert.equal(runs,0);assert.ok(q.has('only'));
  capacity=512;
  for(let n=0;n<40&&!runs;n++)await new Promise(r=>setTimeout(r,10));
  assert.equal(runs,1);assert.ok(!q.has('only'));
});

test('PDF 物化后先持久化页面清单，清理故障和最终落盘中断不破坏已生成页面',async()=>{
  const {finalizePdf}=await import('../src/pdf-queue.js');
  const job={dir:'/test',source:'/test/source.pdf',status:'processing',pages:[{number:1}]};
  let record;
  const order=[];
  const save=async next=>{
    if(next.status==='done')throw Object.assign(Error('synthetic'),{code:'ENOSPC'});
    record=structuredClone(next);order.push('checkpoint');
  };
  await finalizePdf(job,{save,remove:async file=>{order.push(file);}});
  assert.deepEqual(order,['checkpoint','/test/work','/test/source.pdf']);
  assert.equal(record.outputReady,true);assert.equal(record.status,'processing');
  const persist=async next=>{record=structuredClone(next);};
  await finalizePdf(record,{save:persist,remove:async()=>{throw Error('cleanup failed');}});
  assert.equal(record.cleanupPending,true);assert.equal(record.status,'done');
  await finalizePdf(record,{save:persist,remove:async()=>{}});
  assert.equal(record.cleanupPending,false);assert.deepEqual(record.pages,[{number:1}]);
});
