import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import sharp from 'sharp';

const dir=path.dirname(fileURLToPath(import.meta.url));
const orientations=[['up',0],['right',90],['left',270]];
const finite=value=>Number.isFinite(value)&&value>=0&&value<=1;

export function parseTesseractTsv(tsv,{orientation,base,width,height,region}){
  const lines=tsv.trim().split(/\r?\n/);
  const header=lines.shift()?.split('\t')||[];
  const index=Object.fromEntries(header.map((key,i)=>[key,i]));
  if(!['text','conf','left','top','width','height'].every(key=>key in index))throw new Error('Tesseract TSV 缺少必要字段');
  const records=[];
  for(const line of lines){
    const cells=line.split('\t');
    const value=cells.slice(index.text).join('\t').trim();
    const score=Number(cells[index.conf]);
    const left=Number(cells[index.left]),top=Number(cells[index.top]);
    const wordWidth=Number(cells[index.width]),wordHeight=Number(cells[index.height]);
    if(!value||!Number.isFinite(score)||score<0||![left,top,wordWidth,wordHeight].every(Number.isFinite))continue;
    const x=left/width,y=top/height,w=wordWidth/width,h=wordHeight/height;
    const mapped=orientation==='right'?{x:y,y:1-x-w,w:h,h:w}:
      orientation==='left'?{x:1-y-h,y:x,w:h,h:w}:{x,y,w,h};
    const box={x:base.x+mapped.x*base.w,y:base.y+mapped.y*base.h,
      w:mapped.w*base.w,h:mapped.h*base.h};
    if(Object.values(box).every(Number.isFinite))records.push({text:value,score,orientation,box,...(region?{region}:{})});
  }
  return records;
}

function validBox(box){
  return box&&['x','y','w','h'].every(key=>finite(box[key]))&&box.w>0&&box.h>0&&
    box.x+box.w<=1.001&&box.y+box.h<=1.001;
}

async function tesseractOcr(imagePath,boxes){
  const source=await sharp(imagePath).rotate().png().toBuffer({resolveWithObject:true});
  const image=source.data,{width,height}=source.info;
  const areas=[{input:image,base:{x:0,y:0,w:1,h:1},region:null}];
  for(const region of ['region1','region2']){
    const box=boxes?.[region];if(!validBox(box))continue;
    const x=Math.max(0,box.x-.025),y=Math.max(0,box.y-.025);
    const right=Math.min(1,box.x+box.w+.025),bottom=Math.min(1,box.y+box.h+.025);
    const leftPx=Math.floor(x*width),topPx=Math.floor(y*height);
    const rightPx=Math.min(width,Math.ceil(right*width)),bottomPx=Math.min(height,Math.ceil(bottom*height));
    const input=await sharp(image).extract({left:leftPx,top:topPx,
      width:rightPx-leftPx,height:bottomPx-topPx}).png().toBuffer();
    areas.push({input,base:{x:leftPx/width,y:topPx/height,
      w:(rightPx-leftPx)/width,h:(bottomPx-topPx)/height},region});
  }
  const records=[];
  for(const area of areas){
    for(const [orientation,angle] of orientations){
      const rotated=angle?await sharp(area.input).rotate(angle).png().toBuffer({resolveWithObject:true}):
        {data:area.input,info:await sharp(area.input).metadata()};
      const pageMode=area.region?'6':'11';
      const run=spawnSync('tesseract',['stdin','stdout','-l','chi_sim+eng','--psm',pageMode,'tsv'],
        {input:rotated.data,encoding:'utf8',timeout:60000,maxBuffer:8*1024*1024});
      if(run.error||run.status!==0)throw new Error(run.error?.code==='ETIMEDOUT'?'Tesseract 识别超时':'Tesseract 识别失败');
      records.push(...parseTesseractTsv(run.stdout,{orientation,base:area.base,
        width:rotated.info.width,height:rotated.info.height,region:area.region}));
    }
  }
  return records;
}

export async function recognizeTimedOcr(imagePath,boxes,{platform=process.platform}={}){
  if(platform==='darwin'){
    const run=spawnSync('swift',[path.join(dir,'timed-ocr.swift'),imagePath,JSON.stringify(boxes)],
      {encoding:'utf8',timeout:60000,maxBuffer:4*1024*1024});
    if(run.error||run.status!==0)return {toolName:'Apple Vision',observations:[],error:'Apple Vision 识别未完成'};
    try{return {toolName:'Apple Vision',observations:JSON.parse(run.stdout),error:null};}
    catch{return {toolName:'Apple Vision',observations:[],error:'Apple Vision 结果格式无效'};}
  }
  if(platform==='linux'){
    try{return {toolName:'Tesseract',observations:await tesseractOcr(imagePath,boxes),error:null};}
    catch(error){return {toolName:'Tesseract',observations:[],error:error.message};}
  }
  return {toolName:'未配置',observations:[],error:'当前平台没有可用的 OCR 后端'};
}
