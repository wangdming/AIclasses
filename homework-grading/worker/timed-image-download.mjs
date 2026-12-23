import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {createWriteStream} from 'node:fs';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';

const extension=header=>header.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'png':
  header.toString('ascii',0,4)==='RIFF'&&header.toString('ascii',8,12)==='WEBP'?'webp':'jpg';

export async function downloadTimedImages({items,dir,fetchImage,concurrency=4,start=0}){
  if(!Number.isInteger(concurrency)||concurrency<1||concurrency>8)throw new Error('照片下载并发无效');
  const paths=new Array(items.length);let next=0,bytesTotal=0,firstError=null;
  await Promise.all(Array.from({length:Math.min(concurrency,items.length)},async()=>{
    while(!firstError&&next<items.length){
      const index=next++,item=items[index],number=start+index+1;
      const temporary=path.join(dir,`page-${String(number).padStart(4,'0')}.part`);
      let size=0,header=Buffer.alloc(0);
      const digest=crypto.createHash('sha256');
      try{
        const response=await fetchImage(item.url);
        if(!response?.body)throw new Error(`第 ${number} 张照片未返回内容`);
        const inspect=new Transform({transform(chunk,_encoding,callback){
          size+=chunk.length;
          if(size>25*1024*1024||item.byteSize&&size>item.byteSize)return callback(new Error(`第 ${number} 张照片大小无效`));
          if(header.length<12)header=Buffer.concat([header,chunk.subarray(0,12-header.length)]);
          digest.update(chunk);callback(null,chunk);
        }});
        await pipeline(Readable.fromWeb(response.body),inspect,
          createWriteStream(temporary,{flags:'wx',mode:0o600}));
        if(!size||item.byteSize&&size!==item.byteSize||item.sha256&&digest.digest('hex')!==item.sha256)
          throw new Error(`第 ${number} 张照片校验失败`);
        const final=path.join(dir,`page-${String(number).padStart(4,'0')}.${extension(header)}`);
        await fs.rename(temporary,final);paths[index]=final;bytesTotal+=size;
      }catch(error){await fs.rm(temporary,{force:true}).catch(()=>{});firstError??=error;}
    }
  }));
  if(firstError)throw firstError;
  return {paths,byteCount:bytesTotal};
}
