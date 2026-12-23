import fs from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {validAnchor,wholeRect,viewRects,answerRects,sourceRows,columnRows} from './answer-ink.js';
import {renderTimedMarkedImage} from './timed-marked-image.js';

export function displayRegions(cuts,width,height){
  if(cuts.length<2)return [wholeRect];
  return viewRects(cuts.map(r=>({x:r.left/width,y:r.top/height,w:r.width/width,
    h:r.height/height,rotation:r.rotation||0})));
}
export function pageRegions(manifest,photo){
  const page=manifest?.find(p=>p.groupNo===photo.group_no&&p.sequenceNo===photo.sequence_no);
  return page?.pageMode==='whole-v1'?viewRects(page.viewRegions):null;
}
async function writeView(file,data){
  const temp=file+'.'+randomUUID();
  try{
    await fs.writeFile(temp,data,{mode:0o600,flag:'wx'});
    await fs.rename(temp,file);
  }finally{await fs.rm(temp,{force:true});}
}
// Upright top and bottom only. One dark sample protects margin annotations.
// Keep the original for grading, hash checks and reversible placements.
export function sheetBounds(sample,width,height,sideways=false){
  const {data,width:w,height:h}=sample,span=sideways?w:h;
  let first=span,last=-1;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    if(data[y*w+x]>=230)continue;
    const pos=sideways?x:y;
    first=Math.min(first,pos);last=Math.max(last,pos);
  }
  if(last-first+1<span*.18)return wholeRect;
  const length=sideways?width:height,pad=Math.ceil(span*.016)+1;
  const start=first>=span*.08?Math.floor((first-pad)*length/span):0;
  const end=span-last-1>=span*.08?Math.ceil((last+1+pad)*length/span):length;
  if(start<=0&&end>=length)return wholeRect;
  return sideways?{...wholeRect,x:start/length,w:(end-start)/length}:
    {...wholeRect,y:start/length,h:(end-start)/length};
}
export async function sheetPreview(file,rotation=0){
  const sideways=rotation===90||rotation===270;
  const dir=file+'.views',base='sheet-v1-'+(sideways?'x':'y'),stem=dir+'/'+base;
  try{
    const rect=JSON.parse(await fs.readFile(stem+'.json','utf8'));
    if(validAnchor(rect)){
      const cropped=rect.w<1||rect.h<1;
      if(cropped)await fs.access(stem+'.jpg');
      return {rect,base,cropped};
    }
  }catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
  const image=sharp(file,{limitInputPixels:40000000}).autoOrient();
  const meta=await image.metadata();
  const {width,height}=meta.autoOrient??meta;
  const {data,info}=await image.clone().resize({width:1200,height:1500,fit:'inside',
    withoutEnlargement:true}).flatten({background:'#fff'}).greyscale().raw().toBuffer({resolveWithObject:true});
  const rect=sheetBounds({data,width:info.width,height:info.height},width,height,sideways);
  if(!validAnchor(rect))throw new Error('预览范围无效');
  const cropped=rect.w<1||rect.h<1;
  await fs.mkdir(dir,{mode:0o700,recursive:true});
  if(cropped){
    const bytes=await image.extract({left:Math.round(rect.x*width),top:Math.round(rect.y*height),
      width:Math.round(rect.w*width),height:Math.round(rect.h*height)})
      .flatten({background:'#fff'}).jpeg({quality:95,chromaSubsampling:'4:4:4'}).toBuffer();
    await writeView(stem+'.jpg',bytes);
  }
  await writeView(stem+'.json',JSON.stringify(rect));
  return {rect,base,cropped};
}
export async function prepareSheet(file,rotation){
  try{return await sheetPreview(file,rotation);}
  catch(error){
    console.warn('整张预览生成失败，保留原图',error.code||'preview_failed');
    return null;
  }
}
// The two cached crops were created in scanner order, before page matching.
function columnIndex(rects,i){
  const source=rects[i].sourcePanel;
  return rects.length===2&&(source===0||source===1)?source:i;
}
export async function prepareColumns(file,rects){
  if(rects.length===1)return;
  const {width,height}=await sharp(file,{limitInputPixels:40000000}).metadata();
  await fs.mkdir(file+'.views',{mode:0o700,recursive:true});
  for(const [i,r] of rects.entries()){
    const left=Math.round(width*r.x),top=Math.round(height*r.y);
    const data=await sharp(file,{limitInputPixels:40000000}).extract({left,top,
      width:Math.round(width*(r.x+r.w))-left,height:Math.round(height*(r.y+r.h))-top})
      .jpeg({quality:94}).toBuffer();
    await writeView(file+'.views/'+columnIndex(rects,i)+'.jpg',data);
  }
}
export async function rawColumn(file,rects,i){
  if(!Number.isInteger(i)||!rects?.[i])throw Object.assign(new Error('分栏不存在'),{status:404});
  if(rects.length===1)return fs.readFile(file);
  const read=()=>fs.readFile(file+'.views/'+columnIndex(rects,i)+'.jpg');
  try{return await read();}catch(e){
    if(e.code!=='ENOENT')throw e;
    await prepareColumns(file,rects);
    return read();
  }
}
export async function markedColumn(file,rects,i,rows,{viewRotation=0,compositionGrade=null,zones=null,totalScore=null}={}){
  const cuts=answerRects(rects,zones);
  if(!Number.isInteger(i)||!cuts[i])throw Object.assign(new Error('分栏不存在'),{status:404});
  const adjusted=cuts[i]!==rects[i];
  rects=cuts;
  const local=columnRows(sourceRows(rows,rects,zones),rects,i);
  const grade=local.some(r=>r.is_composition&&!r.secondary)?compositionGrade:null;
  const angle=(rects[i].rotation+viewRotation)%360;
  const cover=i===0?totalScore:null;
  const dir=file+'.views',prefix=i+'-'+viewRotation+'-';
  const digest=createHash('sha256').update(JSON.stringify([rects,local,grade,cover,angle,'cover-ink-v5'])).digest('hex');
  const key=prefix+digest+'-';
  const entries=(await fs.readdir(dir).catch(()=>[])).filter(n=>n.startsWith(prefix)&&n.endsWith('.png'));
  for(const entry of entries){
    if(!entry.startsWith(key))continue;
    const m=/^(\d+)x(\d+)-([a-f0-9]{64})\.png$/.exec(entry.slice(key.length));
    if(!m)continue;
    const bytes=await fs.readFile(dir+'/'+entry).catch(()=>null);
    if(bytes&&createHash('sha256').update(bytes).digest('hex')===m[3])
      return {image:bytes,photoWidth:Number(m[1]),photoHeight:Number(m[2])};
  }
  let image;
  if(cuts[i]&&adjusted&&Number.isInteger(i)){
    const r=cuts[i],photo=sharp(file,{limitInputPixels:40000000});
    const {width,height}=await photo.metadata();
    const left=Math.round(width*r.x),top=Math.round(height*r.y);
    image=await photo.extract({left,top,width:Math.round(width*(r.x+r.w))-left,
      height:Math.round(height*(r.y+r.h))-top}).jpeg({quality:94}).toBuffer();
  }else image=await rawColumn(file,rects,i);
  const render=()=>renderTimedMarkedImage(image,local,{includeLayout:true,deductionOnly:true,
    compositionGrade:grade,viewRotation:angle,totalScore:cover});
  const result=await render();
  if(viewRotation)return result;
  const name=key+result.photoWidth+'x'+result.photoHeight+'-'+createHash('sha256').update(result.image).digest('hex')+'.png';
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  await writeView(dir+'/'+name,result.image);
  for(const n of entries)if(n!==name)await fs.rm(dir+'/'+n,{force:true});
  return result;
}
export async function saveMarkedColumns(file,rects,rows,options){
  for(let i=0;i<rects.length;i++)await markedColumn(file,rects,i,rows,options);
}
