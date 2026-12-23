import {finalizePdf,submitPdf,recoverPdfJobs} from './pdf-queue.js';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import {constants,createReadStream} from 'node:fs';
import path from 'node:path';
import {execFile as callback} from 'node:child_process';
import {promisify} from 'node:util';
import multer from 'multer';
import sharp from 'sharp';

const execFile=promisify(callback);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha=/^[0-9a-f]{64}$/;
const chunkBytes=8*1024*1024,maxSourceBytes=150*1024*1024;
const maxPageBytes=25*1024*1024,maxOutputBytes=256*1024*1024;
const lifetimeMs=7*24*60*60*1000;
const dirFor=(imageDir,id)=>path.join(imageDir,'.composition-pdf-'+id);
const fail=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(error=>{
  if(!error.status)console.error('composition PDF conversion failed',error);
  res.status(error.status||500).json({error:error.status?error.message:'PDF 转换暂不可用'});
});
async function hashFile(file,algorithm='sha256'){
  const hash=crypto.createHash(algorithm);
  for await(const bytes of createReadStream(file))hash.update(bytes);
  return hash.digest('hex');
}
const hashBytes=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function save(job){
  const temporary=path.join(job.dir,'job.json.new');
  await fs.writeFile(temporary,JSON.stringify(job),{mode:0o600});
  await fs.rename(temporary,path.join(job.dir,'job.json'));
}
const read=async dir=>JSON.parse(await fs.readFile(path.join(dir,'job.json'),'utf8'));
const locks=new Map();
async function locked(id,run){
  const previous=locks.get(id)||Promise.resolve();let release;
  const barrier=new Promise(resolve=>{release=resolve;});locks.set(id,barrier);
  await previous;
  try{return await run();}finally{release();if(locks.get(id)===barrier)locks.delete(id);}
}

export async function convertCompositionPdfJob(job){
  const work=path.join(job.dir,'work');
  try{
    job.status='processing';job.progress=0;await save(job);
    await fs.rm(work,{recursive:true,force:true});await fs.mkdir(work,{mode:0o700});
    for(const name of (await fs.readdir(job.dir)).filter(name=>/^page-\d+\.jpg$/.test(name)))
      await fs.rm(path.join(job.dir,name),{force:true});
    const header=Buffer.alloc(5),handle=await fs.open(job.source,'r');
    try{await handle.read(header,0,5,0);}finally{await handle.close();}
    if(!header.equals(Buffer.from('%PDF-')))fail('文件内容不是 PDF');
    const {stdout}=await execFile('pdfinfo',[job.source],{timeout:30000,maxBuffer:1024*1024});
    const sourcePages=Number(/^Pages:\s*(\d+)/m.exec(stdout)?.[1]);
    if(!Number.isInteger(sourcePages)||sourcePages<1||sourcePages>150)fail('PDF 须为 1 至 150 页');
    job.sourcePages=sourcePages;
    const [sourceSha256,sourceSha1]=await Promise.all([hashFile(job.source),hashFile(job.source,'sha1')]);
    if(sourceSha256!==job.sourceSha256)fail('PDF 原件哈希不一致');
    await save(job);
    await execFile('pdftoppm',['-r','216','-jpeg','-jpegopt','quality=88',
      job.source,path.join(work,'source')],{timeout:900000,maxBuffer:1024*1024});
    const sources=(await fs.readdir(work)).filter(name=>/^source-\d+\.jpg$/.test(name))
      .sort((a,b)=>Number(/-(\d+)\.jpg$/.exec(a)[1])-Number(/-(\d+)\.jpg$/.exec(b)[1]));
    if(sources.length!==sourcePages)fail('PDF 渲染页数不完整');
    const pages=[];let total=0;
    for(const [index,name] of sources.entries()){
      const number=index+1,target=path.join(job.dir,`page-${String(number).padStart(4,'0')}.jpg`);
      await fs.copyFile(path.join(work,name),target,constants.COPYFILE_EXCL);
      await fs.chmod(target,0o600);
      const size=(await fs.stat(target)).size;total+=size;
      if(size<1||size>maxPageBytes||total>maxOutputBytes)fail('PDF 转换后的图片超出大小限制，请拆分文件');
      const info=await sharp(target,{limitInputPixels:40000000}).metadata();
      if(info.format!=='jpeg'||!info.width||!info.height)fail('PDF 页面无法读取');
      pages.push({number,fileName:`${job.baseName}-第${String(number).padStart(3,'0')}页.jpg`,
        fingerprint:crypto.createHash('sha1').update(`${sourceSha1}:${number}`).digest('hex'),
        size,sha256:await hashFile(target),width:info.width,height:info.height,
        name:path.basename(target)});
      job.progress=number;job.outputPages=pages.length;await save(job);
    }
    job.pages=pages;
    await finalizePdf(job);
  }catch(error){
    job.status='failed';job.error=error.status?error.message:'PDF 转换失败，请检查文件是否有效、未加密且未超限';
    console.error('composition PDF job failed',job.id,error);
    await save(job).catch(()=>{});await fs.rm(work,{recursive:true,force:true}).catch(()=>{});
    await fs.rm(job.source,{force:true}).catch(()=>{});
    for(const name of (await fs.readdir(job.dir).catch(()=>[])).filter(name=>/^page-\d+\.jpg$/.test(name)))
      await fs.rm(path.join(job.dir,name),{force:true}).catch(()=>{});
  }
}

export function startCompositionPdfRunner(dataDir){
  recoverPdfJobs(dataDir,'composition',convertCompositionPdfJob,lifetimeMs);
}

export function mountCompositionPdfConversions(app,{db,imageDir}){
  const route='/api/v1/composition-imports/derived-pdf-conversions';
  const upload=multer({storage:multer.diskStorage({destination:imageDir,
    filename:(_req,_file,done)=>done(null,'composition-pdf-chunk-'+crypto.randomUUID()+'.bin')}),
    limits:{fileSize:chunkBytes,files:1,parts:3}}).single('file');
  const owned=async(req,id)=>{
    if(!uuid.test(String(id||'')))fail('转换任务不存在',404);
    let job;try{job=await read(dirFor(imageDir,id));}catch{fail('转换任务不存在',404);}
    if(!req.teacherId||job.teacherId!==req.teacherId||Date.now()-job.createdAt>lifetimeMs)
      fail('转换任务不存在或已过期',404);
    return job;
  };
  app.post(route,wrap(async(req,res)=>{
    if(!req.teacherId)fail('请以教师身份登录',403);
    const {fileName,size,sha256}=req.body||{};
    if(typeof fileName!=='string'||fileName.length>160||/[\\/\0-\x1f]/.test(fileName)||
      !/\.pdf$/i.test(fileName)||!Number.isInteger(size)||size<50||size>maxSourceBytes||
      !sha.test(String(sha256||'')))fail('PDF 文件名、大小或校验值无效');
    const id=crypto.randomUUID(),dir=dirFor(imageDir,id);
    try{
      await fs.mkdir(dir,{mode:0o700});
      const normalizedName=fileName.trim();
      const job={id,dir,source:path.join(dir,'source.pdf'),teacherId:req.teacherId,
        fileName:normalizedName,baseName:normalizedName.replace(/\.pdf$/i,'')||'作文',createdAt:Date.now(),
        sourceSha256:sha256,sourceBytes:size,chunkCount:Math.ceil(size/chunkBytes),
        receivedChunks:[],status:'uploading',progress:0,outputPages:0};
      await save(job);res.status(201).json({id,status:job.status});
    }catch(error){await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});throw error;}
  }));
  app.post(route+'/:id/chunks/:index',upload,wrap(async(req,res)=>{
    try{await locked(req.params.id,async()=>{
      const job=await owned(req,req.params.id),index=Number(req.params.index);
      if(job.status!=='uploading')fail('PDF 原件已提交转换',409);
      if(!Number.isInteger(index)||index<0||index>=job.chunkCount)fail('PDF 分块编号无效');
      if(!req.file)fail('请选择 PDF 分块');
      const size=Math.min(chunkBytes,job.sourceBytes-index*chunkBytes),digest=String(req.body?.sha256||'');
      if(req.file.size!==size||!sha.test(digest)||await hashFile(req.file.path)!==digest)
        fail('PDF 分块内容与校验值不一致');
      const target=path.join(job.dir,'chunk-'+String(index).padStart(4,'0')+'.bin');
      try{await fs.link(req.file.path,target);}catch(error){if(error.code!=='EEXIST')throw error;}
      await fs.chmod(target,0o600);
      const saved=await fs.readFile(target);
      if(saved.length!==size||hashBytes(saved)!==digest)fail('该分块已有不同内容',409);
      if(!job.receivedChunks.includes(index)){
        job.receivedChunks.push(index);job.receivedChunks.sort((a,b)=>a-b);await save(job);
      }
      res.json({index,received:job.receivedChunks.length,total:job.chunkCount});
    });}finally{if(req.file?.path)await fs.rm(req.file.path,{force:true}).catch(()=>{});}
  }));
  app.post(route+'/:id/complete',wrap(async(req,res)=>locked(req.params.id,async()=>{
    const job=await owned(req,req.params.id);
    if(job.status!=='uploading')return res.json({id:job.id,status:job.status});
    if(job.receivedChunks.length!==job.chunkCount||
      job.receivedChunks.some((value,index)=>value!==index))fail('PDF 分块尚未全部保存',409);
    const assembling=path.join(job.dir,'source.assembling');
    const output=await fs.open(assembling,'w',0o600),hash=crypto.createHash('sha256');
    let length=0;
    try{
      for(let index=0;index<job.chunkCount;index++){
        const bytes=await fs.readFile(path.join(job.dir,'chunk-'+String(index).padStart(4,'0')+'.bin'));
        if(bytes.length!==Math.min(chunkBytes,job.sourceBytes-index*chunkBytes))fail('PDF 分块长度不一致',409);
        hash.update(bytes);let written=0;
        while(written<bytes.length){const result=await output.write(bytes,written,bytes.length-written,length+written);
          if(!result.bytesWritten)fail('PDF 分块写入失败',500);written+=result.bytesWritten;}
        length+=bytes.length;
      }
    }finally{await output.close();}
    if(length!==job.sourceBytes||hash.digest('hex')!==job.sourceSha256){
      await fs.rm(assembling,{force:true});fail('PDF 原件校验失败，请重新选择文件',409);
    }
    await fs.rename(assembling,job.source);job.status='queued';await save(job);submitPdf(job,'composition');
    for(let index=0;index<job.chunkCount;index++)
      await fs.rm(path.join(job.dir,'chunk-'+String(index).padStart(4,'0')+'.bin'),{force:true});
    res.status(202).json({id:job.id,status:job.status});
  })));
  app.get(route+'/:id',wrap(async(req,res)=>{
    const job=await owned(req,req.params.id);
    res.set('Cache-Control','private, no-store').json({id:job.id,status:job.status,
      sourceSha256:job.sourceSha256,sourcePages:job.sourcePages||null,
      chunkCount:job.chunkCount,receivedChunks:job.receivedChunks,
      progress:job.progress,outputPages:job.outputPages,error:job.error||null,
      pages:job.status==='done'?job.pages.map(({name,...page})=>page):null});
  }));
  app.post(route+'/:id/attach',wrap(async(req,res)=>{
    const job=await owned(req,req.params.id),batchId=req.body?.batchId;
    if(job.status!=='done')fail('PDF 转换尚未完成',409);
    if(!uuid.test(String(batchId||'')))fail('批次编号无效');
    const client=await db.connect(),created=[];
    try{
      await client.query('BEGIN');
      const batch=(await client.query(`SELECT * FROM composition_batches
        WHERE id=$1 AND created_by=$2 FOR UPDATE`,[batchId,req.teacherId])).rows[0];
      if(!batch||!['uploading','failed'].includes(batch.status)||batch.source_kind!=='pdf'||
        batch.source_name!==job.fileName)fail('批次不可附加该 PDF',409);
      const slots=(await client.query(`SELECT * FROM composition_photos
        WHERE batch_id=$1 ORDER BY slot_no FOR UPDATE`,[batchId])).rows;
      if(slots.length!==job.pages.length)fail('PDF 页数与批次清单不一致',409);
      for(const [index,page] of job.pages.entries()){
        const slot=slots[index];
        if(slot.slot_no!==index+1||slot.source_fingerprint?.trim()!==page.fingerprint)
          fail('PDF 页面与批次清单不一致',409);
        if(slot.image_file){
          if(slot.upload_sha256?.trim()!==page.sha256)fail('该位置已有不同照片',409);
          continue;
        }
        const target=path.join(imageDir,`composition-${slot.id}.jpg`);
        await fs.copyFile(path.join(job.dir,page.name),target,constants.COPYFILE_EXCL);
        created.push(target);await fs.chmod(target,0o600);
        await client.query(`UPDATE composition_photos SET image_file=$2,image_format='jpeg',
          width=$3,height=$4,upload_sha256=$5,uploaded_at=now() WHERE id=$1`,
        [slot.id,target,page.width,page.height,page.sha256]);
      }
      await client.query('COMMIT');res.json({attached:job.pages.length});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});
      for(const file of created)await fs.rm(file,{force:true}).catch(()=>{});
      throw error;
    }finally{client.release();}
  }));
}
