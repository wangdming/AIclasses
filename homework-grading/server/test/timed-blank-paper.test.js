import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {inspectTimedBlankPaper} from '../src/timed-blank-paper.js';
import {mountTimedHomework} from '../src/timed-homework.js';

const batch='11111111-1111-4111-8111-111111111111';
const teacher='33333333-3333-4333-8333-333333333333';
const paperId='77777777-7777-4777-8777-777777777777';
const rows=value=>({rows:value,rowCount:value.length});
const routes=()=>({items:new Map(),get(route,...handlers){this.items.set('GET '+route,handlers.at(-1));},
  post(route,...handlers){this.items.set('POST '+route,handlers.at(-1));},
  patch(route,...handlers){this.items.set('PATCH '+route,handlers.at(-1));},
  delete(route,...handlers){this.items.set('DELETE '+route,handlers.at(-1));}});
const response=()=>({statusCode:200,status(value){this.statusCode=value;return this;},
  json(value){this.body=value;return this;},set(){return this;},type(){return this;},
  send(value){this.bytes=value;return this;}});

function onePagePdf(){
  let output='%PDF-1.4\n';const offsets=[0];
  const add=body=>{offsets.push(Buffer.byteLength(output));output+=`${offsets.length-1} 0 obj\n${body}\nendobj\n`;};
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>');
  const stream='q\n0 0 200 200 re S\nQ\n';
  add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`);
  const xref=Buffer.byteLength(output);
  output+='xref\n0 5\n0000000000 65535 f \n';
  for(const offset of offsets.slice(1))output+=String(offset).padStart(10,'0')+' 00000 n \n';
  return Buffer.from(output+`trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

test('空白底稿只接受可解析的 PDF，记录页数与文件指纹',async()=>{
  const source=onePagePdf();
  const result=await inspectTimedBlankPaper(source,'同版空白.pdf');
  assert.equal(result.pageCount,1);
  assert.equal(result.sha256,crypto.createHash('sha256').update(source).digest('hex'));
  await assert.rejects(inspectTimedBlankPaper(Buffer.from('%PDF-'+ 'x'.repeat(100)),'坏文件.pdf'),
    /无法读取/);
  await assert.rejects(inspectTimedBlankPaper(source,'坏文件.jpg'),/仅支持 PDF/);
});

test('新批次缺底稿不可提交，旧批次保持可用',async()=>{
  let required=true;
  const db={connect:async()=>({query:async sql=>sql.includes("status='uploading' FOR UPDATE")?rows([{id:batch}]):rows([]),release(){}}),query:async sql=>{
    if(sql.startsWith('SELECT * FROM timed_homework_batches'))return rows([{id:batch,
      created_by:teacher,status:'uploading',manifest:[{sequenceNo:1}],grouping_mode:'ocr',
      requires_blank_paper:required}]);
    if(sql.startsWith('SELECT group_no,sequence_no FROM timed_homework_photos'))return rows([{group_no:1,sequence_no:1}]);
    if(sql.includes('FROM timed_homework_references'))return rows([{id:paperId,file_name:'标准.pdf',sha256:'a'.repeat(64),extracted_text:'标准'}]);
    if(sql.includes('FROM timed_homework_blank_papers'))return rows([]);
    return rows([]);
  }};
  const app=routes();mountTimedHomework(app,{db,rosterDb:{},rosterClassId:paperId,imageDir:'/tmp'});
  const submit=app.items.get('POST /api/v1/timed-homework/batches/:id/analyze');
  const blocked=response();await submit({params:{id:batch},teacherId:teacher},blocked);
  assert.equal(blocked.statusCode,409);assert.match(blocked.body.error,/空白作业底稿/);
  required=false;
  // Legacy path reaches the existing queue transaction without the new gate.
  const legacy=response();await submit({params:{id:batch},teacherId:teacher},legacy);
  assert.equal(legacy.statusCode,200);assert.equal(legacy.body.status,'queued');
});

test('同版底稿可重传，不同版冲突且私有文件只向所有者或 worker 提供',async()=>{
  const imageDir=await fs.mkdtemp(path.join(os.tmpdir(),'timed-paper-test-'));
  const source=onePagePdf(),sha256=crypto.createHash('sha256').update(source).digest('hex');
  let file='';
  let existing=null;
  const db={query:async sql=>{
    if(sql.startsWith('SELECT * FROM timed_homework_batches'))return rows([{id:batch,
      created_by:teacher,status:'uploading'}]);
    if(sql.startsWith('SELECT id,sha256,file_name,byte_size,page_count FROM timed_homework_blank_papers'))return rows(existing?[existing]:[]);
    if(sql.startsWith('SELECT p.source_file,b.created_by'))return rows([{source_file:file,created_by:teacher}]);
    if(sql.startsWith('INSERT INTO timed_homework_blank_papers'))return rows([]);
    return rows([]);
  }};
  const app=routes();mountTimedHomework(app,{db,rosterDb:{},rosterClassId:paperId,imageDir});
  const upload=app.items.get('POST /api/v1/timed-homework/batches/:id/blank-paper');
  const read=app.items.get('GET /api/v1/timed-homework/blank-papers/:id/file');
  try{
    const first=response();await upload({params:{id:batch},teacherId:teacher,
      file:{buffer:source,size:source.length,originalname:'空白.pdf'}},first);
    assert.equal(first.statusCode,201);assert.equal(first.body.sha256,sha256);
    file=path.join(imageDir,'timed-blank-'+first.body.id+'.pdf');
    existing={id:first.body.id,sha256,file_name:'空白.pdf',byte_size:source.length,page_count:1};
    const repeated=response();await upload({params:{id:batch},teacherId:teacher,
      file:{buffer:source,size:source.length,originalname:'空白.pdf'}},repeated);
    assert.equal(repeated.body.alreadyUploaded,true);
    const denied=response();await read({params:{id:paperId},teacherId:'other'},denied);
    assert.equal(denied.statusCode,404);
    const allowed=response();await read({params:{id:paperId},teacherId:teacher},allowed);
    assert.equal(allowed.statusCode,200);assert.ok(allowed.bytes.equals(source));
    const different=response();await upload({params:{id:batch},teacherId:teacher,
      file:{buffer:Buffer.concat([source,Buffer.from('\n')]),size:source.length+1,
        originalname:'空白.pdf'}},different);
    assert.equal(different.statusCode,409);
  }finally{await fs.rm(imageDir,{recursive:true,force:true});}
});

test('校准预览为指定页的 JPEG，拒绝越界',async()=>{
  const {blankPreview}=await import('../src/timed-calibration.js');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'preview-'));
  try{
    const paper={source_file:path.join(dir,'blank.pdf'),page_count:1};
    await fs.writeFile(paper.source_file,onePagePdf());
    await assert.rejects(blankPreview(paper,2),/张号/);
    const jpg=await blankPreview(paper,1);
    assert.equal(jpg.readUInt16BE(0),0xffd8);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
