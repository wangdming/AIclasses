import test from 'node:test';
import assert from 'node:assert/strict';
import {sheetAssignments,auditSheetStarts} from '../timed-template-question-map.mjs';
import {readTimedTemplateQuestionPages} from '../timed-template-question-pages.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const q=['一1','二1','三1','四1'].map(number=>({number,maxScore:2}));
const photos=['left','center','right','title'];
test('双页整卷从清单还原张号，尾部单页不虚构题目',async()=>{
  const plan=sheetAssignments(q,photos,7);
  const ok={q1:1,q2:1,q3:2,q4:3};
  assert.deepEqual(plan.order.at(-1),{sheet:4,printed:[7]});
  assert.deepEqual(plan.protocol.outputContract.properties.q1.enum,[0,1,2,3,4]);
  const out=await plan.generate(async()=>ok);
  assert.deepEqual(out.pages.map(p=>p.questionNumbers),[['一1','二1'],['三1'],['四1'],[]]);
  for(const change of [{q1:0},{q3:4},{q4:6},{q4:'3'},{q5:2}]){
    await assert.rejects(plan.generate(async()=>({...ok,...change})));
  }
  const audit=await auditSheetStarts({rubric:{documents:[{questions:q}]},templateImages:photos,
    photos:plan.order,runTask:async({pageProtocol})=>{
      assert.deepEqual(pageProtocol.outputContract.properties.items.items.properties.sheet.enum,[0,1,2,3,4]);
      return {items:[1,1,2,3].map((sheet,i)=>({id:i+1,sheet,stem:'独立印刷题干'}))};
    }});
  assert.deepEqual(out,audit);
});
test('OCR 进程异常可分类且不暴露文件路径',async()=>{
  const cacheDir=await fs.mkdtemp(path.join(os.tmpdir(),'ocr-safe-'));
  try{
    await assert.rejects(readTimedTemplateQuestionPages(['private.jpg'],'a'.repeat(64),{cacheDir,ocr:path.join(cacheDir,'absent')}),
      e=>e.code==='template_ocr_unavailable'&&e.reason==='executable_missing'&&!e.message.includes('private'));
    assert.deepEqual(await fs.readdir(cacheDir),[]);
  }finally{await fs.rm(cacheDir,{recursive:true,force:true});}
});
