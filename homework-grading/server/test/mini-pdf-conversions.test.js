import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import {mountMiniPdfConversions} from '../src/mini-pdf-conversions.js';

function onePagePdf(){
  let output='%PDF-1.4\n';const offsets=[0];
  const add=(body)=>{offsets.push(Buffer.byteLength(output));output+=`${offsets.length-1} 0 obj\n${body}\nendobj\n`;};
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>');
  const stream='q\n0 0 200 200 re S\nQ\n';
  add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`);
  const xref=Buffer.byteLength(output);
  output+='xref\n0 5\n0000000000 65535 f \n';
  for(const offset of offsets.slice(1))output+=String(offset).padStart(10,'0')+' 00000 n \n';
  output+=`trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(output);
}

async function waitForStatus(base,id,terminalStatuses){
  const deadline=Date.now()+30000;
  while(Date.now()<deadline){
    const state=await (await fetch(base+'/'+id)).json();
    if(terminalStatuses.includes(state.status))return state;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  return (await (await fetch(base+'/'+id)).json());
}

test('原生 PDF 转图仅本班教师可读取，指纹和临时页可交付后清理',async()=>{
  const imageDir=await fs.mkdtemp(path.join(os.tmpdir(),'mini-pdf-test-'));
  const app=express();app.use((req,_res,next)=>{req.teacherId=req.get('x-teacher')||'teacher-a';next();});
  mountMiniPdfConversions(app,{imageDir});
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port+'/api/v1/composition-imports/pdf-conversions';
  try{
    const source=onePagePdf(),form=new FormData();form.append('fileName','模拟试卷.pdf');form.append('file',new Blob([source]),'wx-temp-file');
    const started=await fetch(base,{method:'POST',body:form});assert.equal(started.status,202);
    const {id}=await started.json();
    const state=await waitForStatus(base,id,['done','failed']);
    assert.equal(state.status,'done',state.error);
    assert.equal(state.pages.length,1);
    const sourceHash=crypto.createHash('sha1').update(source).digest('hex');
    assert.equal(state.pages[0].fingerprint,crypto.createHash('sha1').update(sourceHash+':1').digest('hex'));
    assert.match(state.pages[0].sha256,/^[0-9a-f]{64}$/);
    const denied=await fetch(base+'/'+id+'/pages/1',{headers:{'x-teacher':'teacher-b'}});assert.equal(denied.status,404);
    const page=await fetch(base+'/'+id+'/pages/1');assert.equal(page.status,200);
    const bytes=Buffer.from(await page.arrayBuffer());assert.equal(bytes[0],0xff);assert.equal(bytes[1],0xd8);
    assert.equal(state.pages[0].sha256,crypto.createHash('sha256').update(bytes).digest('hex'));
    const removed=await fetch(base+'/'+id,{method:'DELETE'});assert.equal(removed.status,200);
    assert.equal((await fetch(base+'/'+id)).status,404);
    const invalidForm=new FormData();invalidForm.append('fileName','损坏文件.pdf');
    invalidForm.append('file',new Blob([Buffer.from('not a PDF')]),'wx-temp-file');
    const invalidStarted=await fetch(base,{method:'POST',body:invalidForm});assert.equal(invalidStarted.status,202);
    const invalidId=(await invalidStarted.json()).id;
    const invalidState=await waitForStatus(base,invalidId,['failed','done']);
    assert.equal(invalidState.status,'failed');
    assert.equal((await fetch(base+'/'+invalidId+'/pages/1')).status,409);
    assert.equal((await fetch(base+'/'+invalidId,{method:'DELETE'})).status,200);
    assert.deepEqual(await fs.readdir(imageDir),[]);
  }finally{await new Promise(resolve=>server.close(resolve));await fs.rm(imageDir,{recursive:true,force:true});}
});

import {mountTimedPdfConversions} from '../src/timed-pdf-conversions.js';
import {mountCompositionPdfConversions} from '../src/composition-pdf-conversions.js';
test('原生端三种 PDF 上传共用队列，按教师隔离，从正式状态路由恢复',async()=>{
  const imageDir=await fs.mkdtemp(path.join(os.tmpdir(),'native-flow-'));
  const app=express();app.use((req,_res,next)=>{req.teacherId=req.get('x-teacher')||'teacher-a';next();});
  mountMiniPdfConversions(app,{imageDir});
  mountTimedPdfConversions(app,{imageDir});
  mountCompositionPdfConversions(app,{imageDir});
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port+'/api/v1/';
  try{
    const bytes=onePagePdf(),hash=crypto.createHash('sha256').update(bytes).digest('hex');
    const cases=await Promise.all(['timed-homework','composition-imports','draft-imports'].map(async kind=>{
      const form=new FormData();form.append('fileName','试卷.pdf');form.append('file',new Blob([bytes]),'tmp');
      const started=await fetch(base+kind+'/pdf-conversions/native',{method:'POST',body:form});
      assert.equal(started.status,202);
      const {id,sourceSha256}=await started.json();
      assert.equal(sourceSha256,hash);
      const route=base+kind+(kind==='draft-imports'?'/pdf-conversions':'/derived-pdf-conversions');
      const state=await waitForStatus(route,id,['done','failed']);
      const denied=await fetch(route+'/'+id,{headers:{'x-teacher':'teacher-b'}});
      return {kind,state,denied:denied.status};
    }));
    for(const {kind,state,denied} of cases){
      assert.equal(denied,404);
      assert.equal(state.sourceSha256,hash);
      assert.equal(state.status,'done',kind+': '+state.error);
      assert.equal(state.pages.length,1);
      assert.equal(state.pages[0].number,1);
      if(kind==='timed-homework')assert.equal(state.pageMode,'whole-v1');
    }
  }finally{await new Promise(resolve=>server.close(resolve));await fs.rm(imageDir,{recursive:true,force:true});}
});
