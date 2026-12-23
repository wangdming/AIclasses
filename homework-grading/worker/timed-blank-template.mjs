import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import os from 'node:os';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {PDFDocument} from 'pdf-lib';

const exec=promisify(execFile);
const label='姓名：__________ 学号：__________';

export async function prepareBlankTemplatePdf(input,type,tempDir){
  if(type==='pdf')return input;
  if(!['doc','docx'].includes(type))throw new Error('仅支持 PDF 或 Word 文档');
  const source=path.join(tempDir,'source.'+type);
  await fs.writeFile(source,input,{mode:0o600});
  await exec('libreoffice',['-env:UserInstallation=file://'+path.join(tempDir,'lo-profile'),
    '--headless','--convert-to','pdf:writer_pdf_Export','--outdir',tempDir,source],{timeout:90000,maxBuffer:1024*1024});
  const converted=await fs.readFile(path.join(tempDir,'source.pdf'));
  if(!converted.subarray(0,5).equals(Buffer.from('%PDF-')))throw new Error('Word 转 PDF 失败');
  if(converted.length>50*1024*1024)throw new Error('转换后的 PDF 超过 50 MiB');
  return converted;
}

export async function renderBlankTemplateFirstPage(pdf){
  const document=await PDFDocument.load(pdf,{ignoreEncryption:false});
  const pageCount=document.getPageCount();
  if(pageCount<1||pageCount>200)throw new Error('试卷页数须为 1 至 200 页');
  const tempDir=await fs.mkdtemp(path.join(os.tmpdir(),'timed-blank-render-'));
  try{
    const input=path.join(tempDir,'source.pdf'),prefix=path.join(tempDir,'first');
    await fs.writeFile(input,pdf,{mode:0o600});
    await exec('pdftoppm',['-f','1','-l','1','-singlefile','-scale-to','1800',
      '-jpeg','-jpegopt','quality=90',input,prefix],{timeout:60000,maxBuffer:1024*1024});
    const image=await fs.readFile(prefix+'.jpg');
    const bitmap=await loadImage(image),canvas=createCanvas(bitmap.width,bitmap.height);
    canvas.getContext('2d').drawImage(bitmap,0,0);
    return {canvas,image,pageCount};
  }finally{await fs.rm(tempDir,{recursive:true,force:true});}
}

export function validBlankTemplatePlacement(box){
  return box&&['x','y','w','h'].every(key=>Number.isFinite(box[key]))&&
    box.x>=0.02&&box.x<=0.6&&box.y>=0.015&&box.y<=0.38&&
    box.w>=0.35&&box.w<=0.9&&box.h>=0.025&&box.h<=0.12&&
    box.x+box.w<=0.98&&box.y+box.h<=0.44;
}

export function inspectBlankTemplatePlacement(canvas,box){
  if(!validBlankTemplatePlacement(box))return {ok:false,reasonCode:'out_of_bounds',darkRatio:null};
  const x=Math.floor(box.x*canvas.width),y=Math.floor(box.y*canvas.height);
  const width=Math.max(1,Math.floor(box.w*canvas.width)),height=Math.max(1,Math.floor(box.h*canvas.height));
  const data=canvas.getContext('2d').getImageData(x,y,width,height).data;
  let dark=0,total=0;
  for(let i=0;i<data.length;i+=16){
    const gray=(data[i]+data[i+1]+data[i+2])/3;
    if(gray<145)dark++;
    total++;
  }
  const darkRatio=total>0?dark/total:1;
  return {ok:total>0&&darkRatio<0.008,
    reasonCode:total>0&&darkRatio<0.008?null:'content_overlap',
    darkRatio:Number(darkRatio.toFixed(6))};
}

export function blankTemplateAreaIsClear(canvas,box){
  return inspectBlankTemplatePlacement(canvas,box).ok;
}

export function blankTemplateClearCandidates(canvas){
  const candidates=[];
  for(const y of [0.02,0.04,0.06,0.08,0.1]){
    for(const x of [0.12,0.2,0.28,0.36]){
      const box={x,y,w:0.35,h:0.035};
      if(inspectBlankTemplatePlacement(canvas,box).ok)candidates.push(box);
      if(candidates.length===8)return candidates;
    }
  }
  return candidates;
}

export async function addBlankTemplateFields(pdf,box){
  if(!validBlankTemplatePlacement(box))throw new Error('填写区域位置无效');
  const document=await PDFDocument.load(pdf,{ignoreEncryption:false});
  const page=document.getPage(0),size=page.getSize();
  const availableWidth=box.w*size.width,availableHeight=box.h*size.height;
  const height=Math.min(30,availableHeight,availableWidth/14.4);
  if(height<14)throw new Error('填写区域过小，无法清晰打印');
  const imageCanvas=createCanvas(1440,100),ctx=imageCanvas.getContext('2d');
  ctx.clearRect(0,0,1440,100);ctx.fillStyle='#111';
  ctx.font='80px "PingFang SC", "WenQuanYi Zen Hei", sans-serif';
  ctx.textBaseline='middle';ctx.fillText(label,12,50);
  const image=await document.embedPng(imageCanvas.toBuffer('image/png'));
  page.drawImage(image,{x:box.x*size.width,y:(1-box.y)*size.height-height,
    width:height*14.4,height});
  return Buffer.from(await document.save());
}
