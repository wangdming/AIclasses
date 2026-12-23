import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import {convertCompositionPdfJob,mountCompositionPdfConversions,
  startCompositionPdfRunner} from '../src/composition-pdf-conversions.js';

function onePagePdf(){
  let output='%PDF-1.4\n';const offsets=[0];
  const add=body=>{offsets.push(Buffer.byteLength(output));output+=`${offsets.length-1} 0 obj\n${body}\nendobj\n`;};
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>');
  const stream='q\n10 10 180 180 re S\nQ\n';
  add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`);
  const xref=Buffer.byteLength(output);output+='xref\n0 5\n0000000000 65535 f \n';
  for(const offset of offsets.slice(1))output+=String(offset).padStart(10,'0')+' 00000 n \n';
  output+=`trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(output);
}

test('作文 PDF 分块可恢复，服务端逐页转换并按教师和指纹幂等挂接',async()=>{
  const imageDir=await fs.mkdtemp(path.join(os.tmpdir(),'composition-pdf-http-'));
  const source=onePagePdf(),digest=crypto.createHash('sha256').update(source).digest('hex');
  const batchId=crypto.randomUUID(),slotId=crypto.randomUUID();
  const batch={id:batchId,status:'uploading',source_kind:'pdf',source_name:'source.pdf'};
  const slot={id:slotId,slot_no:1,source_fingerprint:null,image_file:null,upload_sha256:null};
  const db={connect:async()=>({query:async(sql,args=[])=>{
    if(sql.includes('FROM composition_batches'))return {rows:[batch]};
    if(sql.includes('FROM composition_photos'))return {rows:[slot]};
    if(sql.startsWith('UPDATE composition_photos')){
      slot.image_file=args[1];slot.width=args[2];slot.height=args[3];slot.upload_sha256=args[4];
    }
    return {rows:[]};
  },release(){}})};
  const app=express();app.use(express.json());
  app.use((req,_res,next)=>{req.teacherId=req.get('x-teacher')||'teacher-a';next();});
  mountCompositionPdfConversions(app,{db,imageDir});
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base=`http://127.0.0.1:${server.address().port}/api/v1/composition-imports/derived-pdf-conversions`;
  const request=async(route,init={})=>{const response=await fetch(base+route,init);return {status:response.status,
    body:await response.json().catch(()=>({}))};};
  try{
    const created=await request('',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({fileName:'source.pdf',size:source.length,sha256:digest})});
    assert.equal(created.status,201);const id=created.body.id;
    assert.equal((await request('/'+id,{headers:{'x-teacher':'teacher-b'}})).status,404);
    const form=new FormData();form.append('sha256',digest);form.append('file',new Blob([source]),'chunk.bin');
    assert.equal((await request(`/${id}/chunks/0`,{method:'POST',body:form})).status,200);
    assert.deepEqual((await request('/'+id)).body.receivedChunks,[0]);
    assert.equal((await request(`/${id}/chunks/0`,{method:'POST',body:form})).status,200);
    assert.equal((await request(`/${id}/complete`,{method:'POST'})).status,202);
    const dir=path.join(imageDir,'.composition-pdf-'+id),job=JSON.parse(await fs.readFile(path.join(dir,'job.json'),'utf8'));
    await convertCompositionPdfJob(job);
    const result=await request('/'+id);assert.equal(result.body.status,'done');
    assert.equal(result.body.sourcePages,1);assert.equal(result.body.pages.length,1);
    slot.source_fingerprint=result.body.pages[0].fingerprint;
    const attach=()=>request(`/${id}/attach`,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({batchId})});
    assert.equal((await attach()).status,200);
    assert.equal((await attach()).status,200);
    batch.status='failed';assert.equal((await attach()).status,200);
    assert.equal(slot.upload_sha256,result.body.pages[0].sha256);
    assert.ok(slot.width>100&&slot.height>100);
    assert.equal((await fs.stat(slot.image_file)).size,result.body.pages[0].size);
    assert.equal((await request(`/${id}/attach`,{method:'POST',headers:{'x-teacher':'teacher-b','Content-Type':'application/json'},
      body:JSON.stringify({batchId})})).status,404);
  }finally{server.close();await fs.rm(imageDir,{recursive:true,force:true});}
});

test('作文 PDF 的 processing 任务在服务端重启后由磁盘恢复',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'composition-pdf-runner-'));
  try{
    const classId=crypto.randomUUID(),id=crypto.randomUUID();
    const dir=path.join(root,'class-images',classId,'.composition-pdf-'+id);
    await fs.mkdir(dir,{recursive:true});
    const source=path.join(dir,'source.pdf'),bytes=onePagePdf();
    await fs.writeFile(source,bytes);
    await fs.writeFile(path.join(dir,'job.json'),JSON.stringify({id,dir,source,
      teacherId:'teacher-a',fileName:'source.pdf',baseName:'source',createdAt:Date.now(),
      sourceSha256:crypto.createHash('sha256').update(bytes).digest('hex'),
      sourceBytes:bytes.length,status:'processing',progress:0,outputPages:0}));
    startCompositionPdfRunner(root);
    let job;
    const deadline=Date.now()+20000;
    do{
      job=JSON.parse(await fs.readFile(path.join(dir,'job.json'),'utf8'));
      if(['done','failed'].includes(job.status))break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }while(Date.now()<deadline);
    assert.equal(job.status,'done',job.error);
    assert.equal(job.sourcePages,1);assert.equal(job.pages.length,1);
    await assert.rejects(fs.stat(source),{code:'ENOENT'});
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
