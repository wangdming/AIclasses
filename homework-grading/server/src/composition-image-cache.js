import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {orderCompositionNotes} from './composition-note-order.js';

const rendererVersion='composition-marked-v7-inline-notes';
const isMissing=error=>error?.code==='ENOENT';
const sharedRenderGate={running:0,tail:Promise.resolve()};

export function createCompositionImageCache({imageDir,render,maxQueue=8,gate=sharedRenderGate}){
  const inflight=new Map();
  const fileFor=(photo,notes)=>{
    const ordered=orderCompositionNotes(notes);
    const digest=crypto.createHash('sha256').update(JSON.stringify({rendererVersion,
      source:photo.upload_sha256||[photo.image_file,photo.file_size,photo.file_mtime],
      notes:ordered.map(note=>[note.id,note.note,note.teacher_note,note.category,note.source,note.anchor])})).digest('hex');
    return path.join(imageDir,`composition-marked-${photo.id}-${digest}.png`);
  };
  const exists=async file=>fs.stat(file).then(stat=>stat.isFile(),error=>{if(isMissing(error))return false;throw error;});
  const get=async(photo,notes)=>{
    const output=fileFor(photo,notes);
    if(await exists(output))return output;
    if(inflight.has(output))return inflight.get(output);
    if(gate.running>=maxQueue)throw Object.assign(new Error('旁批图片生成任务较多，请稍后重试'),{status:503,retryAfter:3});
    gate.running++;
    const before=gate.tail;
    const work=(async()=>{
      const temporary=output+'.'+crypto.randomUUID()+'.tmp';
      try{
        await before;
        if(await exists(output))return output;
        const buffer=await render(await fs.readFile(photo.image_file),orderCompositionNotes(notes));
        await fs.writeFile(temporary,buffer,{mode:0o600,flag:'wx'});
        await fs.rename(temporary,output);
        const prefix=`composition-marked-${photo.id}-`;
        const files=await fs.readdir(imageDir);
        const prior=await Promise.all(files.filter(name=>name.startsWith(prefix)&&name.endsWith('.png')&&name!==path.basename(output))
          .map(async name=>({name,stat:await fs.stat(path.join(imageDir,name)).catch(()=>null)})));
        const expired=prior.filter(entry=>entry.stat&&Date.now()-entry.stat.mtimeMs>60*60*1000)
          .sort((a,b)=>b.stat.mtimeMs-a.stat.mtimeMs).slice(3);
        await Promise.all(expired.map(entry=>fs.rm(path.join(imageDir,entry.name),{force:true}).catch(()=>{})));
        return output;
      }finally{
        await fs.rm(temporary,{force:true}).catch(()=>{});
        inflight.delete(output);gate.running--;
      }
    })();
    inflight.set(output,work);
    gate.tail=work.catch(()=>{});
    return work;
  };
  const removePhoto=async photoId=>{
    const prefix=`composition-marked-${photoId}-`;
    const files=await fs.readdir(imageDir).catch(error=>{if(isMissing(error))return [];throw error;});
    await Promise.all(files.filter(name=>name.startsWith(prefix)&&name.endsWith('.png'))
      .map(name=>fs.rm(path.join(imageDir,name),{force:true})));
  };
  return {get,fileFor,removePhoto,snapshot:()=>({rendering:gate.running})};
}
