import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {renderTimedMarkedImage} from '../src/timed-marked-image.js';
import {renderCompositionMarkedImage} from '../src/composition-marked-image.js';
import {exportPng} from '../src/export.js';

const image=()=>sharp({create:{width:900,height:700,channels:3,background:'#f4f1e9'}}).png().toBuffer();
const anchor={x:.2,y:.3,w:.1,h:.08};
const timedRow=answer=>({question_number:'二-6(1)',student_answer:'错误',reference_answer:answer,
  score_basis:'答案错误',max_score:2,awarded_score:0,is_composition:false,needs_review:false,answer_anchor:anchor});

test('限时作业在原图高度放不下时扩宽并重排全部答案，长答案不截断',async()=>{
  const original=await image();
  const short=await renderTimedMarkedImage(original,[timedRow('简短答案')]);
  const expanded=await renderTimedMarkedImage(original,[timedRow('答'.repeat(390))]);
  assert.equal((await sharp(short).metadata()).width,1560);
  assert.equal((await sharp(expanded).metadata()).width,1890);
  assert.equal((await sharp(expanded).metadata()).height,700);
  const long=await renderTimedMarkedImage(original,[timedRow('答'.repeat(540))]);
  const longer=await renderTimedMarkedImage(original,[timedRow('答'.repeat(570))]);
  assert.equal((await sharp(long).metadata()).width,1890);
  assert.ok((await sharp(longer).metadata()).height>(await sharp(long).metadata()).height);
  assert.deepEqual(await sharp(short).extract({left:178,top:185,width:125,height:100}).raw().toBuffer(),
    await sharp(longer).extract({left:178,top:185,width:125,height:100}).raw().toBuffer());
  await assert.rejects(()=>renderTimedMarkedImage(original,[timedRow('答'.repeat(60000))]),/安全上限/);
});

test('作文卡片重排保留原图序号锚点，原图高度仍容纳时不加高',async()=>{
  const original=await image();
  const notes=[0,1].map((i)=>({id:String(i),note:'这是一条具体的作文旁批。'.repeat(9),
    category:i?'建议':'亮点',source:'ai',anchor:{x:.2+i*.2,y:.3+i*.2,w:.06,h:.04}}));
  const short=await renderCompositionMarkedImage(original,notes.map(note=>({...note,note:'简短旁批'})));
  const expanded=await renderCompositionMarkedImage(original,notes);
  assert.equal((await sharp(short).metadata()).width,1430);
  const wording={left:232,top:211,width:145,height:40};
  assert.notDeepEqual(await sharp(short).extract(wording).raw().toBuffer(),await sharp(expanded).extract(wording).raw().toBuffer());
  assert.equal((await sharp(expanded).metadata()).width,1695);
  assert.deepEqual(await sharp(short).extract({left:190,top:221,width:34,height:30}).raw().toBuffer(),
    await sharp(expanded).extract({left:190,top:221,width:34,height:30}).raw().toBuffer());
});

test('通用单页旁批也按全部卡片重排，文字与原图锚点不变',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'annotation-layout-'));
  try{
    const file=path.join(dir,'source.png');await fs.writeFile(file,await image());
    const page={image_file:file,width:900,height:700,overall_comment:''};
    const rows=[0,1].map(i=>({index:i+1,note:'这是一条可靠的批改意见。'.repeat(10),
      category:'建议',severity:'warning',quote:'',suggestion:'',anchor:{x:.2,y:.2+i*.2,w:.08,h:.04}}));
    const short=await exportPng(page,rows.map(row=>({...row,note:'简短旁批'})));
    const expanded=await exportPng(page,rows);
    assert.equal((await sharp(short).metadata()).width,1420);
    const wording={left:60,top:126,width:380,height:110};
    assert.notDeepEqual(await sharp(short).extract(wording).raw().toBuffer(),await sharp(expanded).extract(wording).raw().toBuffer());
    assert.equal((await sharp(expanded).metadata()).width,1630);
    assert.deepEqual(await sharp(short).extract({left:258,top:153,width:38,height:34}).raw().toBuffer(),
      await sharp(expanded).extract({left:258,top:153,width:38,height:34}).raw().toBuffer());
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
