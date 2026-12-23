import {claimLease} from './timed-job-state.js';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';

const maxSourceBytes=30*1024*1024;
const maxOutputBytes=50*1024*1024;
const sourceUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:maxSourceBytes,files:1,parts:2}});
const resultUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:maxOutputBytes,files:1}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(error=>{
  if(!error.status)console.error('blank template operation failed',error);
  res.status(error.status||500).json({error:error.status?error.message:'空白试卷处理失败，请稍后重试'});
});
const uploadOne=(middleware)=>(req,res,next)=>middleware(req,res,error=>{
  if(!error)return next();
  res.status(422).json({error:error.code==='LIMIT_FILE_SIZE'?'文件过大': '上传文件无效'});
});
const safeName=value=>path.basename(String(value||'试卷').normalize('NFKC'))
  .replace(/[\r\n\\/:*?"<>|\x00-\x1f]/g,'-').slice(0,120);
const sourcePath=(imageDir,id,type)=>path.join(imageDir,`timed-blank-${id}.${type}`);
const outputPath=(imageDir,id)=>path.join(imageDir,`timed-blank-result-${id}.pdf`);
const placementValid=value=>value&&typeof value==='object'&&['x','y','w','h'].every(key=>
  Number.isFinite(value[key])&&value[key]>=0&&value[key]<=1);

export function mountTimedBlankTemplate(app,{db,imageDir}){
  const query=(sql,args=[])=>db.query(sql,args).then(result=>result.rows);
  const own=async(req,id)=>{
    if(!uuid.test(String(id||'')))fail('任务不存在',404);
    const row=(await query('SELECT * FROM timed_blank_template_jobs WHERE id=$1 AND created_by=$2',[id,req.teacherId]))[0];
    if(!row)fail('任务不存在',404);
    return row;
  };
  const workerJob=async (req,id)=>{
    if(!uuid.test(String(id||'')))fail('任务不存在',404);
    const row=(await query("SELECT * FROM timed_blank_template_jobs WHERE id=$1 AND status='processing' AND claim_lease_id=$2::uuid",[id,claimLease(req)]))[0];
    if(!row)fail('任务不在处理中',409);
    return row;
  };

  app.post('/api/v1/timed-homework/blank-template',uploadOne(sourceUpload.single('file')),wrap(async(req,res)=>{
    if(!req.teacherId)fail('仅教师可上传',403);
    const file=req.file,name=safeName(typeof req.body?.fileName==='string'&&req.body.fileName.length<=120?req.body.fileName:file?.originalname);
    const type=/\.pdf$/i.test(name)?'pdf':/\.docx$/i.test(name)?'docx':/\.doc$/i.test(name)?'doc':null;
    if(!file?.buffer?.length||!type)fail('请选择 PDF 或 Word 文件');
    if(type==='pdf'&&!file.buffer.subarray(0,5).equals(Buffer.from('%PDF-'))||
      type==='docx'&&!file.buffer.subarray(0,2).equals(Buffer.from('PK'))||
      type==='doc'&&!file.buffer.subarray(0,8).equals(Buffer.from('d0cf11e0a1b11ae1','hex')))
      fail('文件内容与扩展名不符');
    const id=crypto.randomUUID(),filePath=sourcePath(imageDir,id,type);
    await fs.writeFile(filePath,file.buffer,{mode:0o600,flag:'wx'});
    try{await query(`INSERT INTO timed_blank_template_jobs
      (id,created_by,source_file,file_name,input_type,source_sha256)
      VALUES($1,$2,$3,$4,$5,$6)`,
      [id,req.teacherId,filePath,name,type,crypto.createHash('sha256').update(file.buffer).digest('hex')]);}
    catch(error){await fs.rm(filePath,{force:true});throw error;}
    res.status(202).json({id,status:'queued'});
  }));
  app.get('/api/v1/timed-homework/blank-template/:id',wrap(async(req,res)=>{
    const row=await own(req,req.params.id);
    res.set('Cache-Control','no-store').json({id:row.id,status:row.status,decision:row.decision,
      reason:row.reason,error:row.error_message,downloadReady:row.status==='done'});
  }));
  app.get('/api/v1/timed-homework/blank-template/:id/file',wrap(async(req,res)=>{
    const row=await own(req,req.params.id);
    if(row.status!=='done')fail('下载文件尚未生成',409);
    const file=row.decision==='add'?outputPath(imageDir,row.id):sourcePath(imageDir,row.id,row.input_type);
    const name=row.decision==='add'?safeName(row.file_name.replace(/\.(pdf|docx?)$/i,'')+'-已添加姓名学号.pdf'):row.file_name;
    res.set('Cache-Control','no-store');
    res.download(file,name,error=>{if(error&&!res.headersSent)res.status(404).json({error:'下载文件不存在'});});
  }));

  app.get('/api/v1/timed-homework/blank-template/jobs/next',wrap(async(_req,res)=>{
    const row=(await query(`UPDATE timed_blank_template_jobs SET status='processing',claimed_at=now(),claim_lease_id=$1,error_message=NULL
      WHERE id=(SELECT id FROM timed_blank_template_jobs WHERE status='queued' OR
        (status='processing' AND claimed_at<now()-interval '20 minutes')
        ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING id,input_type,file_name,source_sha256`,[claimLease(_req)]))[0];
    res.json({job:row||null});
  }));
  app.get('/api/v1/timed-homework/blank-template/jobs/:id/source',wrap(async(req,res)=>{
    const row=await workerJob(req,req.params.id);
    const file=sourcePath(imageDir,row.id,row.input_type);
    res.set('Cache-Control','no-store').type(row.input_type==='pdf'?'pdf':row.input_type==='doc'?'application/msword':'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.send(await fs.readFile(file));
  }));
  app.post('/api/v1/timed-homework/blank-template/jobs/:id/result',uploadOne(resultUpload.single('file')),wrap(async(req,res)=>{
    const row=await workerJob(req,req.params.id),decision=req.body?.decision;
    if(!['existing','add','uncertain'].includes(decision))fail('Agent 判断无效');
    const reason=String(req.body?.reason||'').trim().slice(0,500);
    const placement=req.body?.placement?JSON.parse(req.body.placement):null;
    if(decision==='add'&&(!placementValid(placement)||!req.file?.buffer?.subarray(0,5).equals(Buffer.from('%PDF-'))))
      fail('生成的 PDF 或位置无效');
    if(decision!=='add'&&req.file)fail('无须添加时不得提交新文件');
    // Write only under a row lock. A late sender must never overwrite a
    // completed PDF, even when an acknowledgement was lost in transit.
    const file=decision==='add'?outputPath(imageDir,row.id):null;
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const result=await client.query(`UPDATE timed_blank_template_jobs SET status=$2,decision=$3,reason=$4,
        placement=$5,output_file=$6,agent_id=$7,prompt_hash=$8,completed_at=now()
        WHERE id=$1 AND status='processing' AND claim_lease_id=$9::uuid RETURNING id`,
        [row.id,decision==='uncertain'?'needs_review':'done',decision,reason,
          placement?JSON.stringify(placement):null,file,
          String(req.body?.agentId||'').slice(0,64)||null,String(req.body?.promptHash||'').slice(0,64)||null,claimLease(req)]);
      if(!result.rowCount)fail('任务已结束或已重新领取',409);
      if(file){
        const temporary=file+'.'+crypto.randomUUID()+'.tmp';
        try{
          await fs.writeFile(temporary,req.file.buffer,{flag:'wx',mode:0o600});
          await fs.rename(temporary,file);
        }finally{await fs.rm(temporary,{force:true}).catch(()=>{});}
      }
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
    finally{await client.release();}
    res.json({ok:true});
  }));
  app.post('/api/v1/timed-homework/blank-template/jobs/:id/fail',wrap(async(req,res)=>{
    const row=await workerJob(req,req.params.id);
    const changed=await query(`UPDATE timed_blank_template_jobs SET status='failed',error_message=$2,completed_at=now()
      WHERE id=$1 AND status='processing' AND claim_lease_id=$3::uuid RETURNING id`,
      [row.id,String(req.body?.error||'处理失败').slice(0,400),claimLease(req)]);
    if(!changed.length)fail('任务已结束或已重新领取',409);
    res.json({ok:true});
  }));
}
