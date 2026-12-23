import {finalizePdf,submitPdf,recoverPdfJobs} from './pdf-queue.js';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {execFile as execFileCallback} from 'node:child_process';
import {promisify} from 'node:util';
import {displayRegions,prepareColumns,prepareSheet} from './timed-column-views.js';
import multer from 'multer';
import sharp from 'sharp';
import {timedPdfRegions} from './timed-pdf-layout.js';

const execFile=promisify(execFileCallback);
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const maxSourceBytes=150*1024*1024;
const supported=job=>job.subject==='chinese'||job.subject==='english'&&job.pageMode==='whole-v1';
const legacyChunkBytes=8*1024*1024;
const smallChunkBytes=1024*1024;
const blockSize=job=>job.chunkBytes??legacyChunkBytes;
const expectedBytes=(job,index)=>Math.min(blockSize(job),job.sourceBytes-index*blockSize(job));
const maxOutputBytes=256*1024*1024;
const maxPageBytes=25*1024*1024;
const lifetimeMs=7*24*60*60*1000;
const auditedChineseSha='c3845b80e08de2244ed765da95c898fb033e4a96190487b4e14315cccc3cfc6b';
const fail=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(error=>{
  if(!error.status)console.error('timed PDF conversion failed',error);
  res.status(error.status||500).json({error:error.status?error.message:'PDF 转换暂不可用'});
});
const jobDir=(imageDir,id)=>path.join(imageDir,'.timed-pdf-'+id);
const metaFile=dir=>path.join(dir,'job.json');
const safeName=name=>String(name||'作业').replace(/[\\/\0-\x1f]/g,'').slice(0,80)||'作业';
const jobLocks=new Map();
async function withJobLock(id,run){
  const previous=jobLocks.get(id)||Promise.resolve();
  let release;
  const barrier=new Promise(resolve=>{release=resolve;});
  jobLocks.set(id,barrier);
  await previous;
  try{return await run();}
  finally{release();if(jobLocks.get(id)===barrier)jobLocks.delete(id);}
}

async function shaFile(file){
  const hash=crypto.createHash('sha256');
  for await(const bytes of createReadStream(file))hash.update(bytes);
  return hash.digest('hex');
}
const shaBytes=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function save(job){
  const file=metaFile(job.dir),temporary=file+'.new';
  await fs.writeFile(temporary,JSON.stringify(job),{mode:0o600});
  await fs.rename(temporary,file);
}
async function read(dir){return JSON.parse(await fs.readFile(metaFile(dir),'utf8'));}
async function sampleImage(file){
  const original=await sharp(file,{limitInputPixels:40000000}).metadata();
  if(!original.width||!original.height)fail('PDF 页面无法读取');
  const {data,info}=await sharp(file,{limitInputPixels:40000000})
    .resize({width:600,height:800,fit:'inside',withoutEnlargement:true})
    .ensureAlpha().raw().toBuffer({resolveWithObject:true});
  return {sample:{data,width:info.width,height:info.height},width:original.width,height:original.height};
}
export async function convertTimedPdfJob(job){
  const work=path.join(job.dir,'work');
  try{
    if(!supported(job))fail('不支持此转换任务',410);
    job.status='processing';job.progress=0;await save(job);
    await fs.rm(work,{recursive:true,force:true});
    await fs.mkdir(work,{mode:0o700});
    for(const name of (await fs.readdir(job.dir)).filter(name=>/^page-\d+\.jpg(?:\.views)?$/.test(name)))
      await fs.rm(path.join(job.dir,name),{force:true,recursive:true});
    const header=Buffer.alloc(5),handle=await fs.open(job.source,'r');
    try{await handle.read(header,0,5,0);}finally{await handle.close();}
    if(!header.equals(Buffer.from('%PDF-')))fail('文件内容不是 PDF');
    const {stdout}=await execFile('pdfinfo',[job.source],{timeout:30000,maxBuffer:1024*1024});
    const sourcePages=Number(/^Pages:\s*(\d+)/m.exec(stdout)?.[1]);
    if(!Number.isInteger(sourcePages)||sourcePages<1||sourcePages>150)fail('PDF 须为 1 至 150 页');
    job.sourcePages=sourcePages;job.sha256=await shaFile(job.source);
    if(job.sourceSha256&&job.sha256!==job.sourceSha256)fail('PDF 原件哈希不一致');
    await save(job);
    const whole=job.pageMode==='whole-v1';
    const resolution=whole?'300':'360';
    await execFile('pdftoppm',['-r',resolution,'-jpeg','-jpegopt',whole?'quality=92':'quality=95',
      job.source,path.join(work,'source')],{timeout:900000,maxBuffer:1024*1024});
    const sources=(await fs.readdir(work)).filter(name=>/^source-\d+\.jpg$/.test(name))
      .sort((a,b)=>Number(a.match(/\d+/)[0])-Number(b.match(/\d+/)[0]));
    if(sources.length!==sourcePages)fail('PDF 渲染页数不完整');
    const pages=[];let total=0;
    for(let index=0;index<sources.length;index++){
      const number=index+1,source=path.join(work,sources[index]);
      const image=source;
      if(whole){
        const {sample,width,height}=await sampleImage(image);
        const cuts=timedPdfRegions(sample,width,height,{allowRotatedStacks:true,requireTripleGutters:true});
        // Large spaces between writing lines or prompts do not establish three printed pages.
        const viewRegions=displayRegions(job.subject==='english'&&cuts.length===3?[]:cuts,width,height);
        if(!width||!height)fail('PDF 整页无法读取');
        const name='page-'+String(number).padStart(4,'0')+'.jpg',target=path.join(job.dir,name);
        await fs.rename(image,target);
        await fs.chmod(target,0o600);
        const size=(await fs.stat(target)).size;total+=size;
        if(!size||size>maxPageBytes||total>maxOutputBytes)fail('PDF 整页图片超出大小限制，请分批上传');
        // Keep JPEG encoding outside the batch transaction and its HTTP timeout.
        await prepareColumns(target,viewRegions);
        const preview=await prepareSheet(target,viewRegions[0].rotation);
        // Whole sheets use the uploaded blank and page sequence, including returning editions.
        pages.push({number,sourcePage:number,regionIndex:1,sourceRotation:0,width,height,viewRegions,preview,
          fileName:`${job.baseName}-第${String(number).padStart(3,'0')}页.jpg`,
          size,sha256:await shaFile(target),name});
        job.progress=number;job.outputPages=number;await save(job);
        continue;
      }
      const {sample,width,height}=await sampleImage(image);
      const regions=timedPdfRegions(sample,width,height,{allowRotatedStacks:true,requireTripleGutters:true});
      for(let regionIndex=0;regionIndex<regions.length;regionIndex++){
        const region=regions[regionIndex],sequenceNo=pages.length+1;
        if(sequenceNo>2000)fail('转换后的照片超过 2000 张');
        const name=`page-${String(sequenceNo).padStart(4,'0')}.jpg`,target=path.join(job.dir,name);
        const extracted=await sharp(image,{limitInputPixels:40000000}).extract({left:region.left,top:region.top,
          width:region.width,height:region.height}).toBuffer();
        await sharp(extracted).rotate(region.rotation||0).jpeg({quality:88}).toFile(target);
        const size=(await fs.stat(target)).size;total+=size;
        if(size<1||size>maxPageBytes||total>maxOutputBytes)fail('PDF 转换后的图片超出大小限制，请拆分文件');
        pages.push({number:sequenceNo,sourcePage:number,regionIndex:regionIndex+1,
          sourceRotation:0,
          crop:region,
          fileName:`${job.baseName}-第${String(sequenceNo).padStart(3,'0')}页.jpg`,
          size,sha256:await shaFile(target),name});
      }
      job.progress=number;job.outputPages=pages.length;await save(job);
    }
    job.pages=pages;
    await finalizePdf(job);
  }catch(error){
    job.status='failed';job.error=error.status?error.message:'PDF 转换失败，请检查文件是否有效、未加密且未超限';
    console.error('timed PDF job failed',job.id,error);
    await save(job).catch(()=>{});
    await fs.rm(work,{recursive:true,force:true}).catch(()=>{});
    await fs.rm(job.source,{force:true}).catch(()=>{});
    for(const name of (await fs.readdir(job.dir).catch(()=>[])).filter(name=>/^page-\d+\.jpg(?:\.views)?$/.test(name)))
      await fs.rm(path.join(job.dir,name),{force:true,recursive:true}).catch(()=>{});
  }
}

export function startTimedPdfRunner(dataDir){
  recoverPdfJobs(dataDir,'timed',convertTimedPdfJob,lifetimeMs);
}

export function mountTimedPdfConversions(app,{db,imageDir}){
  const uploadChunk=multer({storage:multer.diskStorage({destination:imageDir,
    filename:(_req,_file,done)=>done(null,'timed-pdf-chunk-'+crypto.randomUUID()+'.bin')}),
    limits:{fileSize:legacyChunkBytes,files:1,parts:3}}).single('file');
  const owned=async(req,id)=>{
    if(!idPattern.test(String(id||'')))fail('转换任务不存在',404);
    let job;try{job=await read(jobDir(imageDir,id));}catch{fail('转换任务不存在',404);}
    if(!supported(job)||job.teacherId!==req.teacherId||job.subject!==(req.homeworkSubject||'chinese')||
      Date.now()-job.createdAt>lifetimeMs)fail('转换任务不存在或已过期',404);
    return job;
  };
  app.post('/api/v1/timed-homework/derived-pdf-conversions',wrap(async(req,res)=>{
    let dir;
    try{
      if(req.homeworkSubject&&!['chinese','english'].includes(req.homeworkSubject))fail('此科目已暂停',410);
      const {fileName,size,sha256,chunkBytes=legacyChunkBytes}=req.body||{};
      if(![legacyChunkBytes,smallChunkBytes].includes(chunkBytes))fail('不支持的 PDF 分块大小');
      if(!/\.pdf$/i.test(String(fileName||''))||!Number.isInteger(size)||size<50||
        size>maxSourceBytes||!(/^[a-f0-9]{64}$/.test(String(sha256||''))))
        fail('PDF 文件名、大小或校验值无效');
      const id=crypto.randomUUID();dir=jobDir(imageDir,id);
      await fs.mkdir(dir,{mode:0o700});
      const source=path.join(dir,'source.pdf');
      const job={id,dir,source,teacherId:req.teacherId,subject:req.homeworkSubject||'chinese',
        pageMode:req.homeworkSubject==='english'||process.env.TIMED_WHOLE_PDF_ENABLED!=='false'?'whole-v1':'legacy',
        baseName:safeName(fileName.replace(/\.pdf$/i,'')),createdAt:Date.now(),
        sourceSha256:sha256,sourceBytes:size,chunkBytes,chunkCount:Math.ceil(size/chunkBytes),
        receivedChunks:[],status:'uploading',progress:0,outputPages:0};
      await save(job);res.status(201).json({id,status:job.status});
    }catch(error){
      if(dir)await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});
      throw error;
    }
  }));
  app.post('/api/v1/timed-homework/derived-pdf-conversions/:id/chunks/:index',uploadChunk,wrap(async(req,res)=>{
    try{
      await withJobLock(req.params.id,async()=>{
      const job=await owned(req,req.params.id),index=Number(req.params.index);
      if(job.status!=='uploading')fail('PDF 原件已提交转换',409);
      if(!Number.isInteger(index)||index<0||index>=job.chunkCount)fail('PDF 分块编号无效');
      if(!req.file)fail('请选择 PDF 分块');
      const expectedSize=expectedBytes(job,index);
      const hash=String(req.body?.sha256||'');
      if(req.file.size!==expectedSize||!(/^[a-f0-9]{64}$/.test(hash))||
        await shaFile(req.file.path)!==hash)fail('PDF 分块内容与校验值不一致');
      const target=path.join(job.dir,'chunk-'+String(index).padStart(4,'0')+'.bin');
      try{await fs.link(req.file.path,target);}catch(error){if(error.code!=='EEXIST')throw error;}
      await fs.chmod(target,0o600);
      const saved=await fs.readFile(target);
      if(saved.length!==expectedSize||shaBytes(saved)!==hash)fail('该分块已有不同内容',409);
      if(!job.receivedChunks.includes(index)){
        job.receivedChunks.push(index);job.receivedChunks.sort((a,b)=>a-b);await save(job);
      }
      res.json({index,received:job.receivedChunks.length,total:job.chunkCount});
      });
    }finally{if(req.file?.path)await fs.rm(req.file.path,{force:true}).catch(()=>{});}
  }));
  app.post('/api/v1/timed-homework/derived-pdf-conversions/:id/complete',wrap(async(req,res)=>withJobLock(req.params.id,async()=>{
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
        const expectedSize=expectedBytes(job,index);
        if(bytes.length!==expectedSize)fail('PDF 分块长度不一致',409);
        hash.update(bytes);
        let written=0;
        while(written<bytes.length){
          const result=await output.write(bytes,written,bytes.length-written,length+written);
          if(!result.bytesWritten)fail('PDF 分块写入失败',500);
          written+=result.bytesWritten;
        }
        length+=bytes.length;
      }
    }finally{await output.close();}
    if(length!==job.sourceBytes||hash.digest('hex')!==job.sourceSha256){
      await fs.rm(assembling,{force:true});fail('PDF 原件校验失败，请重新选择文件',409);
    }
    await fs.rename(assembling,job.source);
    job.status='queued';await save(job);submitPdf(job,'timed');
    for(let index=0;index<job.chunkCount;index++)
      await fs.rm(path.join(job.dir,'chunk-'+String(index).padStart(4,'0')+'.bin'),{force:true});
    res.status(202).json({id:job.id,status:job.status});
  })));
  app.get('/api/v1/timed-homework/derived-pdf-conversions/:id',wrap(async(req,res)=>{
    const job=await owned(req,req.params.id);
    res.json({id:job.id,status:job.status,pageMode:job.pageMode||'legacy',sourcePages:job.sourcePages||null,
      sourceSha256:job.sourceSha256||job.sha256||null,
      chunkBytes:blockSize(job),chunkCount:job.chunkCount||null,receivedChunks:job.receivedChunks||[],
      progress:job.progress,outputPages:job.outputPages,error:job.error||null,
      pages:job.status==='done'?job.pages.map(({name,...page})=>page):null});
  }));
  app.post('/api/v1/timed-homework/derived-pdf-conversions/:id/attach',wrap(async(req,res)=>{
    const job=await owned(req,req.params.id);
    if(job.status!=='done')fail('PDF 转换尚未完成',409);
    const batchId=req.body?.batchId,first=Number(req.body?.firstSequenceNo);
    if(!idPattern.test(String(batchId||''))||!Number.isInteger(first)||first<1)fail('批次或顺序号无效');
    const client=await db.connect(),created=[];
    try{
      await client.query('BEGIN');
      const batch=(await client.query('SELECT * FROM timed_homework_batches WHERE id=$1 AND created_by=$2 AND subject_code=$3 FOR UPDATE',
        [batchId,req.teacherId,req.homeworkSubject||'chinese'])).rows[0];
      if(!batch||batch.status!=='uploading')fail('批次不可附加 PDF 照片',409);
      const whole=job.pageMode==='whole-v1';
      if(whole&&(job.pages.length!==job.sourcePages||!job.pages.every((p,i)=>p.sourcePage===i+1&&p.number===i+1)))
        fail('PDF 整页顺序与原件不一致',409);
      // Backwards compatibility for already prepared uploads only. New conversions never issue these fields.
      const auditedChinese=job.subject==='chinese'&&job.sha256===auditedChineseSha&&
        job.sourcePages===84&&job.pages.length===(whole?84:252)&&(!whole||job.pages.every((p,i)=>
          p.verifiedGroupNo===Math.floor(i/2)+1&&p.verifiedSequenceNo===i%2+1));
      if(batch.grouping_mode==='filename'&&!auditedChinese)
        fail('PDF 分组证据不完整',409);
      const groups=new Map((await client.query('SELECT id,group_no FROM timed_homework_groups WHERE batch_id=$1',
        [batchId])).rows.map(row=>[row.group_no,row.id]));
      for(let index=0;index<job.pages.length;index++){
        const page=job.pages[index],groupNo=batch.grouping_mode==='filename'?page.verifiedGroupNo:1;
        const sequenceNo=batch.grouping_mode==='filename'?page.verifiedSequenceNo:first+index;
        const groupId=groups.get(groupNo);
        if(!groupId||!Number.isInteger(sequenceNo))fail('批次分组不存在',409);
        const expected=batch.manifest.find(x=>x.groupNo===groupNo&&x.sequenceNo===sequenceNo);
        if(!expected||expected.fileName!==page.fileName||expected.size!==page.size||expected.sha256!==page.sha256)
          fail('PDF 衍生照片与批次清单不一致',409);
        if(whole)Object.assign(expected,{pageMode:'whole-v1',sourcePage:page.sourcePage,sourceSha256:job.sha256,viewRegions:page.viewRegions});
        const existing=(await client.query('SELECT sha256 FROM timed_homework_photos WHERE batch_id=$1 AND group_no=$2 AND sequence_no=$3',
          [batchId,groupNo,sequenceNo])).rows[0];
        if(existing){if(existing.sha256!==page.sha256)fail('顺序号已有不同照片',409);continue;}
        const photoId=crypto.randomUUID(),target=path.join(imageDir,'timed-'+photoId+'.jpg');
        await fs.copyFile(path.join(job.dir,page.name),target);created.push(target);
        if(whole&&(page.viewRegions?.length>1||page.preview)){
          created.push(target+'.views');
          await fs.mkdir(target+'.views',{mode:0o700});
          if(page.viewRegions?.length>1)for(let i=0;i<page.viewRegions.length;i++)
            await fs.link(path.join(job.dir,page.name+'.views',i+'.jpg'),target+'.views/'+i+'.jpg');
          if(/^sheet-v1-[xy]$/.test(page.preview?.base)){
            for(const ext of page.preview.cropped?['.jpg','.json']:['.json']){
              const name=page.preview.base+ext;
              await fs.link(path.join(job.dir,page.name+'.views',name),target+'.views/'+name);
            }
          }
        }
        await fs.chmod(target,0o600);
        await client.query(`INSERT INTO timed_homework_photos(id,batch_id,group_id,file_name,group_no,sequence_no,image_file,mime_type,sha256,byte_size)
          VALUES($1,$2,$3,$4,$5,$6,$7,'image/jpeg',$8,$9)`,
          [photoId,batchId,groupId,page.fileName,groupNo,sequenceNo,target,page.sha256,page.size]);
      }
      if(whole)await client.query('UPDATE timed_homework_batches SET manifest=$2::jsonb WHERE id=$1',
        [batchId,JSON.stringify(batch.manifest)]);
      await client.query('COMMIT');res.json({attached:job.pages.length});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});
      for(const file of created)await fs.rm(file,{force:true,recursive:true}).catch(()=>{});
      throw error;
    }finally{client.release();}
  }));
}
