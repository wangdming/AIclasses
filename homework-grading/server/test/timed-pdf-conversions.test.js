import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import {syncBuiltinESMExports} from 'node:module';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import express from 'express';
import {convertTimedPdfJob,mountTimedPdfConversions,startTimedPdfRunner} from '../src/timed-pdf-conversions.js';

const teacher='teacher-a',batchId='123e4567-e89b-42d3-a456-426614174001';
const jobId='123e4567-e89b-42d3-a456-426614174002';
const groupId='123e4567-e89b-42d3-a456-426614174003';

test('服务端与网页使用同一版确定性裁切规则',async()=>{
  const server=await fs.readFile(new URL('../src/timed-pdf-layout.js',import.meta.url),'utf8');
  const browser=await fs.readFile(new URL('../../../网站/src/grading/timed-pdf-layout.js',import.meta.url),'utf8');
  assert.equal(server,browser);
});

function onePagePdf(){
  let output='%PDF-1.4\n';const offsets=[0];
  const add=body=>{offsets.push(Buffer.byteLength(output));output+=`${offsets.length-1} 0 obj\n${body}\nendobj\n`;};
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>');
  const stream='q\n10 10 180 180 re S\nQ\n';
  add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`);
  const xref=Buffer.byteLength(output);
  output+='xref\n0 5\n0000000000 65535 f \n';
  for(const offset of offsets.slice(1))output+=String(offset).padStart(10,'0')+' 00000 n \n';
  output+=`trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(output);
}

function response(){
  return {code:200,body:null,status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
}

test('服务端 PDF 派生照片按教师、科目和清单校验后直接入批，可安全重试',async()=>{
  const imageDir=await fs.mkdtemp(path.join(os.tmpdir(),'timed-pdf-test-'));
  try{
    const dir=path.join(imageDir,'.timed-pdf-'+jobId);await fs.mkdir(dir);
    const jpeg=await sharp({create:{width:40,height:40,channels:3,background:'#fff'}}).jpeg().toBuffer();
    const name='page-0001.jpg';await fs.writeFile(path.join(dir,name),jpeg);
    const page={number:1,sourcePage:1,regionIndex:1,fileName:'作业-第001页.jpg',
      size:jpeg.length,sha256:crypto.createHash('sha256').update(jpeg).digest('hex'),name};
    await fs.writeFile(path.join(dir,'job.json'),JSON.stringify({id:jobId,dir,teacherId:teacher,
      subject:'chinese',status:'done',createdAt:Date.now(),pages:[page]}));
    const routes=new Map(),photos=new Map(),batch={id:batchId,status:'uploading',grouping_mode:'ocr',
      manifest:[{groupNo:1,sequenceNo:1,fileName:page.fileName,size:page.size,sha256:page.sha256}]};
    const app={post:(route,...handlers)=>routes.set('POST '+route,handlers.at(-1)),
      get:(route,...handlers)=>routes.set('GET '+route,handlers.at(-1))};
    const db={connect:async()=>({query:async(sql,args=[])=>{
      if(sql.startsWith('SELECT * FROM timed_homework_batches'))return {rows:[batch]};
      if(sql.startsWith('SELECT id,group_no FROM timed_homework_groups'))return {rows:[{id:groupId,group_no:1}]};
      if(sql.startsWith('SELECT sha256 FROM timed_homework_photos'))return {rows:photos.has(args[2])?[photos.get(args[2])]:[]};
      if(sql.startsWith('INSERT INTO timed_homework_photos'))photos.set(args[5],{sha256:args[7],file:args[6]});
      return {rows:[]};
    },release(){}})};
    mountTimedPdfConversions(app,{db,imageDir});
    const get=routes.get('GET /api/v1/timed-homework/derived-pdf-conversions/:id');
    const attach=routes.get('POST /api/v1/timed-homework/derived-pdf-conversions/:id/attach');
    const request=(teacherId=teacher,subject='chinese')=>({teacherId,homeworkSubject:subject,
      params:{id:jobId},body:{batchId,firstSequenceNo:1}});
    let res=response();await get(request('teacher-b'),res);assert.equal(res.code,404);
    res=response();await get(request(teacher,'english'),res);assert.equal(res.code,404);
    res=response();await get(request(),res);assert.equal(res.body.pages.length,1);
    assert.equal(res.body.pages[0].name,undefined);
    res=response();await attach(request('teacher-b'),res);assert.equal(res.code,404);
    batch.manifest[0].sha256='0'.repeat(64);
    res=response();await attach(request(),res);assert.equal(res.code,409);
    assert.equal(photos.size,0);
    batch.manifest[0].sha256=page.sha256;
    res=response();await attach(request(),res);assert.equal(res.code,200);
    assert.equal(photos.size,1);
    assert.equal(crypto.createHash('sha256').update(await fs.readFile(photos.get(1).file)).digest('hex'),page.sha256);
    res=response();await attach(request(),res);assert.equal(res.code,200);
    assert.equal(photos.size,1);
  }finally{await fs.rm(imageDir,{recursive:true,force:true});}
});

for(const spec of [
  {subject:'chinese',pageMode:'whole-v1',sha:'c3845b80e08de2244ed765da95c898fb033e4a96190487b4e14315cccc3cfc6b',sourcePages:84,total:84,perGroup:2},
  {subject:'chinese',sha:'c3845b80e08de2244ed765da95c898fb033e4a96190487b4e14315cccc3cfc6b',sourcePages:84,total:252,perGroup:6}
])test(`已核实的${spec.subject} PDF 按 42 组各 ${spec.perGroup} 张直附并幂等重试`,async()=>{
  const imageDir=await fs.mkdtemp(path.join(os.tmpdir(),'timed-pdf-verified-'));
  try{
    const dir=path.join(imageDir,'.timed-pdf-'+jobId);await fs.mkdir(dir);
    const jpeg=await sharp({create:{width:40,height:40,channels:3,background:'#fff'}}).jpeg().toBuffer();
    const digest=crypto.createHash('sha256').update(jpeg).digest('hex');
    const pages=[];
    for(let index=0;index<spec.total;index++){
      const groupNo=Math.floor(index/spec.perGroup)+1,sequenceNo=index%spec.perGroup+1;
      const name=`page-${String(index+1).padStart(4,'0')}.jpg`;
      await fs.writeFile(path.join(dir,name),jpeg);
      pages.push({name,sourcePage:index+1,number:index+1,fileName:`限时作业${groupNo}_${sequenceNo}.jpg`,size:jpeg.length,
        sha256:digest,verifiedGroupNo:groupNo,verifiedSequenceNo:sequenceNo});
    }
    await fs.writeFile(path.join(dir,'job.json'),JSON.stringify({id:jobId,dir,teacherId:teacher,
      subject:spec.subject,pageMode:spec.pageMode,sha256:spec.sha,
      sourcePages:spec.sourcePages,status:'done',createdAt:Date.now(),pages}));
    const batch={id:batchId,status:'uploading',grouping_mode:'filename',manifest:pages.map(page=>({
      groupNo:page.verifiedGroupNo,sequenceNo:page.verifiedSequenceNo,
      fileName:page.fileName,size:page.size,sha256:page.sha256}))};
    const groups=Array.from({length:42},(_,index)=>({id:crypto.randomUUID(),group_no:index+1}));
    const photos=new Map(),routes=new Map();
    const app={post:(route,...handlers)=>routes.set(route,handlers.at(-1)),get(){}};
    const db={connect:async()=>({query:async(sql,args=[])=>{
      if(sql.startsWith('SELECT * FROM timed_homework_batches'))return {rows:[batch]};
      if(sql.startsWith('SELECT id,group_no FROM timed_homework_groups'))return {rows:groups};
      if(sql.startsWith('SELECT sha256 FROM timed_homework_photos'))return {rows:photos.has(`${args[1]}:${args[2]}`)?
        [{sha256:photos.get(`${args[1]}:${args[2]}`).sha256}]:[]};
      if(sql.startsWith('INSERT INTO timed_homework_photos'))photos.set(`${args[4]}:${args[5]}`,
        {sha256:args[7],file:args[6]});
      return {rows:[]};
    },release(){}})};
    mountTimedPdfConversions(app,{db,imageDir});
    const attach=routes.get('/api/v1/timed-homework/derived-pdf-conversions/:id/attach');
    const req={teacherId:teacher,homeworkSubject:spec.subject,params:{id:jobId},
      body:{batchId,firstSequenceNo:1}};
    let res=response();await attach(req,res);assert.equal(res.code,200);
    assert.equal(photos.size,spec.total);
    assert.ok(batch.manifest.every((m,i)=>m.pageMode===spec.pageMode&&(!spec.pageMode||m.sourcePage===i+1)));
    assert.deepEqual([...photos.keys()].sort(),batch.manifest.map(item=>
      `${item.groupNo}:${item.sequenceNo}`).sort());
    res=response();await attach(req,res);assert.equal(res.code,200);assert.equal(photos.size,spec.total);
  }finally{await fs.rm(imageDir,{recursive:true,force:true});}
});

test('服务端启动后恢复磁盘上处于 processing 的转换任务',async t=>{
  // Exercise real recovery with deterministic capacity on development Macs.
  // second-wave.test.js separately exercises the queue below and above its memory floor.
  if(process.platform==='darwin'){
    const memory=t.mock.method(os,'freemem',()=>1024**3);
    syncBuiltinESMExports();
    t.after(()=>{memory.mock.restore();syncBuiltinESMExports();});
  }
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'timed-pdf-runner-'));
  try{
    const imageDir=path.join(root,'class-images',groupId),dir=path.join(imageDir,'.timed-pdf-'+jobId);
    await fs.mkdir(dir,{recursive:true});
    const source=path.join(dir,'source.pdf');await fs.writeFile(source,onePagePdf());
    await fs.writeFile(path.join(dir,'job.json'),JSON.stringify({id:jobId,dir,source,
      teacherId:teacher,subject:'chinese',baseName:'sample',createdAt:Date.now(),
      status:'processing',progress:0,outputPages:0}));
    startTimedPdfRunner(root);
    let result;
    const deadline=Date.now()+20000;
    do{
      result=JSON.parse(await fs.readFile(path.join(dir,'job.json'),'utf8'));
      if(['done','failed'].includes(result.status))break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }while(Date.now()<deadline);
    assert.equal(result.status,'done',result.error);
    assert.equal(result.sourcePages,1);assert.equal(result.pages.length,1);
    assert.equal((await fs.stat(path.join(dir,result.pages[0].name))).size,result.pages[0].size);
    await assert.rejects(fs.stat(source),{code:'ENOENT'});
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('受保护上传原 PDF 后可在独立服务端任务中生成私有清单',async()=>{
  const imageDir=await fs.mkdtemp(path.join(os.tmpdir(),'timed-pdf-http-'));
  const app=express();app.use(express.json());
  app.use((req,_res,next)=>{req.teacherId=req.get('x-teacher')||teacher;
    req.homeworkSubject=req.get('x-homework-subject')||'chinese';next();});
  mountTimedPdfConversions(app,{db:{},imageDir});
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port+'/api/v1/timed-homework/derived-pdf-conversions';
  try{
    const bytes=onePagePdf(),digest=crypto.createHash('sha256').update(bytes).digest('hex');
    const started=await fetch(base,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({fileName:'sample.pdf',size:bytes.length,sha256:digest})});
    assert.equal(started.status,201);
    const {id}=await started.json();
    const dir=path.join(imageDir,'.timed-pdf-'+id),job=JSON.parse(await fs.readFile(path.join(dir,'job.json'),'utf8'));
    assert.equal(job.status,'uploading');
    const form=new FormData();form.append('sha256',digest);form.append('file',new Blob([bytes]),'chunk.bin');
    const chunk=await fetch(base+'/'+id+'/chunks/0',{method:'POST',body:form});
    assert.equal(chunk.status,200);
    assert.equal((await chunk.json()).received,1);
    const completed=await fetch(base+'/'+id+'/complete',{method:'POST'});
    assert.equal(completed.status,202);
    assert.equal((await fs.stat(job.source)).mode&0o777,0o600);
    await convertTimedPdfJob(JSON.parse(await fs.readFile(path.join(dir,'job.json'),'utf8')));
    const denied=await fetch(base+'/'+id,{headers:{'x-teacher':'teacher-b'}});
    assert.equal(denied.status,404);
    const done=await fetch(base+'/'+id);assert.equal(done.status,200);
    const state=await done.json();assert.equal(state.status,'done');
    assert.equal(state.sourcePages,1);assert.equal(state.pages.length,1);
    assert.match(state.pages[0].sha256,/^[0-9a-f]{64}$/);
    assert.equal(state.pages[0].name,undefined);
    await assert.rejects(fs.stat(job.source),{code:'ENOENT'});
  }finally{await new Promise(resolve=>server.close(resolve));
    await fs.rm(imageDir,{recursive:true,force:true});}
});

for(const block of [8*1024*1024,1024*1024])test('PDF 新旧分块并发、重传、组装与幂等完成 '+block,async()=>{
  const imageDir=await fs.mkdtemp(path.join(os.tmpdir(),'timed-pdf-chunks-'));
  const app=express();app.use(express.json());
  app.use((req,_res,next)=>{req.teacherId=teacher;req.homeworkSubject='chinese';next();});
  mountTimedPdfConversions(app,{db:{},imageDir});
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port+'/api/v1/timed-homework/derived-pdf-conversions';
  try{
    const bytes=Buffer.concat([onePagePdf(),Buffer.alloc(block)]);
    const digest=crypto.createHash('sha256').update(bytes).digest('hex');
    const created=await fetch(base,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({fileName:'sample.pdf',size:bytes.length,sha256:digest,...(block===1024*1024?{chunkBytes:block}:{})})});
    assert.equal(created.status,201);
    const {id}=await created.json();
    const incomplete=await fetch(base+'/'+id+'/complete',{method:'POST'});
    assert.equal(incomplete.status,409);
    const upload=async(index)=>{
      const start=index*block,piece=bytes.subarray(start,Math.min(start+block,bytes.length));
      const form=new FormData();form.append('sha256',crypto.createHash('sha256').update(piece).digest('hex'));
      form.append('file',new Blob([piece]),'chunk.bin');
      return fetch(base+'/'+id+'/chunks/'+index,{method:'POST',body:form});
    };
    const chunks=await Promise.all([upload(0),upload(1)]);
    assert.equal((await upload(0)).status,200);
    assert.deepEqual(chunks.map(item=>item.status),[200,200]);
    const status=await (await fetch(base+'/'+id)).json();
    assert.equal(status.chunkBytes,block);
    assert.deepEqual(status.receivedChunks,[0,1]);
    const complete=await fetch(base+'/'+id+'/complete',{method:'POST'});
    assert.equal(complete.status,202);
    const source=path.join(imageDir,'.timed-pdf-'+id,'source.pdf');
    assert.equal(crypto.createHash('sha256').update(await fs.readFile(source)).digest('hex'),digest);
    const retry=await fetch(base+'/'+id+'/complete',{method:'POST'});
    assert.equal(retry.status,200);
  }finally{await new Promise(resolve=>server.close(resolve));
    await fs.rm(imageDir,{recursive:true,force:true});}
});

test('语文整页保留 PDF 边缘，未知样本不猜学生或组号',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'timed-whole-'));
  try{
    const source=path.join(dir,'source.pdf');
    await fs.writeFile(source,onePagePdf());
    const job={id:jobId,dir,source,subject:'chinese',pageMode:'whole-v1',baseName:'作业'};
    await convertTimedPdfJob(job);
    assert.equal(job.status,'done',job.error);
    assert.equal(job.pages.length,1);
    const [page]=job.pages;
    assert.equal(page.verifiedGroupNo,undefined);
    assert.equal(page.crop,undefined);
    assert.equal(page.preview.base,'sheet-v1-y');
    await fs.access(path.join(dir,page.name+'.views',page.preview.base+'.json'));
    assert.equal(page.sourcePage,1);
    const metadata=await sharp(path.join(dir,page.name)).metadata();
    assert.equal(metadata.width,Math.ceil(200*300/72));
    assert.equal(metadata.height,metadata.width);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
