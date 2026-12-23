import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApiMetrics,metricRoute} from '../src/api-metrics.js';
import {createUploadAdmission} from '../src/upload-admission.js';
import {createCompositionImageCache} from '../src/composition-image-cache.js';
import {mountTimedHomework} from '../src/timed-homework.js';

const uuid=n=>`${String(n).padStart(8,'0')}-1111-4111-8111-111111111111`;
const response=()=>Object.assign(new EventEmitter(),{statusCode:200,headers:{},set(k,v){this.headers[k]=v;return this;},status(code){this.statusCode=code;return this;},json(body){this.body=body;this.emit('finish');return this;},getHeader(k){return this.headers[k];}});
const multipart={get:key=>key==='content-type'?'multipart/form-data; boundary=sample':null};

test('上传槽按教师和全局限制，完成、断连、失败均只释放一次',()=>{
  const admission=createUploadAdmission({globalLimit:2,perTeacherLimit:1});
  const first=response(),second=response(),same=response(),third=response();
  assert.equal(admission.acquire(multipart,first,'teacher-a'),true);
  assert.equal(admission.acquire(multipart,same,'teacher-a'),false);
  assert.equal(same.statusCode,429);assert.equal(same.headers['Retry-After'],'3');
  assert.equal(admission.acquire(multipart,second,'teacher-b'),true);
  assert.equal(admission.acquire(multipart,third,'teacher-c'),false);
  first.emit('close');first.emit('finish');
  assert.equal(admission.snapshot().active,1);
  assert.equal(admission.acquire(multipart,response(),'teacher-c'),true);
  second.emit('finish');
  assert.equal(admission.snapshot().active,1);
});

test('匿名指标只汇聚标准路由、时延桶和声明字节，不存学生正文',()=>{
  let now=0n;
  const metrics=createApiMetrics({clock:()=>now,eventLoop:false,pool:{totalCount:5,idleCount:2,waitingCount:3}});
  const req={method:'POST',baseUrl:'/api/v1/classes/'+uuid(1),route:{path:'/composition-photos/:id'},
    path:'/api/v1/classes/'+uuid(1)+'/composition-photos/'+uuid(2),get:key=>key==='content-length'?'100':null};
  const res=response();let next=false;
  metrics.middleware(req,res,()=>{next=true;});assert.equal(next,true);
  now=750000000n;res.set('content-length','25');res.emit('finish');res.emit('close');
  const snap=metrics.snapshot();const entry=snap.routes['POST /api/v1/classes/:id/composition-photos/:id'];
  assert.equal(metricRoute('/api/v1/classes/'+uuid(1)),'/api/v1/classes/:id');
  assert.equal(entry.count,1);assert.equal(entry.durationBuckets[2],1);
  assert.equal(entry.declaredRequestBytes,100);assert.equal(entry.responseBytes,25);
  assert.equal(snap.process.pgWaiting,3);
  assert.equal(JSON.stringify(snap).includes(uuid(1)),false);
  const unknown={method:'GET',path:'/未匹配/学生姓名',get:()=>null};
  const denied=response();metrics.middleware(unknown,denied,()=>{});denied.status(404).json({error:'not found'});
  assert.equal(metrics.snapshot().routes['GET unmatched'].count,1);
  assert.equal(JSON.stringify(metrics.snapshot()).includes('学生姓名'),false);
});

test('旁批图相同版本并发只渲染一次，内容变化换键且失败可重试',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wswy-image-cache-'));
  const original=path.join(dir,'original.jpg');await fs.writeFile(original,'source');
  const photo={id:uuid(1),image_file:original,upload_sha256:'a'.repeat(64)};
  const notes=[{id:uuid(2),note:'亮点',teacher_note:null,category:'亮点',anchor:{x:.1,y:.2,w:.1,h:.02}}];
  let renders=0,failOnce=false;
  const cache=createCompositionImageCache({imageDir:dir,render:async()=>{renders++;if(failOnce){failOnce=false;throw new Error('render failed');}await new Promise(resolve=>setTimeout(resolve,10));return Buffer.from('rendered '+renders);}});
  try{
    const [a,b]=await Promise.all([cache.get(photo,notes),cache.get(photo,notes)]);
    assert.equal(a,b);assert.equal(renders,1);
    assert.equal(await cache.get(photo,notes),a);assert.equal(renders,1);
    const changed=await cache.get(photo,[{...notes[0],anchor:{...notes[0].anchor,y:.3}}]);
    assert.notEqual(changed,a);assert.equal(renders,2);
    failOnce=true;const altered=[{...notes[0],teacher_note:'新文字'}];
    await assert.rejects(cache.get(photo,altered),/render failed/);
    const recovered=await cache.get(photo,altered);
    assert.equal(await fs.readFile(recovered,'utf8'),'rendered 4');
    await cache.removePhoto(photo.id);
    await assert.rejects(fs.stat(recovered),{code:'ENOENT'});
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('不同班级共用同一图片生成槽，避免并发解码挤爆内存',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wswy-image-gate-'));
  const source=path.join(dir,'source.jpg');await fs.writeFile(source,'source');
  const gate={running:0,tail:Promise.resolve()};let active=0,peak=0;
  const render=async()=>{active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,20));active--;return Buffer.from('png');};
  const one=createCompositionImageCache({imageDir:dir,render,gate});
  const two=createCompositionImageCache({imageDir:dir,render,gate});
  try{
    await Promise.all([
      one.get({id:uuid(20),image_file:source,upload_sha256:'a'.repeat(64)},[{id:uuid(21),note:'一'}]),
      two.get({id:uuid(30),image_file:source,upload_sha256:'b'.repeat(64)},[{id:uuid(31),note:'二'}])
    ]);
    assert.equal(peak,1);assert.equal(gate.running,0);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('限时作业批次详情无论组数只作两次关联查询，保留原顺序与字段',async()=>{
  const batch=uuid(1),teacher=uuid(2),groups=Array.from({length:20},(_,i)=>({id:uuid(i+10),batch_id:batch,group_no:i+1,status:'done'}));
  const calls=[];
  const db={query:async(sql)=>{
    calls.push(sql);
    if(sql.includes('FROM timed_homework_batches')&&sql.includes('created_by'))return {rows:[{id:batch,status:'done',manifest:[],created_at:new Date()}]};
    if(sql.includes('FROM timed_homework_groups WHERE batch_id'))return {rows:groups};
    if(sql.includes('FROM timed_homework_references'))return {rows:[]};
    if(sql.includes('FROM timed_homework_photos WHERE batch_id=$1'))return {rows:[{group_id:groups[0].id,id:uuid(40),file_name:'一.jpg',group_no:1,sequence_no:1,byte_size:22}]};
    if(sql.includes('FROM timed_homework_question_scores WHERE group_id=ANY'))return {rows:[{group_id:groups[0].id,sequence_no:1,question_index:1,question_number:'一',student_answer:'A',reference_answer:'A',score_basis:'标准',max_score:2,awarded_score:2,is_composition:false,marginal_notes:[],needs_review:false,source_type:'reference'}]};
    if(sql.includes('FROM organization_classes'))return {rows:[{name:'四年级'}]};
    return {rows:[]};
  }};
  const routes=new Map(),app={get:(route,...handlers)=>routes.set(route,handlers.at(-1)),post(){},patch(){},delete(){}};
  mountTimedHomework(app,{db,rosterDb:db,rosterClassId:uuid(99),imageDir:'/tmp'});
  const res=response();await routes.get('/api/v1/timed-homework/batches/:id')({params:{id:batch},teacherId:teacher},res);
  assert.equal(res.statusCode,200);assert.equal(res.body.groups.length,20);
  assert.equal(res.body.groups[0].photos[0].fileName,'一.jpg');
  assert.equal(res.body.groups[0].questionScores[0].awardedScore,2);
  assert.deepEqual(res.body.groups[1].photos,[]);
  assert.equal(calls.filter(sql=>sql.includes('FROM timed_homework_photos WHERE batch_id=$1')||sql.includes('FROM timed_homework_question_scores WHERE group_id=ANY')).length,2);
});
