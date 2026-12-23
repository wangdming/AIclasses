import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';

export function createCompositionThumbnails(imageDir){
  const pending=new Map();
  const filename=id=>path.join(imageDir,`composition-thumb-${id}.jpg`);
  async function ensure(photo){
    const target=filename(photo.id);
    if(pending.has(photo.id))return pending.get(photo.id);
    const work=(async()=>{
      if(!photo.image_file)throw Object.assign(new Error('原图不存在'),{code:'ENOENT'});
      await fs.access(photo.image_file);
      try{await fs.access(target);return target;}catch(error){if(error.code!=='ENOENT')throw error;}
      const temporary=`${target}.${crypto.randomUUID()}.tmp`;
      try{
        await sharp(photo.image_file,{limitInputPixels:40000000}).rotate().resize({width:240,height:240,fit:'inside',withoutEnlargement:true}).jpeg({quality:68}).toFile(temporary);
        await fs.chmod(temporary,0o600);
        await fs.rename(temporary,target);
      }finally{await fs.rm(temporary,{force:true});}
      return target;
    })();
    pending.set(photo.id,work);
    try{return await work;}finally{pending.delete(photo.id);}
  }
  async function remove(id){await fs.rm(filename(id),{force:true});}
  return {ensure,remove};
}
