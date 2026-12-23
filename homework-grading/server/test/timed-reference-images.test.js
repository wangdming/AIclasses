import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {inspectTimedReferenceImage,timedReferenceDocuments} from '../src/timed-reference.js';
import {mountTimedHomework} from '../src/timed-homework.js';

const batch='11111111-1111-4111-8111-111111111111';
const teacher='33333333-3333-4333-8333-333333333333';
const rows=value=>({rows:value,rowCount:value.length});
const app=()=>({routes:new Map(),get(route,...handlers){this.routes.set('GET '+route,handlers.at(-1));},
  post(route,...handlers){this.routes.set('POST '+route,handlers.at(-1));},
  patch(route,...handlers){this.routes.set('PATCH '+route,handlers.at(-1));},
  delete(route,...handlers){this.routes.set('DELETE '+route,handlers.at(-1));}});
const response=()=>({statusCode:200,status(value){this.statusCode=value;return this;},
  json(value){this.body=value;return this;},set(){return this;},type(){return this;},
  send(value){this.body=value;return this;}});

test('图片标准校验真实格式、页面顺序及单份逻辑来源',async()=>{
  const image=await sharp({create:{width:800,height:1100,channels:3,background:'#fff'}}).jpeg().toBuffer();
  const inspected=await inspectTimedReferenceImage(image,'第2页.jpg');
  assert.equal(inspected.mimeType,'image/jpeg');
  await assert.rejects(inspectTimedReferenceImage(Buffer.from('not an image'),'第2页.jpg'),/大小|无法打开/);
  const references=[{id:'a',fileName:'第1页.jpg',mimeType:'image/jpeg',sha256:'a',text:'第一题 2 分'},
    {id:'b',fileName:'第2页.jpg',mimeType:'image/jpeg',sha256:'b',text:'作文 30 分'}];
  const documents=timedReferenceDocuments(references);
  assert.equal(documents.length,1);
  assert.ok(documents[0].text.indexOf('第一题')<documents[0].text.indexOf('作文'));
  assert.throws(()=>timedReferenceDocuments([...references,
    {id:'c',fileName:'文档.pdf',mimeType:'application/pdf',sha256:'c',text:'标准'}]),/不能混合/);
});

test('图片评分标准逐张上传、私有读取及 OCR 结果仅写入一次',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'timed-reference-images-'));
  const uploaded=[];
  const db={query:async(sql,args=[])=>{
    if(sql.startsWith('SELECT * FROM timed_homework_batches'))return rows([{id:batch,status:'uploading',subject_code:'chinese'}]);
    if(sql.includes('SELECT r.source_file,r.mime_type,b.created_by')){
      const row=uploaded.find(item=>item.id===args[0]);
      return rows(row?[{source_file:row.source_file,mime_type:row.mime_type,created_by:teacher}]:[]);
    }
    if(sql.includes('UPDATE timed_homework_references SET extracted_text')){
      const row=uploaded.find(item=>item.id===args[0]&&item.sha256===args[2]);
      if(!row||row.extracted_text)return rows([]);
      row.extracted_text=args[3];return rows([{extracted_text:row.extracted_text}]);
    }
    if(sql.includes('SELECT extracted_text FROM timed_homework_references')){
      const row=uploaded.find(item=>item.id===args[0]&&item.sha256===args[2]);
      return rows(row?[{extracted_text:row.extracted_text}]:[]);
    }
    return rows([]);
  },connect:async()=>({query:async(sql,args=[])=>{
    if(sql.startsWith('SELECT status FROM timed_homework_batches'))return rows([{status:'uploading'}]);
    if(sql.startsWith('SELECT id,essay_only FROM timed_homework_references'))
      return rows(uploaded.filter(item=>item.sha256===args[1]).map(item=>({id:item.id,essay_only:item.essay_only})));
    if(sql.startsWith('SELECT mime_type,byte_size'))return rows(uploaded.filter(r=>r.essay_only===args[1]));
    if(sql.includes('INSERT INTO timed_homework_references')){
      const [id,,file_name,mime_type,source_file,sha256,byte_size,,extracted_text,essay_only]=args;
      uploaded.push({id,file_name,mime_type,source_file,sha256,byte_size,extracted_text,essay_only});
    }
    return rows([]);
  },release(){}})};
  const routes=app();mountTimedHomework(routes,{db,rosterDb:{query:async()=>rows([{name:'四年级'}])},
    rosterClassId:batch,imageDir:directory});
  const image=await sharp({create:{width:800,height:1100,channels:3,background:'#fff'}}).jpeg().toBuffer();
  const secondImage=await sharp({create:{width:800,height:1100,channels:3,background:'#eee'}}).jpeg().toBuffer();
  try{
    const upload=routes.routes.get('POST /api/v1/timed-homework/batches/:id/references');
    for(const [fileName,bytes] of [['第1页.jpg',image],['第2页.jpg',secondImage],['重复页.jpg',image]]){
      const res=response();await upload({teacherId:teacher,params:{id:batch},body:{},
        file:{buffer:bytes,originalname:fileName,size:bytes.length}},res);
      if(fileName==='重复页.jpg')assert.equal(res.body.alreadyUploaded,true);
      else assert.equal(res.statusCode,201);
    }
    assert.equal(uploaded.length,2);
    const uploadEssay=async buffer=>{
      const r=response();
      await upload({teacherId:teacher,params:{id:batch},body:{composition:'1'},
        file:{buffer,originalname:'essay.jpg',size:buffer.length}},r);
      return r;
    };
    const jpeg=background=>sharp({create:{width:800,height:1100,channels:3,background}}).jpeg().toBuffer();
    const essay=await jpeg('#aaa');
    assert.equal((await uploadEssay(image)).statusCode,409);
    assert.equal((await uploadEssay(essay)).statusCode,201);
    assert.equal((await uploadEssay(essay)).body.alreadyUploaded,true);
    assert.equal((await uploadEssay(await jpeg('#bbb'))).statusCode,409);
    assert.deepEqual(uploaded.map(r=>r.essay_only),[false,false,true]);
    const denied=response();await routes.routes.get('GET /api/v1/timed-homework/references/:id/image')(
      {teacherId:'other',params:{id:uploaded[0].id}},denied);
    assert.equal(denied.statusCode,404);
    const shown=response();await routes.routes.get('GET /api/v1/timed-homework/references/:id/image')(
      {teacherId:teacher,params:{id:uploaded[0].id}},shown);
    assert.equal(Buffer.compare(shown.body,image),0);
    const recognized=routes.routes.get('POST /api/v1/timed-homework/batches/:id/references/:referenceId/recognized-text');
    const req={isWorker:true,params:{id:batch,referenceId:uploaded[0].id},
      body:{sha256:uploaded[0].sha256,text:'一、字词 2 分。答案：春天。'}};
    const saved=response();await recognized(req,saved);
    assert.equal(saved.body.text,req.body.text);
    const repeated=response();await recognized({...req,body:{...req.body,text:'另一份不应覆盖的识别结果'}},repeated);
    assert.equal(repeated.body.text,req.body.text);
  }finally{await fs.rm(directory,{recursive:true,force:true});}
});
