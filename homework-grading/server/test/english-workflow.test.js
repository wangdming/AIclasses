import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';
import express from 'express';
import {PGlite} from '@electric-sql/pglite';
import {workspaceSql} from '../src/schema-control.js';
import {mountTimedHomework} from '../src/timed-homework.js';
import {registerEnglish} from '../scripts/register-english-sheet.mjs';
import {gradeEnglish} from '../../worker/english-grading.mjs';
import {englishRubric,normalizeEnglishReport} from '../src/english-grading.js';

const item=(number,kind,answer,maxScore,slots=1)=>({number,kind,answer,maxScore,slots,sheet:1,clear:true,stem:'Prompt '+number});
const raw={title:'Test',sheets:1,fullScore:10,sections:[
  {title:'选择',total:1,items:[item('1','choice','A',1)]},
  {title:'填空',total:3,items:[item('2','fill','a | b',null,2),item('3','fill','c',null)]},
  {title:'写作',total:6,items:[item('写作','writing','',6)]}]};
const answers=raw.sections.flatMap(s=>s.items).slice(0,-1).map(({number,answer,clear})=>({number,answer,clear}));
const key=JSON.stringify({notes:'Test',answers});
const source=[{mime_type:'image/jpeg',extracted_text:key}];
const region={x:.2,y:.2,w:.1,h:.05,confidence:.93};
test('分区约束、题号和漏评独立校验，写作不套用语文分制',()=>{
  const rubric=englishRubric(raw,source);
  assert.deepEqual(rubric.questions.map(q=>q.adjustedMaxScore),[1,2,1,6]);
  assert.equal(rubric.questions[1].maxScore,null);
  const swap=structuredClone(raw);swap.sections[0].items[0].maxScore=2;swap.sections[2].items[0].maxScore=5;
  assert.throws(()=>englishRubric(swap,source),/合计/);
  const drop=structuredClone(raw);drop.sections[1].items.pop();
  assert.throws(()=>englishRubric(drop,source),/漏掉/);
  const report={pages:[{sequenceNo:1}],observations:[
    {sheet:1,number:'1',state:'blank',answer:'',region},
    {sheet:1,number:'2',state:'uncertain',answer:'a | b',region},
    {sheet:1,number:'写作',state:'answered',answer:'test',score:{number:'写作',answer:'other',maxScore:6,awardedScore:5,basis:'ok'}}]};
  const result=normalizeEnglishReport(report,rubric,[{groupNo:1}],1);
  assert.deepEqual(result.items.map(r=>r.awardedScore),[0,null,null,null]);
  assert.equal(result.summary.provisionalScore,null);
});

test('缺页和受损页面不能按空白计零，评分细则须能回查',()=>{
  const standard=structuredClone(raw);
  standard.sections[2].criteria='not in the reference';
  assert.throws(()=>englishRubric(standard,source),/评分细则/);
  standard.sections[2].criteria='Test';
  const rubric=englishRubric(standard,source);
  assert.equal(rubric.sections[2].criteria,'Test');
  for(const missing of [false,true]){
    const r=structuredClone(rubric);
    if(missing){r.sheets=2;r.questions.at(-1).sheet=2;}
    const report={pages:[{sequenceNo:1,unreadable:!missing}],
      identity:{filledStudentNumber:'',handwrittenStudentNumber:'12'},
      observations:[{sheet:1,number:'1',state:'blank',answer:'',region}]};
    const result=normalizeEnglishReport(report,r,[{groupNo:1}],1);
    assert.equal(result.items[0].awardedScore,null);
    assert.equal(result.items[0].answerRegion,undefined);
    assert.equal(report.identity.filledStudentNumber??report.identity.handwrittenStudentNumber,'12');
    if(missing)assert.equal(result.items.at(-1).expectedSheet,2);
    assert.equal(result.summary.provisionalScore,null);
  }
});

test('英语上传到逐题保存、批改图、教师修订与审定，跨科隔离和过期修订',async t=>{
  const pg=new PGlite(),imageDir=await fs.mkdtemp(path.join(os.tmpdir(),'english-test-'));
  t.after(async()=>{await pg.close();await fs.rm(imageDir,{recursive:true,force:true});});
  await pg.exec(await fs.readFile(new URL('../src/schema.sql',import.meta.url),'utf8'));
  await pg.exec(workspaceSql);
  const db={query:async(sql,args=[])=>{
    const r=await pg.query(sql,args);
    return {...r,rowCount:r.affectedRows||r.rows.length};
  },connect:async()=>db,release(){}};
  await registerEnglish(db);await registerEnglish(db);
  const [school,klass,grade,teacher,student,lease]=Array.from({length:6},()=>randomUUID());
  await db.query("INSERT INTO organizations(id,code,name,kind) VALUES($1,'demo','测试学校','school')",[school]);
  await db.query("INSERT INTO organization_grades(id,organization_id,name) VALUES($1,$2,'四年级')",[grade,school]);
  await db.query("INSERT INTO organization_classes(id,organization_id,grade_id,name) VALUES($1,$2,$3,'甲班')",[klass,school,grade]);
  await db.query(`INSERT INTO organization_users(id,organization_id,class_id,login_name,display_name,role,student_number,password_hash,status)
    VALUES($1,$2,$3,'student01','合成学生','student',8,'unprovisioned','disabled')`,[student,school,klass]);
  await pg.exec(`SET wswy.classes='${klass}';SET search_path TO workspace,public`);
  const app=express();app.use(express.json());
  app.use((req,res,next)=>{req.teacherId=teacher;req.organizationId=school;req.homeworkSubject=req.get('subject');
    req.isWorker=!!req.get('x-worker-lease');next();});
  mountTimedHomework(app,{db,rosterDb:db,rosterClassId:klass,imageDir});
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port+'/api/v1/timed-homework/';
  async function call(url,body,subject='english',status=200,method=body?'POST':'GET'){
    const file=body instanceof FormData;
    const r=await fetch(base+url,{method,headers:{subject,...subject==='worker'?{'x-worker-lease':lease}:{},
      ...file?{}:{'Content-Type':'application/json'}},body:file?body:JSON.stringify(body)});
    if(r.headers.get('content-type')?.startsWith('image/'))return r.arrayBuffer();
    const value=await r.json();
    assert.equal(r.status,status,url+' '+(value.error||''));return value;
  }
  const buf=await sharp({create:{width:660,height:830,channels:3,background:'#fafafa'}}).jpeg().toBuffer();
  const sha256=createHash('sha256').update(buf).digest('hex');
  const {id}=await call('batches',{groupingMode:'ocr',files:[{fileName:'test.jpg',sha256,size:buf.length,groupNo:1,sequenceNo:1}]},'english',201);
  const batch='batches/'+id;
  await call(batch,undefined,'chinese',404);
  assert.equal((await call(batch)).requiresBlankPaper,false);
  const file=new FormData();file.set('sequenceNo','1');file.set('file',new Blob([buf]),'test.jpg');
  const photo=await call(batch+'/photos',file,'english',201);
  await call('photos/'+photo.id+'/image',undefined,'chinese',404);
  await call(batch+'/analyze',{},'english',409);
  const ref=await call(batch+'/references',file,'english',201);
  await call(batch+'/analyze',{});
  const {job:grouping}=await call('grouping-jobs/next',undefined,'worker');
  assert.equal(grouping.subjectCode,'english');
  await call('grouping-jobs/'+grouping.id+'/result',{groups:[{pageIndices:[1],confidence:.95}]},'worker');
  const {job}=await call('jobs/next',undefined,'worker');
  assert.equal(job.subjectCode,'english');
  const report=await gradeEnglish({job,files:['mock'],dir:imageDir,telemetry:{span:(s,info,f)=>f()},
    prepareReferences:async()=>{await call(batch+'/references/'+ref.id+'/recognized-text',{text:key,sha256},'worker');return [key];},
    saveRubric:async rubric=>(await call(batch+'/canonical-rubric',{rubric},'worker')).rubric,
    runTask:async({taskKey})=>{
      if(taskKey==='english_sheet_rubric')return raw;
      if(taskKey==='english_sheet_read')return {unreadable:false,answers:['B','a | b','c','Hello'].map((answer,i)=>({
        number:i===3?'写作':String(i+1),state:'answered',answer,region:{...region,y:.1*(i+1)}}))};
      assert.equal(taskKey,'english_sheet_score');
      return {scores:[{number:'写作',answer:'Hello',maxScore:6,awardedScore:4,basis:'短文待核',review:true}]};
    }});
  await call('jobs/'+job.id+'/result',{report},'worker');
  const load=async()=>(await call(batch)).groups[0];
  const g=await load();
  assert.equal(g.workingScore,7);assert.equal(g.finalScore,null);assert.equal(g.studentId,null);
  assert.deepEqual(g.questionScores.map(q=>q.awardedScore),[0,2,1,4]);
  assert.equal(g.questionScores[0].answerAnchor[0].correctAnswer,'A');
  assert.ok((await call('photos/'+photo.id+'/marked')).byteLength>100);
  const route='groups/'+g.id;
  await call(route+'/identity',{studentId:student,editVersion:g.editVersion},'english',200,'PATCH');
  const search=await call('groups/search?batchId='+id);
  assert.equal(search.batchReview.pendingCount,3);
  const {manualReview}=await call(batch+'?manualReview=queue');
  assert.equal(manualReview.pending.length,3);
  const items=manualReview.pending.map(t=>({...t,text:'教师核过原图',score:t.maxScore===6?4:t.maxScore}));
  const saved=await call(batch+'/manual-review',{action:'sheet',items});
  assert.equal(saved.problem,undefined);assert.equal(saved.remainingGroups,0);
  const updated=await load();
  assert.equal(updated.editedResult.manualAudit.tasks.length,3);
  assert.equal(Number(updated.finalScore),7);assert.equal(updated.reviewSource,null);
  const result=structuredClone(updated.editedResult);
  for(const row of result.questionScores)row.needsReview=false;
  result.questionScores[3].awardedScore=5;
  const body={result,scoreBasis:'教师核对',editVersion:updated.editVersion};
  await call(route+'/review',body,'chinese',404,'PATCH');
  await call(route+'/review',body,'english',200,'PATCH');
  await call(route+'/review',body,'english',409,'PATCH');
  const revised=await load();
  assert.equal(Number(revised.finalScore),8);assert.equal(revised.analysis.questionScores.at(-1).awardedScore,4);
  await call(route+'/approve',{editVersion:revised.editVersion});
  assert.equal((await load()).reviewSource,'teacher');
  await call('jobs/'+job.id+'/result',{report},'worker');
  assert.equal((await load()).reviewSource,'teacher');
});
