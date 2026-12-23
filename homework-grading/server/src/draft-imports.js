import multer from 'multer';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {validateImportGroups} from './import-groups.js';
import {essayDocument} from './essay-docx.js';
import {matchRosterStudent,resolveRosterIdentity,normalizeIdentity,mergeDraftJobStatuses} from './draft-identity.js';
import {observedNumber} from './student-number.js';

const id=()=>crypto.randomUUID();
const maxBatchPhotos=100;
const maxUploadBytes=25*1024*1024;
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:maxUploadBytes,files:1}});
const uploadPhoto=(req,res,next)=>upload.single('file')(req,res,error=>error?res.status(error.code==='LIMIT_FILE_SIZE'?413:422).json({error:error.code==='LIMIT_FILE_SIZE'?'原图单张不得超过 25 MB':'照片上传失败，请检查文件格式'}):next());
const limit=(x,n)=>String(x??'').trim().slice(0,n);
const bad=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(e=>{const status=e.status||500;if(status===500)console.error(e);res.status(status).json({error:status===500?'操作失败，请稍后重试':e.message});});
const pagePublic=p=>({id:p.id,pageOrder:p.page_order,width:p.width,height:p.height,imageUrl:`/grading-api/api/v1/draft-pages/${p.id}/image`});
const jobPublic=j=>j&&({id:j.id,status:j.status,result:j.result,errorMessage:j.error_message,createdAt:j.created_at,completedAt:j.completed_at});
const fingerprint=value=>/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value||'');
const safeName=value=>String(value||'').replace(/[\\/:*?"<>|\x00-\x1f]/g,'-').replace(/\s+/g,' ').replace(/^\.+|\.+$/g,'').trim().slice(0,60);
const zipDir=(cwd,name,dest)=>new Promise((resolve,reject)=>{const child=spawn('python3',['-m','zipfile','-c',dest,name],{cwd,stdio:'ignore'});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error('压缩失败')));});
const validIds=ids=>Array.isArray(ids)&&ids.length>0&&ids.length<=100&&ids.every(value=>typeof value==='string'&&/^[0-9a-f-]{36}$/i.test(value))&&new Set(ids).size===ids.length;

async function collectDocument(q,batch,job){
  const essays=[],failures=[],groups=job.result?.groups||[];
  for(let i=0;i<groups.length;i++){
    const g=groups[i],who=g.studentName||`姓名未识别（照片${g.sourcePhotoNumbers?.join('、')||'?'}）`;
    if(!g.isEssay){failures.push(`${i+1}. ${who}：《${g.title}》— 非作文材料，未润色。`);continue;}
    if(['failed','needs_identity'].includes(g.processingStatus)){failures.push(`${i+1}. ${who}：《${g.title}》— 处理失败：${String(g.processingError||g.failureReason||'请核对原照片').replace(/[。！？]+$/,'')}。`);continue;}
    const item=(await q('SELECT status,polished_text,teacher_polished_text,reviewed_at,review_source,error_message FROM essay_draft_jobs WHERE draft_id=$1 ORDER BY created_at DESC LIMIT 1',[g.draftId]))[0];
    if(!item||item.status!=='done'){failures.push(`${i+1}. ${who}：《${g.title}》— ${item?.status==='failed'?'润色失败：'+(item.error_message||'未知原因'):'润色尚未完成'}。`);continue;}
    const content=String(item.teacher_polished_text||item.polished_text||'').trim();
    if(!content){failures.push(`${i+1}. ${who}：《${g.title}》— 润色文本为空。`);continue;}
    essays.push({title:g.title,className:batch.class_name,studentName:g.studentName,studentNumber:g.studentNumber,text:content,reviewed:['teacher','system'].includes(item.review_source)&&!!item.reviewed_at});
  }
  return {essays,failures};
}

export function mountDraftImports(app,{db,imageDir,secret,rosterDb=null,rosterClassId=null}){
  const q=(sql,args=[])=>db.query(sql,args).then(r=>r.rows);
  const roster=()=>rosterDb&&rosterClassId?rosterDb.query("SELECT id,display_name,student_number FROM organization_users WHERE class_id=$1 AND role='student'",[rosterClassId]).then(r=>r.rows):Promise.resolve(null);
  const actor=req=>crypto.createHmac('sha256',secret).update(req.get('authorization')||req.get('cookie')||'').digest('hex').slice(0,24);
  const latest=batchId=>q('SELECT * FROM essay_import_jobs WHERE batch_id=$1 ORDER BY created_at DESC LIMIT 1',[batchId]).then(r=>r[0]);
  async function currentGroups(job){
    if(!job?.result?.groups)return job;
    const ids=job.result.groups.map(g=>g.draftId);
    const rows=ids.length?await q('SELECT DISTINCT ON (draft_id) draft_id,status,error_message,completed_at FROM essay_draft_jobs WHERE draft_id=ANY($1::uuid[]) ORDER BY draft_id,created_at DESC',[ids]):[];
    return {...job,result:{...job.result,groups:mergeDraftJobStatuses(job.result.groups,rows)}};
  }
  async function archiveBatch(batchId){
    const batch=(await q("SELECT id,class_name FROM essay_drafts WHERE id=$1 AND kind='batch'",[batchId]))[0];
    if(!batch)bad('部分批次不存在，请刷新列表后重试',404);
    const job=await currentGroups(await latest(batch.id));
    if(!job||job.status!=='done')bad('请等待分篇完成后下载',409);
    if((job.result?.groups||[]).some(g=>g.isEssay&&!g.completion))bad('旧批次尚未经过缺页检查，请重新导入照片后打包',409);
    const active=(await q("SELECT count(*)::int AS n FROM essay_draft_jobs d JOIN essay_drafts e ON e.id=d.draft_id WHERE e.grouping_meta->>'batchId'=$1 AND d.status IN ('queued','claimed')",[batch.id]))[0].n;
    if(active)bad('批次仍有作文正在润色，请完成后下载',409);
    const className=safeName(batch.class_name);
    if(!className)bad('该批次未记录班级，请重新导入照片后打包');
    return {batch,job,className};
  }
  async function sendArchive(res,ids){
    const entries=[];
    for(const batchId of ids)entries.push(await archiveBatch(batchId));
    const day=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
    const folderName=ids.length===1?`${entries[0].className}-作文润色结果-${day}`:`作文润色结果-${day}-${ids.length}批`;
    const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'essay-archive-'));
    await fs.chmod(tmp,0o700);
    const folder=path.join(tmp,folderName),zip=path.join(tmp,folderName+'.zip');
    try{
      await fs.mkdir(folder,{mode:0o700});
      for(let index=0;index<entries.length;index++){
        const {batch,job,className}=entries[index];
        const name=`${className}-作文润色结果-${day}`;
        const target=entries.length===1?folder:path.join(folder,`${String(index+1).padStart(2,'0')}-${name}`);
        if(entries.length>1)await fs.mkdir(target,{mode:0o700});
        const {essays,failures}=await collectDocument(q,batch,job);
        await fs.writeFile(path.join(target,name+'.docx'),await essayDocument(essays,failures),{mode:0o600});
      }
      await zipDir(tmp,folderName,zip);
      res.set('Cache-Control','no-store');
      res.download(zip,folderName+'.zip',async()=>{await fs.rm(tmp,{recursive:true,force:true});});
    }catch(error){await fs.rm(tmp,{recursive:true,force:true});throw error;}
  }
  app.get('/api/v1/draft-imports/search',wrap(async(req,res)=>{
    const date=limit(req.query.date,10),title=limit(req.query.title,100),studentName=limit(req.query.studentName,40),studentNumber=limit(req.query.studentNumber,40);
    if(date){const parsed=/^\d{4}-\d{2}-\d{2}$/.test(date)?new Date(`${date}T00:00:00Z`):null;if(!parsed||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==date)bad('查询日期无效');}
    const page=Math.max(1,Math.min(10000,Number.parseInt(req.query.page,10)||1)),pageSize=10;
    const args=[date||null,title||null,studentName||null,studentNumber||null];
    const where=`b.kind='batch' AND ($1::text IS NULL OR (b.created_at AT TIME ZONE 'Asia/Shanghai')::date=$1::date)
      AND ($2::text IS NULL OR position(lower($2) in lower(b.title))>0 OR position(lower($2) in lower(coalesce(b.class_name,'')))>0)
      AND (($3::text IS NULL AND $4::text IS NULL) OR EXISTS (SELECT 1 FROM essay_drafts e WHERE e.kind='essay' AND e.grouping_meta->>'batchId'=b.id::text
        AND ($3::text IS NULL OR position($3 in coalesce(e.grouping_meta->>'studentName',''))>0)
        AND ($4::text IS NULL OR position($4 in coalesce(e.grouping_meta->>'studentNumber',''))>0)))`;
    const total=Number((await q(`SELECT count(*)::int AS n FROM essay_drafts b WHERE ${where}`,args))[0].n);
    const items=await q(`SELECT b.id,b.title,b.class_name,b.created_at,j.status,j.result,j.error_message,
      GREATEST((SELECT count(*)::int FROM essay_draft_pages p WHERE p.draft_id=b.id),
        (SELECT count(*)::int FROM essay_import_slots s WHERE s.batch_id=b.id),
        coalesce(jsonb_array_length(j.page_ids),0)) AS page_count,
      coalesce(stats.essay_count,0)::int AS essay_count,
      coalesce(stats.active_polish_count,0)::int AS active_polish_count,
      coalesce(stats.done_polish_count,0)::int AS done_polish_count,
      coalesce(stats.failed_polish_count,0)::int AS failed_polish_count
      FROM essay_drafts b LEFT JOIN LATERAL (SELECT status,result,error_message,page_ids FROM essay_import_jobs WHERE batch_id=b.id ORDER BY created_at DESC LIMIT 1) j ON true
      LEFT JOIN LATERAL (SELECT count(*) AS essay_count,
        count(*) FILTER (WHERE d.status IN ('queued','claimed')) AS active_polish_count,
        count(*) FILTER (WHERE d.status='done') AS done_polish_count,
        count(*) FILTER (WHERE d.status='failed') AS failed_polish_count
        FROM essay_drafts e LEFT JOIN LATERAL (SELECT status FROM essay_draft_jobs WHERE draft_id=e.id ORDER BY created_at DESC LIMIT 1) d ON true
        WHERE e.kind='essay' AND e.grouping_meta->>'batchId'=b.id::text) stats ON true
      WHERE ${where} ORDER BY b.created_at DESC,b.id DESC LIMIT $5 OFFSET $6`,[...args,pageSize,(page-1)*pageSize]);
    res.json({items:items.map(({result,...row})=>({...row,status:row.status||'uploading',legacy:(result?.groups||[]).some(g=>g.isEssay&&!g.completion)})),total,page,pageSize});
  }));
  app.get('/api/v1/draft-imports',wrap(async(_req,res)=>{
    const rows=await q(`SELECT b.id,b.title,b.grade_level,b.class_name,b.assignment_prompt,b.created_at,b.updated_at,
      GREATEST(count(p.id)::int,coalesce(jsonb_array_length(j.page_ids),0)) AS page_count,coalesce(s.expected_count,0)::int AS expected_count,j.status,j.error_message,j.page_ids
      FROM essay_drafts b LEFT JOIN essay_draft_pages p ON p.draft_id=b.id
      LEFT JOIN LATERAL (SELECT status,error_message,page_ids FROM essay_import_jobs WHERE batch_id=b.id ORDER BY created_at DESC LIMIT 1) j ON true
      LEFT JOIN LATERAL (SELECT count(*)::int AS expected_count FROM essay_import_slots WHERE batch_id=b.id) s ON true
      WHERE b.kind='batch' GROUP BY b.id,b.title,b.grade_level,b.class_name,b.assignment_prompt,b.created_at,b.updated_at,j.status,j.error_message,j.page_ids,s.expected_count ORDER BY b.created_at DESC LIMIT 30`);
    res.json(rows.map(({page_ids,...row})=>({...row,status:row.status||'uploading'})));
  }));
  app.post('/api/v1/draft-imports',wrap(async(req,res)=>{
    const grade=limit(req.body?.gradeLevel,20),prompt=limit(req.body?.assignmentPrompt,1000),className=limit(req.body?.className,40),compositionTitle=limit(req.body?.compositionTitle,100);
    if(!grade)bad('请填写年级');
    const photos=req.body?.photos;
    if(photos!==undefined&&(!Array.isArray(photos)||photos.length<1||photos.length>maxBatchPhotos||photos.some(p=>!fingerprint(p?.fingerprint))||new Set(photos.map(p=>p.fingerprint)).size!==photos.length))bad('照片清单无效或存在重复照片');
    const client=await db.connect();
    try{await client.query('BEGIN');
      const batch=(await client.query("INSERT INTO essay_drafts(id,title,grade_level,assignment_prompt,class_name,kind,created_by) VALUES($1,$2,$3,$4,$5,'batch',$6) RETURNING id,title,grade_level,class_name,assignment_prompt,created_at",[id(),compositionTitle||'批量照片导入',grade,prompt||null,className||null,req.teacherId||null])).rows[0];
      for(let i=0;i<(photos?.length||0);i++)await client.query('INSERT INTO essay_import_slots(batch_id,slot_no,source_fingerprint) VALUES($1,$2,$3)',[batch.id,i+1,photos[i].fingerprint]);
      await client.query('INSERT INTO essay_draft_events(id,draft_id,action,actor_key) VALUES($1,$2,$3,$4)',[id(),batch.id,'batch_created',actor(req)]);
      await client.query('COMMIT');res.status(201).json({...batch,expectedCount:photos?.length||0});
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
  }));
  app.get('/api/v1/draft-imports/:id',wrap(async(req,res)=>{
    const batch=(await q("SELECT id,title,grade_level,class_name,assignment_prompt,created_at,updated_at FROM essay_drafts WHERE id=$1 AND kind='batch'",[req.params.id]))[0];
    if(!batch)return res.status(404).json({error:'未找到导入批次'});
    const pages=await q('SELECT id,page_order,width,height FROM essay_draft_pages WHERE draft_id=$1 ORDER BY page_order',[batch.id]);
    const slots=await q('SELECT slot_no,source_fingerprint,status,page_id FROM essay_import_slots WHERE batch_id=$1 ORDER BY slot_no',[batch.id]);
    const job=await currentGroups(await latest(batch.id));
    res.json({batch,pages:pages.map(pagePublic),slots:slots.map(s=>({slotNo:s.slot_no,fingerprint:s.source_fingerprint.trim(),status:s.status,pageId:s.page_id})),job:jobPublic(job),status:job?.status||'uploading'});
  }));
  async function confirmIdentities(req,res,entries,requireAll){
    if(!Array.isArray(entries)||entries.length<1||entries.length>maxBatchPhotos)bad('请填写待核对学生信息');
    const rosterRows=await roster();
    if(!rosterRows)bad('该批次没有可用的班级名册',409);
    const unique=new Set(),matches=[];
    for(const entry of entries){
      const draftId=String(entry?.draftId||''),studentName=limit(entry?.studentName,40),studentNumber=limit(entry?.studentNumber,40);
      if(!/^[0-9a-f-]{36}$/i.test(draftId)||unique.has(draftId))bad('草稿编号无效或重复');
      unique.add(draftId);
      if(!studentName&&!studentNumber)bad('每篇草稿都必须填写姓名或学号');
      const match=matchRosterStudent(rosterRows,{studentName,studentNumber},{strictPair:true});
      if(match.status!=='matched')bad(`${entry?.title||'草稿'}：${match.reason}`,409);
      matches.push({draftId,match});
    }
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const job=(await client.query("SELECT * FROM essay_import_jobs WHERE batch_id=$1 AND status='done' ORDER BY created_at DESC LIMIT 1 FOR UPDATE",[req.params.id])).rows[0];
      if(!job)bad('请等待分篇完成',409);
      const groups=job.result?.groups||[];
      const pending=groups.filter(g=>g.isEssay&&g.processingStatus==='needs_identity').map(g=>g.draftId);
      if(requireAll&&(pending.length!==matches.length||pending.some(draftId=>!unique.has(draftId))))bad('请一次填写本批次所有待核对学生',409);
      const updated=[];
      for(const {draftId,match} of matches){
        const index=groups.findIndex(g=>g.draftId===draftId&&g.isEssay&&g.processingStatus==='needs_identity');
        if(index<0)bad('未找到待核对的作文草稿',409);
        const original=groups[index];
        const group={...original,studentName:match.student.display_name,studentNumber:match.student.student_number||'',identitySource:'teacher',identityStatus:'matched',failureReason:original.completion==='complete'?'':original.completionFailureReason||original.failureReason,processingStatus:original.completion==='complete'?'queued':'failed'};
        groups[index]=group;
        const draft=(await client.query('SELECT grouping_meta FROM essay_drafts WHERE id=$1 FOR UPDATE',[draftId])).rows[0];
        if(!draft)bad('草稿不存在',404);
        const meta={...draft.grouping_meta,studentName:group.studentName,studentNumber:group.studentNumber,identitySource:'teacher',identityStatus:'matched',failureReason:group.failureReason,processingStatus:group.processingStatus};
        await client.query('UPDATE essay_drafts SET grouping_meta=$2,updated_at=now() WHERE id=$1',[draftId,JSON.stringify(meta)]);
        const existing=(await client.query('SELECT id,status FROM essay_draft_jobs WHERE draft_id=$1 ORDER BY created_at DESC LIMIT 1',[draftId])).rows[0];
        if(group.processingStatus==='queued'&&!existing){
          const pages=(await client.query('SELECT id FROM essay_draft_pages WHERE draft_id=$1 ORDER BY page_order',[draftId])).rows;
          const polishJobId=id();
          await client.query("INSERT INTO essay_draft_jobs(id,draft_id,mode,page_ids,status) VALUES($1,$2,'photos',$3,'queued')",[polishJobId,draftId,JSON.stringify(pages.map(p=>p.id))]);
          group.polishJobId=polishJobId;
        }
        if(existing)group.processingStatus=existing.status;
        await client.query('INSERT INTO essay_draft_events(id,draft_id,action,actor_key,after_state) VALUES($1,$2,$3,$4,$5)',[id(),draftId,'batch_identity_confirmed',actor(req),JSON.stringify(meta)]);
        const detectedName=limit(original.detectedStudentName,40),detectedNumber=limit(original.detectedStudentNumber,40);
        if((detectedName||detectedNumber)&&(normalizeIdentity(detectedName)!==normalizeIdentity(group.studentName)||observedNumber(detectedNumber)!==observedNumber(group.studentNumber))){
          await client.query('INSERT INTO student_identity_corrections(id,source_draft_id,detected_name,detected_number,normalized_detected_name,normalized_detected_number,student_id,correct_name,correct_number,actor_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[id(),draftId,detectedName,detectedNumber,normalizeIdentity(detectedName),normalizeIdentity(detectedNumber),match.student.id,group.studentName,group.studentNumber,actor(req)]);
        }
        updated.push(group);
      }
      await client.query('UPDATE essay_import_jobs SET result=$2 WHERE id=$1',[job.id,JSON.stringify({...job.result,groups})]);
      await client.query('COMMIT');res.json({ok:true,groups:updated});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }
  app.post('/api/v1/draft-imports/:id/identities',wrap((req,res)=>confirmIdentities(req,res,req.body?.items,true)));
  app.post('/api/v1/draft-imports/:id/groups/:draftId/identity',wrap((req,res)=>confirmIdentities(req,res,[{...req.body,draftId:req.params.draftId}],false)));
  app.post('/api/v1/draft-imports/:id/pages',uploadPhoto,wrap(async(req,res)=>{
    if(!req.file)bad('请选择作文照片');
    let buffer,meta;
    try{buffer=req.file.buffer;meta=await sharp(buffer,{limitInputPixels:40000000}).metadata();if(!['jpeg','png','webp'].includes(meta.format))bad('仅支持 JPEG、PNG、WebP 图片');}
    catch(e){if(e.status)throw e;bad('仅支持有效 JPEG、PNG、WebP 图片（原图最多 25 MB）');}
    const pageId=id(),file=path.join(imageDir,`import-${pageId}.${meta.format==='jpeg'?'jpg':meta.format}`);
    const client=await db.connect();let fileWritten=false;
    try{
      await client.query('BEGIN');
      const batch=(await client.query("SELECT id FROM essay_drafts WHERE id=$1 AND kind='batch' FOR UPDATE",[req.params.id])).rows[0];
      if(!batch)bad('未找到导入批次',404);
      const slots=(await client.query('SELECT slot_no,source_fingerprint,status,page_id FROM essay_import_slots WHERE batch_id=$1 ORDER BY slot_no FOR UPDATE',[batch.id])).rows;
      let slot=null,order;
      if(slots.length){
        order=Number(req.body?.slotNo);const source=String(req.body?.fingerprint||'');
        slot=slots.find(s=>s.slot_no===order);
        if(!slot||!fingerprint(source)||slot.source_fingerprint.trim()!==source)bad('照片与待上传位置不匹配，请重新选择该照片',409);
        if(slot.status==='uploaded'){
          const existing=(await client.query('SELECT id,page_order,width,height FROM essay_draft_pages WHERE id=$1',[slot.page_id])).rows[0];
          if(!existing)bad('已上传照片不存在，请联系管理员',409);
          await client.query('COMMIT');return res.json({...pagePublic(existing),alreadyUploaded:true});
        }
      }
      const job=(await client.query('SELECT status FROM essay_import_jobs WHERE batch_id=$1 ORDER BY created_at DESC LIMIT 1',[batch.id])).rows[0];
      if(job&&job.status!=='failed')bad('本批次已开始识别，请新建批次',409);
      const count=Number((await client.query('SELECT count(*)::int AS n FROM essay_draft_pages WHERE draft_id=$1',[batch.id])).rows[0].n);
      if(count>=maxBatchPhotos)bad('每个批次最多 100 张照片');
      if(!slot)order=count+1;
      await fs.writeFile(file,buffer,{mode:0o600,flag:'wx'});fileWritten=true;
      const row=(await client.query('INSERT INTO essay_draft_pages(id,draft_id,image_file,width,height,page_order) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,page_order,width,height',[pageId,batch.id,file,meta.width,meta.height,order])).rows[0];
      if(slot)await client.query("UPDATE essay_import_slots SET status='uploaded',page_id=$3,upload_sha256=$4,uploaded_at=now() WHERE batch_id=$1 AND slot_no=$2",[batch.id,order,pageId,crypto.createHash('sha256').update(req.file.buffer).digest('hex')]);
      await client.query('UPDATE essay_drafts SET updated_at=now() WHERE id=$1',[batch.id]);
      await client.query('INSERT INTO essay_draft_events(id,draft_id,action,actor_key) VALUES($1,$2,$3,$4)',[id(),batch.id,'batch_photo_uploaded',actor(req)]);
      await client.query('COMMIT');res.status(201).json({...pagePublic(row),alreadyUploaded:false});
    }catch(e){await client.query('ROLLBACK').catch(()=>{});if(fileWritten)await fs.unlink(file).catch(()=>{});throw e;}finally{client.release();}
  }));
  app.post('/api/v1/draft-imports/:id/analyze',wrap(async(req,res)=>{
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const batch=(await client.query("SELECT id FROM essay_drafts WHERE id=$1 AND kind='batch' FOR UPDATE",[req.params.id])).rows[0];
      if(!batch)bad('未找到导入批次',404);
      const job=(await client.query('SELECT status FROM essay_import_jobs WHERE batch_id=$1 ORDER BY created_at DESC LIMIT 1',[batch.id])).rows[0];
      if(job&&job.status!=='failed')bad('本批次已经提交识别',409);
      const pages=(await client.query('SELECT id FROM essay_draft_pages WHERE draft_id=$1 ORDER BY page_order',[batch.id])).rows;
      if(!pages.length)bad('请先上传照片');
      if(pages.length>maxBatchPhotos)bad('每个批次最多 100 张照片');
      const slots=(await client.query('SELECT slot_no,status,page_id FROM essay_import_slots WHERE batch_id=$1 ORDER BY slot_no',[batch.id])).rows;
      if(slots.length&&(slots.some(s=>s.status!=='uploaded')||pages.length!==slots.length||pages.some((p,i)=>p.id!==slots[i].page_id))){
        const first=slots.find(s=>s.status!=='uploaded');bad(`还有未保存的照片${first?`，请从第 ${first.slot_no} 张继续上传`:''}`,409);
      }
      const created=(await client.query("INSERT INTO essay_import_jobs(id,batch_id,page_ids,status) VALUES($1,$2,$3,'queued') RETURNING *",[id(),batch.id,JSON.stringify(pages.map(p=>p.id))])).rows[0];
      await client.query('INSERT INTO essay_draft_events(id,draft_id,job_id,action,actor_key) VALUES($1,$2,$3,$4,$5)',[id(),batch.id,created.id,'batch_analysis_requested',actor(req)]);
      await client.query('COMMIT');res.status(202).json(jobPublic(created));
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
  }));
  async function deleteBatches(ids){
    if(!validIds(ids))bad('请选择 1 至 100 个有效批次');
    const client=await db.connect();let files=[];
    try{
      await client.query('BEGIN');
      const batches=(await client.query("SELECT id FROM essay_drafts WHERE id=ANY($1::uuid[]) AND kind='batch' ORDER BY id FOR UPDATE",[ids])).rows;
      if(batches.length!==ids.length)bad('部分批次不存在，请刷新列表后重试',404);
      const activeImports=(await client.query("SELECT id FROM essay_import_jobs WHERE batch_id=ANY($1::uuid[]) AND status IN ('queued','claimed') LIMIT 1",[ids])).rows;
      if(activeImports.length)bad('选中的批次仍在分篇，暂不能删除',409);
      const essays=(await client.query("SELECT id FROM essay_drafts WHERE kind='essay' AND grouping_meta->>'batchId'=ANY($1::text[]) ORDER BY id FOR UPDATE",[ids])).rows;
      const essayIds=essays.map(row=>row.id);
      if(essayIds.length){
        const activePolish=(await client.query("SELECT id FROM essay_draft_jobs WHERE draft_id=ANY($1::uuid[]) AND status IN ('queued','claimed') LIMIT 1",[essayIds])).rows;
        if(activePolish.length)bad('选中的批次仍有作文正在润色，暂不能删除',409);
      }
      files=(await client.query('SELECT image_file FROM essay_draft_pages WHERE draft_id=ANY($1::uuid[])',[...ids,...essayIds])).rows.map(row=>row.image_file);
      if(essayIds.length)await client.query('DELETE FROM essay_drafts WHERE id=ANY($1::uuid[])',[essayIds]);
      await client.query("DELETE FROM essay_drafts WHERE id=ANY($1::uuid[]) AND kind='batch'",[ids]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
    await Promise.all(files.map(file=>fs.unlink(file).catch(()=>{})));
    return {deleted:ids.length};
  }
  app.post('/api/v1/draft-imports/bulk-delete',wrap(async(req,res)=>res.json(await deleteBatches(req.body?.ids))));
  app.delete('/api/v1/draft-imports/:id',wrap(async(req,res)=>res.json(await deleteBatches([req.params.id]))));
  app.post('/api/v1/draft-imports/archive',wrap(async(req,res)=>{if(!validIds(req.body?.ids))bad('请选择 1 至 100 个有效批次');await sendArchive(res,req.body.ids);}));
  app.get('/api/v1/draft-imports/:id/archive',wrap(async(req,res)=>sendArchive(res,[req.params.id])));
  app.get('/api/v1/draft-imports/:id/document',wrap(async(req,res)=>{
    const batch=(await q("SELECT id,class_name FROM essay_drafts WHERE id=$1 AND kind='batch'",[req.params.id]))[0];
    if(!batch)bad('未找到导入批次',404);
    const job=await currentGroups(await latest(batch.id));
    if(!job||job.status!=='done')bad('请等待分篇完成后下载',409);
    if((job.result?.groups||[]).some(g=>g.isEssay&&!g.completion))bad('旧批次尚未经过缺页检查，请重新导入照片',409);
    const className=safeName(batch.class_name);
    if(!className)bad('该批次未记录班级，请重新导入照片');
    const day=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
    const {essays,failures}=await collectDocument(q,batch,job);
    const word=await essayDocument(essays,failures);
    res.set('Cache-Control','no-store');res.attachment(`${className}-作文润色结果-${day}.docx`);res.send(word);
  }));
  app.get('/api/v1/draft-imports/jobs/next',wrap(async(_req,res)=>{
    const client=await db.connect();let job;
    try{await client.query('BEGIN');job=(await client.query("SELECT * FROM essay_import_jobs WHERE status='queued' OR (status='claimed' AND claimed_at<now()-interval '20 minutes') ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED")).rows[0];if(job)await client.query("UPDATE essay_import_jobs SET status='claimed',claimed_at=now(),attempts=attempts+1 WHERE id=$1",[job.id]);await client.query('COMMIT');}
    catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    if(!job)return res.json({job:null});
    const batch=(await q('SELECT grade_level,assignment_prompt FROM essay_drafts WHERE id=$1',[job.batch_id]))[0];
    res.json({job:{id:job.id,gradeLevel:batch.grade_level,assignmentPrompt:batch.assignment_prompt,imageUrls:job.page_ids.map(pageId=>`/draft-pages/${pageId}/image`),checkpoint:job.result?.version===1?job.result:null}});
  }));
  app.post('/api/v1/draft-imports/jobs/:id/checkpoint',wrap(async(req,res)=>{
    const job=(await q('SELECT id,status,page_ids,result FROM essay_import_jobs WHERE id=$1',[req.params.id]))[0];
    if(!job)bad('未找到任务',404);
    if(job.status!=='claimed')bad('任务未被领取',409);
    const start=Number(req.body?.start),count=Number(req.body?.count);
    if(!Number.isInteger(start)||start<0||!Number.isInteger(count)||count<1||count>20||start+count>job.page_ids.length)bad('分段位置无效');
    const groups=validateImportGroups(req.body?.groups,count);
    const chunks=(job.result?.version===1&&Array.isArray(job.result.chunks)?job.result.chunks:[]).filter(x=>x.start!==start);
    const totalChunks=Number(req.body?.totalChunks);
    if(!Number.isInteger(totalChunks)||totalChunks<1||totalChunks>7||totalChunks<chunks.length+1)bad('分段总数无效');
    chunks.push({start,count,groups});chunks.sort((a,b)=>a.start-b.start);
    await q("UPDATE essay_import_jobs SET result=$2,claimed_at=now() WHERE id=$1 AND status='claimed'",[job.id,JSON.stringify({version:1,chunks,completedChunks:chunks.length,totalChunks})]);
    res.json({ok:true,completedChunks:chunks.length});
  }));
  app.post('/api/v1/draft-imports/jobs/:id/heartbeat',wrap(async(req,res)=>{
    const rows=await q("UPDATE essay_import_jobs SET claimed_at=now() WHERE id=$1 AND status='claimed' RETURNING id",[req.params.id]);
    if(!rows.length)bad('任务未被领取',409);
    res.json({ok:true});
  }));
  app.post('/api/v1/draft-imports/jobs/:id/result',wrap(async(req,res)=>{
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const job=(await client.query('SELECT * FROM essay_import_jobs WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
      if(!job)bad('未找到任务',404);
      if(job.status==='done'){await client.query('COMMIT');return res.json({ok:true,alreadyDone:true});}
      if(job.status!=='claimed')bad('任务未被领取',409);
      const batch=(await client.query("SELECT * FROM essay_drafts WHERE id=$1 AND kind='batch' FOR UPDATE",[job.batch_id])).rows[0];
      if(!batch)bad('未找到导入批次',404);
      const pages=(await client.query('SELECT * FROM essay_draft_pages WHERE draft_id=$1 ORDER BY page_order FOR UPDATE',[batch.id])).rows;
      if(pages.length!==job.page_ids.length||pages.some((p,i)=>p.id!==job.page_ids[i]))bad('导入照片在识别期间发生变化',409);
      const groups=validateImportGroups(req.body?.groups,pages.length);
      const result=[],rosterRows=await roster();
      const corrections=rosterRows?(await client.query('SELECT id,normalized_detected_name,normalized_detected_number,student_id FROM student_identity_corrections')).rows:[];
      for(let index=0;index<groups.length;index++){
        const group=groups[index],draftId=id(),title=batch.title!=='批量照片导入'?batch.title:group.title||(group.isEssay?`未识别题目（第 ${index+1} 篇）`:`非作文材料（第 ${index+1} 组）`);
        const identity=group.isEssay&&rosterRows?resolveRosterIdentity(rosterRows,group,corrections):null;
        if(identity?.source==='correction'&&identity.correctionIds.length)await client.query('UPDATE student_identity_corrections SET use_count=use_count+1,last_used_at=now() WHERE id=ANY($1::uuid[])',[identity.correctionIds]);
        const identityWarning=identity?.nameConflict?'照片姓名与名册姓名不一致，已按学号匹配，请复核。':identity?.source==='correction'?'已按本班教师确认的历史纠正记录匹配，请复核。':'';
        const warning=[group.warning,identityWarning].filter(Boolean).join(' ');
        const studentName=identity?.status==='matched'?identity.student.display_name:rosterRows?'':group.studentName;
        const studentNumber=identity?.status==='matched'?identity.student.student_number||'':rosterRows?'':group.studentNumber;
        const failureReason=identity?.status==='needs_identity'?[identity.reason,group.completion==='complete'?'':group.failureReason].filter(Boolean).join('；'):group.isEssay&&group.completion==='complete'&&(studentName||studentNumber)?'':group.failureReason;
        const processingStatus=!group.isEssay?'skipped':identity?.status==='needs_identity'?'needs_identity':!failureReason?'queued':'failed';
        const meta={batchId:batch.id,sourcePhotoNumbers:group.pageIndices,confidence:group.confidence,reason:group.reason,warning,detectedTitle:group.title,titleSource:batch.title!=='批量照片导入'?'teacher':group.title?'photo':'unknown',isEssay:group.isEssay,detectedStudentName:group.studentName,detectedStudentNumber:group.studentNumber,studentName,studentNumber,identitySource:identity?.source||'',identityStatus:identity?.status||'unverified',completion:group.completion,completionFailureReason:group.completionFailureReason||'',failureReason,processingStatus};
        await client.query("INSERT INTO essay_drafts(id,title,grade_level,assignment_prompt,kind,grouping_meta,created_by) VALUES($1,$2,$3,$4,'essay',$5,$6)",[draftId,title,batch.grade_level,batch.assignment_prompt,JSON.stringify(meta),batch.created_by||null]);
        const pageIds=[];
        for(let position=0;position<group.pageIndices.length;position++){
          const page=pages[group.pageIndices[position]-1];pageIds.push(page.id);
          await client.query('UPDATE essay_draft_pages SET draft_id=$2,page_order=$3 WHERE id=$1',[page.id,draftId,position+1]);
        }
        let polishJobId=null;
        if(processingStatus==='queued'){polishJobId=id();await client.query("INSERT INTO essay_draft_jobs(id,draft_id,mode,page_ids,status) VALUES($1,$2,'photos',$3,'queued')",[polishJobId,draftId,JSON.stringify(pageIds)]);}
        await client.query('INSERT INTO essay_draft_events(id,draft_id,job_id,action,actor_key,after_state) VALUES($1,$2,$3,$4,$5,$6)',[id(),draftId,polishJobId,'batch_group_created','agent-worker',JSON.stringify(meta)]);
        result.push({draftId,title,detectedTitle:group.title,titleSource:meta.titleSource,pageIds,sourcePhotoNumbers:group.pageIndices,confidence:group.confidence,reason:group.reason,warning,isEssay:group.isEssay,detectedStudentName:group.studentName,detectedStudentNumber:group.studentNumber,studentName,studentNumber,identitySource:meta.identitySource,identityStatus:meta.identityStatus,completion:group.completion,completionFailureReason:group.completionFailureReason||'',failureReason,processingStatus,polishJobId});
      }
      const hash=/^[a-f0-9]{64}$/.test(req.body?.workerMeta?.promptHash||'')?req.body.workerMeta.promptHash:null;
      const version=limit(req.body?.workerMeta?.workerVersion,80);
      await client.query("UPDATE essay_import_jobs SET status='done',result=$2,prompt_hash=$3,worker_version=$4,completed_at=now() WHERE id=$1",[job.id,JSON.stringify({groups:result}),hash,version]);
      await client.query('COMMIT');res.json({ok:true,groups:result.length});
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
  }));
  app.post('/api/v1/draft-imports/jobs/:id/fail',wrap(async(req,res)=>{
    const row=(await q("UPDATE essay_import_jobs SET status='failed',error_message=$2,completed_at=now() WHERE id=$1 AND status='claimed' RETURNING id",[req.params.id,limit(req.body?.error||'识别失败',160)]))[0];
    if(!row)return res.status(404).json({error:'未找到任务'});res.json({ok:true});
  }));
}
