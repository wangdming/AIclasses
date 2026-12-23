import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {downloadTimedImages} from '../timed-image-download.mjs';

test('bounded downloads preserve page order and verify exact bytes',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'timed-download-test-'));
  try{
    const content=[Buffer.from('first'),Buffer.from('second'),Buffer.from('third')];
    let active=0,peak=0;
    const items=content.map((data,index)=>({url:String(index),byteSize:data.length,
      sha256:crypto.createHash('sha256').update(data).digest('hex')}));
    const result=await downloadTimedImages({items,dir,concurrency:2,fetchImage:async url=>{
      active++;peak=Math.max(peak,active);
      await new Promise(resolve=>setTimeout(resolve,url==='0'?20:5));active--;
      return new Response(content[Number(url)]);
    }});
    assert.equal(peak,2);
    assert.deepEqual(await Promise.all(result.paths.map(file=>fs.readFile(file))),content);
    assert.equal(result.byteCount,content.reduce((sum,item)=>sum+item.length,0));
    await assert.rejects(()=>downloadTimedImages({items:[{...items[0],sha256:'0'.repeat(64)}],dir,
      start:10,fetchImage:async()=>new Response(content[0])}),/校验失败/);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});
