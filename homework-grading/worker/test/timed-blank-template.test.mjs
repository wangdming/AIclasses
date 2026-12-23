import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
import {renderBlankTemplateFirstPage,validBlankTemplatePlacement,
  blankTemplateAreaIsClear,inspectBlankTemplatePlacement,blankTemplateClearCandidates,
  addBlankTemplateFields} from '../timed-blank-template.mjs';

const box={x:0.07,y:0.055,w:0.65,h:0.045};
async function samplePdf({occupied=false,blockedTop=false}={}){
  const pdf=await PDFDocument.create(),page=pdf.addPage([595,842]);
  const font=await pdf.embedFont(StandardFonts.Helvetica);
  page.drawText('Unit 5 Exam',{x:230,y:740,size:20,font});
  if(occupied)page.drawRectangle({x:50,y:765,width:300,height:14,color:rgb(0,0,0)});
  if(blockedTop)page.drawRectangle({x:0,y:700,width:595,height:142,color:rgb(0,0,0)});
  return Buffer.from(await pdf.save());
}

test('空白位置只允许第一页标题附近的可打印矩形',()=>{
  assert.equal(validBlankTemplatePlacement(box),true);
  assert.equal(validBlankTemplatePlacement({...box,y:0.6}),false);
  assert.equal(validBlankTemplatePlacement({...box,w:0.2}),false);
  assert.equal(validBlankTemplatePlacement({...box,x:0.6}),false);
});

test('补充填写区保留原 PDF 页数并在第一页落字',async()=>{
  const original=await samplePdf(),before=await renderBlankTemplateFirstPage(original);
  assert.equal(before.pageCount,1);
  const title=before.canvas.getContext('2d').getImageData(450,170,400,100).data;
  assert.ok(Array.from({length:title.length/4},(_,i)=>title[i*4]<150).some(Boolean),'PDF 标题必须实际渲染给 Agent');
  assert.equal(blankTemplateAreaIsClear(before.canvas,box),true);
  const output=await addBlankTemplateFields(original,box);
  const loaded=await PDFDocument.load(output);
  assert.equal(loaded.getPageCount(),1);
  assert.ok(output.length>original.length);
  const after=await renderBlankTemplateFirstPage(output);
  assert.equal(blankTemplateAreaIsClear(after.canvas,box),false);
});

test('已有内容的矩形不会被当成可用空白',async()=>{
  const rendered=await renderBlankTemplateFirstPage(await samplePdf({occupied:true}));
  assert.equal(blankTemplateAreaIsClear(rendered.canvas,box),false);
  const check=inspectBlankTemplatePlacement(rendered.canvas,box);
  assert.equal(check.reasonCode,'content_overlap');
  assert.ok(check.darkRatio>=0.008);
  assert.equal(inspectBlankTemplatePlacement(rendered.canvas,{...box,x:0.65}).reasonCode,'out_of_bounds');
});

test('重新定位只提供通过像素检查的候选区域',async()=>{
  const clear=await renderBlankTemplateFirstPage(await samplePdf({occupied:true}));
  const candidates=blankTemplateClearCandidates(clear.canvas);
  assert.ok(candidates.length>0&&candidates.length<=8);
  assert.ok(candidates.every(candidate=>inspectBlankTemplatePlacement(clear.canvas,candidate).ok));
  const blocked=await renderBlankTemplateFirstPage(await samplePdf({blockedTop:true}));
  assert.equal(blankTemplateClearCandidates(blocked.canvas).length,0);
});
