import test from 'node:test';
import assert from 'node:assert/strict';
import {directUpload,offerObject} from '../src/oss-transport.js';
import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import os from 'node:os';

const url='https://example-school-assets.oss-cn-shanghai.aliyuncs.com/';
const bytes=Buffer.from('synthetic');
const sha256=crypto.createHash('sha256').update(bytes).digest('hex');
const id=crypto.randomUUID(),teacher=crypto.randomUUID(),classId=crypto.randomUUID();
const grant={url,fields:{key:'production/staging/'+'a'.repeat(64)}};
process.env.WSWY_OSS_TRANSPORT='read,write';
test('分块暂存绑定教师、班级、路径和摘要。一次性提交经过真实 JSON 与 Multer 中间件',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'oss-transfer-'));
  const job=path.join(dir,'.timed-pdf-'+id);
  await fs.mkdir(job);
  await fs.writeFile(path.join(job,'job.json'),JSON.stringify({id,teacherId:teacher,status:'uploading',
    chunkCount:1,sourceBytes:bytes.length,createdAt:Date.now(),subject:'chinese'}));
  const app=express();let count=0,corrupt=false;
  app.use(express.json());
  app.use(async(req,res,next)=>{
    req.ossClass=req.get('school')||classId;req.teacherId=req.get('actor')||teacher;
    if(!await directUpload(req,res,null,dir,async action=>action==='issue'?grant:corrupt?Buffer.alloc(bytes.length):bytes))next();
  });
  app.use(multer().single('file'),async(req,res)=>{
    const data=await fs.readFile(req.file.path);count++;res.json({same:data.equals(bytes),sha:req.body.sha256});
  });
  const server=app.listen(0,'127.0.0.1');
  t.after(async()=>{server.close();await fs.rm(dir,{recursive:true,force:true});});
  await new Promise(r=>server.once('listening',r));
  const post=(mode,body,more={},index=0)=>fetch('http://127.0.0.1:'+server.address().port+
    '/timed-homework/derived-pdf-conversions/'+id+'/chunks/'+index,{method:'POST',body:JSON.stringify(body),
    headers:{'x-wswy-transfer':mode,'content-type':'application/json',...more}});
  const issue=()=>post('issue',{name:'chunk.bin',sha256,size:bytes.length,fields:{sha256}}).then(x=>x.json());
  const {ticket}=await issue();assert.ok(ticket);
  for(const extra of [{school:'other'},{actor:'other'}])assert.equal((await post('commit',{ticket},extra)).status,503);
  assert.equal((await post('commit',{ticket},{},1)).status,503);
  assert.deepEqual(await (await post('commit',{ticket})).json(),{same:true,sha:sha256});
  assert.equal((await post('commit',{ticket})).status,503);
  corrupt=true;
  assert.equal((await post('commit',{ticket:(await issue()).ticket})).headers.get('x-wswy-transfer'),'fallback');
  assert.equal(count,1);
});
test('旧客户端、跨班和 worker 不签发对象地址，签名失败原路读图',async()=>{
  const req={method:'GET',get:()=>'read',teacherId:teacher,ossClass:classId};
  const file='/var/lib/eshuxiushi-grading/class-images/'+classId+'/photo.jpg';
  let n=0;
  for(const attrs of [{isWorker:true},{ossClass:'other'},{get:()=>null},{}]){
    assert.equal(await offerObject({...req,...attrs},{},file,'image/jpeg',async()=>{n++;throw Error();}),false);
  }
  assert.equal(n,1);
});
