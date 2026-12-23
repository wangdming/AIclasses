import {spawnSync} from 'node:child_process';
import path from 'node:path';
import sharp from 'sharp';

export function parseCompositionPhotoRotation(output){
  const degrees=Number(/Rotate:\s*(90|270)/.exec(output||'')?.[1]);
  const confidence=Number(/Orientation confidence:\s*([\d.]+)/.exec(output||'')?.[1]);
  if(![90,270].includes(degrees)||!Number.isFinite(confidence)||confidence<2)return 0;
  return degrees===270?90:-90;
}

export async function orientCompositionPhoto(file,directory,label,{platform=process.platform,run=spawnSync}={}){
  if(platform!=='linux')return {file,rotation:0};
  const meta=await sharp(file).metadata();
  if(meta.orientation&&meta.orientation!==1||!meta.width||!meta.height||meta.width<meta.height*1.15)
    return {file,rotation:0};
  const osd=run('tesseract',[file,'stdout','--psm','0'],
    {encoding:'utf8',timeout:20000,maxBuffer:128*1024});
  if(osd.error||osd.status!==0)return {file,rotation:0};
  const rotation=parseCompositionPhotoRotation(osd.stdout);
  if(!rotation)return {file,rotation:0};
  const corrected=path.join(directory,`composition-upright-${label}.png`);
  await sharp(file).autoOrient().rotate(rotation===90?270:90).png().toFile(corrected);
  return {file:corrected,rotation};
}
