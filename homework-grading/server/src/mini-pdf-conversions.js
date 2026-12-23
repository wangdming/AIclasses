import {finalizePdf,enqueuePdf,recoverPdfJobs,queue} from './pdf-queue.js';
import {convertTimedPdfJob} from './timed-pdf-conversions.js';
import {convertCompositionPdfJob} from './composition-pdf-conversions.js';
import {attachDraftPdf} from './draft-pdf-attach.js';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {promisify} from 'node:util';
import {execFile as runFile} from 'node:child_process';
import multer from 'multer';

const execFile=promisify(runFile);
const maxSourceBytes=150*1024*1024;
const maxPageBytes=25*1024*1024;
const maxOutputBytes=256*1024*1024;
const lifetimeMs=60*60*1000;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(error=>{
  if(!error.status)console.error('mini PDF conversion failed',error);
  res.status(error.status||500).json({error:error.status?error.message:'PDF 转换暂不可用'});
});
async function persist(job){
  const file=path.join(job.dir,'job.json');
  await fs.writeFile(file+'.new',JSON.stringify(job),{mode:0o600});
  await fs.rename(file+'.new',file);
}
export function startMiniPdfRunner(dataDir){
  recoverPdfJobs(dataDir,'mini',convert,lifetimeMs);
}

async function hashFile(file,algorithm){
  const hash=crypto.createHash(algorithm);
  for await(const part of createReadStream(file))hash.update(part);
  return hash.digest('hex');
}
async function convert(job){
  try{
    job.status='processing';await persist(job);
    const head=Buffer.alloc(5),handle=await fs.open(job.source,'r');
    try{await handle.read(head,0,5,0);}finally{await handle.close();}
    if(!head.equals(Buffer.from('%PDF-')))fail('文件内容不是 PDF');
    const {stdout}=await execFile('pdfinfo',[job.source],{timeout:30000,maxBuffer:1024*1024});
    const pages=Number(/^Pages:\s*(\d+)/m.exec(stdout)?.[1]);
    if(!Number.isInteger(pages)||pages<1||pages>job.maxPages)fail('PDF 页数须为 1 至 '+job.maxPages+' 页');
    const sourceHash=await hashFile(job.source,'sha1');
    await execFile('pdftoppm',['-f','1','-l',String(pages),'-scale-to','2400','-jpeg','-jpegopt','quality=88',job.source,path.join(job.dir,'page')],{timeout:300000,maxBuffer:1024*1024});
    const names=(await fs.readdir(job.dir)).filter(name=>/^page-\d+\.jpg$/.test(name))
      .sort((a,b)=>Number(/-(\d+)\.jpg$/.exec(a)[1])-Number(/-(\d+)\.jpg$/.exec(b)[1]));
    if(names.length!==pages)fail('PDF 页面转换不完整');
    let total=0;
    const pageRows=[];
    for(let index=0;index<names.length;index++){
      const bytes=(await fs.stat(path.join(job.dir,names[index]))).size;
      total+=bytes;
      if(bytes<1||bytes>maxPageBytes||total>maxOutputBytes)fail('PDF 转换后的图片超出大小限制，请拆分文件');
      const number=index+1;
      pageRows.push({number,byteSize:bytes,fingerprint:crypto.createHash('sha1').update(`${sourceHash}:${number}`).digest('hex'),sha256:await hashFile(path.join(job.dir,names[index]),'sha256')});
    }
    job.pages=pageRows;job.names=names;
    await finalizePdf(job);
  }catch(error){
    job.status='failed';
    job.error=error.status?error.message:'PDF 转换失败，请检查文件是否有效、未加密且未超限';
    await persist(job);
    await fs.rm(job.source,{force:true}).catch(()=>{});
  }
}

export function mountMiniPdfConversions(app,{imageDir,db,secret}){
  const upload=multer({storage:multer.diskStorage({destination:imageDir,
    filename:(_req,_file,done)=>done(null,'mini-pdf-source-'+crypto.randomUUID()+'.pdf')}),
    limits:{fileSize:maxSourceBytes,files:1,parts:2}}).single('file');
  const cleanup=async job=>fs.rm(job.dir,{recursive:true,force:true});
  for(const [prefix,maxPages] of [['/api/v1/composition-imports/pdf-conversions',150],['/api/v1/draft-imports/pdf-conversions',100],['/api/v1/timed-homework/pdf-conversions',100]]){
    const own=async(req,id)=>{
      if(!uuid.test(String(id||'')))fail('转换任务不存在',404);
      const dir=path.join(imageDir,'.mini-pdf-'+id);
      let job;
      try{job=JSON.parse(await fs.readFile(path.join(dir,'job.json'),'utf8'));}catch{fail('转换任务不存在',404);}
      if(job.dir!==dir||job.prefix!==prefix||!req.teacherId||job.teacherId!==req.teacherId||
        Date.now()-job.createdAt>lifetimeMs)fail('转换任务不存在或已过期',404);
      return job;
    };
    const receive=(req,res,next)=>{
      upload(req,res,error=>error?res.status(422).json({error:error.code==='LIMIT_FILE_SIZE'?'PDF 文件不得超过 150 MiB':'请上传一份 PDF 文件'}):next());
    };
    const submit=native=>wrap(async(req,res)=>{
      const source=req.file?.path;
      let dir;
      try{
        if(!source||!req.file?.size)fail('请选择 PDF 文件');
        if(!req.teacherId)fail('请以教师身份登录',403);
        const supplied=typeof req.body?.fileName==='string'&&req.body.fileName.length<=160?req.body.fileName:req.file.originalname;
        if(!/\.pdf$/i.test(supplied))fail('仅支持 PDF 文件');
        const id=crypto.randomUUID();
        const kind=!native?'mini':prefix.includes('timed-homework')?'timed':prefix.includes('composition-imports')?'composition':'mini';
        dir=path.join(imageDir,'.'+kind+'-pdf-'+id);
        await fs.mkdir(dir,{mode:0o700});
        const destination=path.join(dir,'source.pdf');
        await fs.rename(source,destination);
        const fileName=path.basename(supplied).trim();
        const job={id,teacherId:req.teacherId,createdAt:Date.now(),maxPages,dir,prefix,source:destination,
          fileName,baseName:fileName.replace(/\.pdf$/i,'').slice(0,80),subject:req.homeworkSubject||'chinese',
          sourceBytes:req.file.size,sourceSha256:await hashFile(destination,'sha256'),
          status:'queued',progress:0,outputPages:0,pages:[],names:[]};
        if(kind==='timed')job.pageMode=job.subject==='chinese'&&process.env.TIMED_WHOLE_PDF_ENABLED!=='false'?'whole-v1':'legacy';
        await persist(job);
        enqueuePdf(dir,kind==='timed'?convertTimedPdfJob:kind==='composition'?convertCompositionPdfJob:convert);
        res.status(202).json({id,status:'queued',sourceSha256:job.sourceSha256});
      }catch(error){
        if(dir)await fs.rm(dir,{recursive:true,force:true}).catch(()=>{});
        if(source)await fs.rm(source,{force:true}).catch(()=>{});
        throw error;
      }
    });
    app.post(prefix,receive,submit(false));
    app.post(prefix+'/native',receive,submit(true));
    if(prefix.includes('draft-imports'))app.post(prefix+'/:id/attach',wrap(async(req,res)=>{
      const job=await own(req,req.params.id);
      if(job.status!=='done'||!uuid.test(req.body?.batchId||''))fail('批次无效或转换尚未完成',409);
      await attachDraftPdf({db,job,imageDir,batchId:req.body.batchId,teacherId:req.teacherId,secret,
        actor:req.get('authorization')||req.get('cookie')||''});
      res.json({attached:job.pages.length});
    }));
    app.get(prefix+'/:id',wrap(async(req,res)=>{
      const job=await own(req,req.params.id);
      res.set('Cache-Control','no-store').json({id:job.id,status:job.status,sourceSha256:job.sourceSha256,error:job.error||null,pages:job.pages});
    }));
    app.get(prefix+'/:id/pages/:number',wrap(async(req,res)=>{
      const job=await own(req,req.params.id),number=Number(req.params.number);
      if(job.status!=='done'||!Number.isInteger(number)||number<1||number>job.pages.length)fail('页面尚未生成',409);
      res.set('Cache-Control','no-store').type('jpeg').send(await fs.readFile(path.join(job.dir,job.names[number-1])));
    }));
    app.delete(prefix+'/:id',wrap(async(req,res)=>{
      const job=await own(req,req.params.id);
      if(queue.has(job.dir)||job.status==='processing')fail('转换仍在进行，请稍后清理',409);
      await cleanup(job);res.json({ok:true});
    }));
  }
}
