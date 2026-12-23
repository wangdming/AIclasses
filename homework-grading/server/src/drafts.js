import {offerObject} from './oss-transport.js';
import {checkEdit,editConflict} from './edit-revision.js';
import express from 'express';
import multer from 'multer';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {essayDocument} from './essay-docx.js';
import {validDraftPolish} from './draft-polish-validation.js';

const id=()=>crypto.randomUUID();
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:25*1024*1024,files:1}});
const limit=(value,max)=>String(value??'').trim().slice(0,max);
const fail=(res,e)=>{const status=e.status||500;if(status===500)console.error(e);res.status(status).json({error:status===500?'操作失败，请稍后重试':e.message});};
const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(e=>fail(res,e));
const bad=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const publicPage=p=>({id:p.id,draft_id:p.draft_id,width:p.width,height:p.height,page_order:p.page_order,imageUrl:`/grading-api/api/v1/draft-pages/${p.id}/image`});
const publicJob=j=>j&&({id:j.id,editVersion:j.edit_version,status:j.status,mode:j.mode,originalText:j.original_text,polishedText:j.polished_text,changeNotes:j.change_notes,uncertainties:j.uncertainties,teacherOriginalText:j.teacher_original_text,teacherPolishedText:j.teacher_polished_text,reviewedAt:['teacher','system'].includes(j.review_source)?j.reviewed_at:null,reviewSource:['teacher','system'].includes(j.review_source)?j.review_source:null,errorMessage:j.error_message,createdAt:j.created_at,completedAt:j.completed_at});

export function mountDrafts(app,{db,imageDir,secret}){
  const q=(sql,args=[])=>db.query(sql,args).then(r=>r.rows);
  const actor=req=>crypto.createHmac('sha256',secret).update(req.get('authorization')||req.get('cookie')||'').digest('hex').slice(0,24);
  const event=(req,draftId,jobId,action,fields=[],before=null,after=null,execute=q)=>execute('INSERT INTO essay_draft_events(id,draft_id,job_id,action,changed_fields,actor_key,before_state,after_state) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id(),draftId,jobId,action,fields,actor(req),before?JSON.stringify(before):null,after?JSON.stringify(after):null]);
  const pending=draftId=>q("SELECT id FROM essay_draft_jobs WHERE draft_id=$1 AND status IN ('queued','claimed') LIMIT 1",[draftId]);
  app.get('/api/v1/drafts',wrap(async(_req,res)=>res.json(await q("SELECT d.id,d.title,d.grade_level,d.assignment_prompt,d.grouping_meta,d.created_at,d.updated_at,(SELECT count(*)::int FROM essay_draft_pages p WHERE p.draft_id=d.id) AS page_count FROM essay_drafts d WHERE d.kind='essay' ORDER BY d.updated_at DESC LIMIT 100"))));
  app.get('/api/v1/drafts/search',wrap(async(req,res)=>{
    const date=limit(req.query.date,10),title=limit(req.query.title,100),studentName=limit(req.query.studentName,40),studentNumber=limit(req.query.studentNumber,40);
    if(date){
      const parsed=/^\d{4}-\d{2}-\d{2}$/.test(date)?new Date(`${date}T00:00:00Z`):null;
      if(!parsed||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==date)bad('查询日期无效');
    }
    const page=Math.max(1,Math.min(10000,Number.parseInt(req.query.page,10)||1)),pageSize=10;
    const args=[date||null,title||null,studentName||null,studentNumber||null];
    const where=`d.kind='essay' AND ($1::text IS NULL OR (d.created_at AT TIME ZONE 'Asia/Shanghai')::date=$1::date)
      AND ($2::text IS NULL OR position(lower($2) in lower(d.title))>0)
      AND ($3::text IS NULL OR position($3 in coalesce(d.grouping_meta->>'studentName',''))>0)
      AND ($4::text IS NULL OR position($4 in coalesce(d.grouping_meta->>'studentNumber',''))>0)`;
    const total=Number((await q(`SELECT count(*)::int AS n FROM essay_drafts d WHERE ${where}`,args))[0].n);
    const items=await q(`SELECT d.id,d.title,d.grade_level,d.grouping_meta,d.created_at,
      (SELECT count(*)::int FROM essay_draft_pages p WHERE p.draft_id=d.id) AS page_count,
      j.status AS job_status,j.error_message AS job_error
      FROM essay_drafts d LEFT JOIN LATERAL (SELECT status,error_message FROM essay_draft_jobs WHERE draft_id=d.id ORDER BY created_at DESC LIMIT 1) j ON true
      WHERE ${where} ORDER BY d.created_at DESC,d.id DESC LIMIT $5 OFFSET $6`,[...args,pageSize,(page-1)*pageSize]);
    res.json({items,total,page,pageSize});
  }));
  app.post('/api/v1/drafts',wrap(async(req,res)=>{
    const title=limit(req.body?.title,100),grade=limit(req.body?.gradeLevel,20),prompt=limit(req.body?.assignmentPrompt,1000);
    if(!title||!grade)bad('请填写标题和年级');
    const row=(await q('INSERT INTO essay_drafts(id,title,grade_level,assignment_prompt,created_by) VALUES($1,$2,$3,$4,$5) RETURNING *',[id(),title,grade,prompt||null,req.teacherId||null]))[0];
    await event(req,row.id,null,'draft_created');res.status(201).json(row);
  }));
  app.get('/api/v1/drafts/:id',wrap(async(req,res)=>{
    const draft=(await q('SELECT * FROM essay_drafts WHERE id=$1',[req.params.id]))[0];if(!draft)return res.status(404).json({error:'未找到草稿'});
    const pages=await q('SELECT * FROM essay_draft_pages WHERE draft_id=$1 ORDER BY page_order',[draft.id]);
    const jobs=await q('SELECT * FROM essay_draft_jobs WHERE draft_id=$1 ORDER BY created_at DESC LIMIT 20',[draft.id]);
    res.json({draft,pages:pages.map(publicPage),jobs:jobs.map(publicJob)});
  }));
  app.patch('/api/v1/drafts/:id',wrap(async(req,res)=>{
    const title=limit(req.body?.title,100),grade=limit(req.body?.gradeLevel,20),prompt=limit(req.body?.assignmentPrompt,1000);
    if(!title||!grade)bad('请填写标题和年级');
    const row=(await q('UPDATE essay_drafts SET title=$2,grade_level=$3,assignment_prompt=$4,updated_at=now() WHERE id=$1 RETURNING *',[req.params.id,title,grade,prompt||null]))[0];
    if(!row)return res.status(404).json({error:'未找到草稿'});
    await event(req,row.id,null,'draft_edited',['title','grade_level','assignment_prompt']);res.json(row);
  }));
  app.post('/api/v1/drafts/bulk-delete',wrap(async(req,res)=>{
    const ids=req.body?.ids;
    if(!Array.isArray(ids)||!ids.length||ids.length>100||ids.some(value=>typeof value!=='string'||!/^[0-9a-f-]{36}$/i.test(value))||new Set(ids).size!==ids.length)bad('请选择 1 至 100 篇有效草稿');
    const client=await db.connect();let files=[];
    try{
      await client.query('BEGIN');
      const drafts=(await client.query("SELECT id,grouping_meta FROM essay_drafts WHERE id=ANY($1::uuid[]) AND kind='essay' ORDER BY id FOR UPDATE",[ids])).rows;
      if(drafts.length!==ids.length)bad('部分草稿不存在，请刷新列表后重试',404);
      const active=(await client.query("SELECT draft_id FROM essay_draft_jobs WHERE draft_id=ANY($1::uuid[]) AND status IN ('queued','claimed') LIMIT 1",[ids])).rows;
      if(active.length)bad('选中的草稿仍在 AI 处理中，暂不能删除',409);
      files=(await client.query('SELECT image_file FROM essay_draft_pages WHERE draft_id=ANY($1::uuid[])',[ids])).rows.map(row=>row.image_file);
      const batchIds=[...new Set(drafts.map(row=>row.grouping_meta?.batchId).filter(Boolean))];
      if(batchIds.length){
        const jobs=(await client.query('SELECT id,result FROM essay_import_jobs WHERE batch_id=ANY($1::uuid[]) AND result IS NOT NULL ORDER BY id FOR UPDATE',[batchIds])).rows;
        const deleted=new Set(ids);
        for(const job of jobs){
          const groups=job.result?.groups?.filter(group=>!deleted.has(group.draftId));
          if(groups?.length!==job.result?.groups?.length)await client.query('UPDATE essay_import_jobs SET result=$2 WHERE id=$1',[job.id,JSON.stringify({...job.result,groups})]);
        }
      }
      await client.query("DELETE FROM essay_drafts WHERE id=ANY($1::uuid[]) AND kind='essay'",[ids]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
    await Promise.all(files.map(file=>fs.unlink(file).catch(()=>{})));
    res.json({deleted:ids.length});
  }));
  app.delete('/api/v1/drafts/:id',wrap(async(req,res)=>{
    if((await pending(req.params.id)).length)bad('AI 处理中，暂不能删除草稿',409);
    const client=await db.connect();let files=[];
    try{
      await client.query('BEGIN');
      const draft=(await client.query('SELECT id,grouping_meta FROM essay_drafts WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
      if(!draft){await client.query('ROLLBACK');return res.status(404).json({error:'未找到草稿'});}
      files=(await client.query('SELECT image_file FROM essay_draft_pages WHERE draft_id=$1',[draft.id])).rows.map(x=>x.image_file);
      if(draft.grouping_meta?.batchId){
        const jobs=(await client.query('SELECT id,result FROM essay_import_jobs WHERE batch_id=$1 AND result IS NOT NULL FOR UPDATE',[draft.grouping_meta.batchId])).rows;
        for(const job of jobs){
          const groups=job.result?.groups?.filter(group=>group.draftId!==draft.id);
          if(groups?.length!==job.result?.groups?.length)await client.query('UPDATE essay_import_jobs SET result=$2 WHERE id=$1',[job.id,JSON.stringify({...job.result,groups})]);
        }
      }
      await client.query('DELETE FROM essay_drafts WHERE id=$1',[draft.id]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
    await Promise.all(files.map(file=>fs.unlink(file).catch(()=>{})));res.json({deleted:true});
  }));
  app.post('/api/v1/drafts/:id/pages',upload.single('file'),wrap(async(req,res)=>{
    if(!req.file)bad('请选择草稿照片');
    if(!(await q("SELECT id FROM essay_drafts WHERE id=$1 AND kind='essay'",[req.params.id])).length)return res.status(404).json({error:'未找到草稿'});
    if((await pending(req.params.id)).length)bad('AI 处理中，暂不能上传新页',409);
    const count=Number((await q('SELECT count(*)::int AS n FROM essay_draft_pages WHERE draft_id=$1',[req.params.id]))[0].n);
    if(count>=8)bad('每篇草稿最多 8 页');
    let buffer,meta;
    try{buffer=req.file.buffer;meta=await sharp(buffer,{limitInputPixels:40000000}).metadata();if(!['jpeg','png','webp'].includes(meta.format))bad('仅支持 JPEG、PNG、WebP 图片');}
    catch(e){if(e.status)throw e;bad('仅支持有效 JPEG、PNG、WebP 图片（最多 25 MB）');}
    const pageId=id(),file=path.join(imageDir,`draft-${pageId}.${meta.format==='jpeg'?'jpg':meta.format}`);
    await fs.writeFile(file,buffer,{mode:0o600,flag:'wx'});
    try{
      const row=(await q('INSERT INTO essay_draft_pages(id,draft_id,image_file,width,height,page_order) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[pageId,req.params.id,file,meta.width,meta.height,count+1]))[0];
      await q('UPDATE essay_drafts SET updated_at=now() WHERE id=$1',[req.params.id]);await event(req,req.params.id,null,'photo_uploaded');res.status(201).json(publicPage(row));
    }catch(e){await fs.unlink(file).catch(()=>{});throw e;}
  }));
  app.get('/api/v1/draft-pages/:id/image',wrap(async(req,res)=>{
    const row=(await q('SELECT image_file FROM essay_draft_pages WHERE id=$1',[req.params.id]))[0];if(!row)return res.status(404).json({error:'未找到照片'});
    const ext=path.extname(row.image_file).slice(1);
    if(await offerObject(req,res,row.image_file,'image/'+(ext==='jpg'?'jpeg':ext)))return;
    res.type(path.extname(row.image_file).slice(1)==='jpg'?'jpeg':path.extname(row.image_file).slice(1)).send(await fs.readFile(row.image_file));
  }));
  app.delete('/api/v1/draft-pages/:id',wrap(async(req,res)=>{
    const page=(await q('SELECT * FROM essay_draft_pages WHERE id=$1',[req.params.id]))[0];if(!page)return res.status(404).json({error:'未找到照片'});
    if((await pending(page.draft_id)).length)bad('AI 处理中，暂不能删除照片',409);
    await q('DELETE FROM essay_draft_pages WHERE id=$1',[page.id]);
    await q('UPDATE essay_draft_pages SET page_order=page_order-1 WHERE draft_id=$1 AND page_order>$2',[page.draft_id,page.page_order]);
    await fs.unlink(page.image_file).catch(()=>{});await event(req,page.draft_id,null,'photo_deleted');res.json({deleted:true});
  }));
  app.post('/api/v1/drafts/:id/reorder',wrap(async(req,res)=>{
    if((await pending(req.params.id)).length)bad('AI 处理中，暂不能调整顺序',409);
    const order=req.body?.pageIds;if(!Array.isArray(order)||order.length>8||new Set(order).size!==order.length)bad('页序无效');
    const pages=await q('SELECT id FROM essay_draft_pages WHERE draft_id=$1',[req.params.id]);
    if(pages.length!==order.length||pages.some(p=>!order.includes(p.id)))bad('页序与当前照片不一致');
    const client=await db.connect();try{await client.query('BEGIN');await client.query('UPDATE essay_draft_pages SET page_order=page_order+100 WHERE draft_id=$1',[req.params.id]);for(let i=0;i<order.length;i++)await client.query('UPDATE essay_draft_pages SET page_order=$2 WHERE id=$1',[order[i],i+1]);await client.query('COMMIT');}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
    await event(req,req.params.id,null,'pages_reordered');res.json({ok:true});
  }));
  app.post('/api/v1/drafts/:id/polish',wrap(async(req,res)=>{
    const draft=(await q('SELECT * FROM essay_drafts WHERE id=$1',[req.params.id]))[0];if(!draft)return res.status(404).json({error:'未找到草稿'});
    if(draft.grouping_meta?.identityStatus==='needs_identity')bad('请先核对学生姓名或学号，再按名册确认身份',409);
    if(draft.grouping_meta?.batchId&&draft.grouping_meta?.completion&&draft.grouping_meta.completion!=='complete')bad('原照片可能缺页，请先补齐并核对作文结尾',409);
    if((await pending(draft.id)).length)bad('已有待处理任务',409);
    const source=limit(req.body?.sourceText,20000),mode=source?'corrected_text':'photos';
    const pages=await q('SELECT id FROM essay_draft_pages WHERE draft_id=$1 ORDER BY page_order',[draft.id]);
    if(mode==='photos'&&!pages.length)bad('请先上传草稿照片');
    const job=(await q("INSERT INTO essay_draft_jobs(id,draft_id,mode,page_ids,source_override) VALUES($1,$2,$3,$4,$5) RETURNING *",[id(),draft.id,mode,JSON.stringify(pages.map(p=>p.id)),source||null]))[0];
    await event(req,draft.id,job.id,'ai_requested');res.status(202).json(publicJob(job));
  }));
  app.patch('/api/v1/draft-jobs/:id/review',wrap(async(req,res)=>{
    const job=(await q('SELECT * FROM essay_draft_jobs WHERE id=$1',[req.params.id]))[0];if(!job)return res.status(404).json({error:'未找到任务'});
    if(job.status!=='done')bad('AI 尚未完成',409);
    const original=limit(req.body?.originalText,20000),polished=limit(req.body?.polishedText,20000);
    if(!original||!polished)bad('原文和审定稿均不能为空');
    const approved=req.body?.approve===true;
    checkEdit(job,req.body);
    const client=await db.connect();
    let updated;
    try{
      await client.query('BEGIN');
      updated=(await client.query(`UPDATE essay_draft_jobs SET teacher_original_text=$2,teacher_polished_text=$3,
        reviewed_at=$4,review_source=$5 WHERE id=$1 AND edit_version=$6 AND status='done' RETURNING *`,
        [job.id,original,polished,approved?new Date():null,approved?'teacher':null,job.edit_version])).rows[0];
      if(!updated)editConflict();
      const fields=[];
      if(original!==job.teacher_original_text)fields.push('original_text');
      if(polished!==job.teacher_polished_text)fields.push('polished_text');
      if(approved)fields.push('reviewed_at');
      await event(req,job.draft_id,job.id,approved?'teacher_approved':'teacher_saved',fields,
        {originalText:job.teacher_original_text,polishedText:job.teacher_polished_text,reviewedAt:job.reviewed_at},
        {originalText:updated.teacher_original_text,polishedText:updated.teacher_polished_text,reviewedAt:updated.reviewed_at},
        (sql,args)=>client.query(sql,args));
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
    finally{await client.release();}
    res.json(publicJob(updated));
  }));
  app.post('/api/v1/draft-jobs/:id/document',wrap(async(req,res)=>{
    const job=(await q('SELECT * FROM essay_draft_jobs WHERE id=$1',[req.params.id]))[0];
    if(!job)return res.status(404).json({error:'未找到任务'});
    if(job.status!=='done')bad('润色尚未完成',409);
    const draft=(await q('SELECT title,class_name,grouping_meta FROM essay_drafts WHERE id=$1',[job.draft_id]))[0];
    if(!draft)bad('未找到草稿',404);
    const text=limit(req.body?.polishedText,20000)||job.teacher_polished_text||job.polished_text;
    if(!text)bad('润色稿为空');
    let className=draft.class_name||'',studentName=draft.grouping_meta?.studentName||'',studentNumber=draft.grouping_meta?.studentNumber||'';
    if(draft.grouping_meta?.batchId){const batch=(await q('SELECT class_name FROM essay_drafts WHERE id=$1',[draft.grouping_meta.batchId]))[0];className=batch?.class_name||className;}
    const word=await essayDocument([{title:draft.title,className,studentName,studentNumber,text}]);
    await event(req,job.draft_id,job.id,'draft_document_downloaded',['polished_text']);
    res.set('Cache-Control','no-store');res.attachment(`${draft.title.replace(/[\\/:*?"<>|]/g,'-')}-润色示例稿.docx`);res.send(word);
  }));
  app.get('/api/v1/draft-jobs/next',wrap(async(_req,res)=>{
    const client=await db.connect();let job;
    try{await client.query('BEGIN');job=(await client.query("SELECT * FROM essay_draft_jobs WHERE status='queued' OR (status='claimed' AND claimed_at<now()-interval '15 minutes') ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED")).rows[0];if(job)await client.query("UPDATE essay_draft_jobs SET status='claimed',claimed_at=now(),attempts=attempts+1 WHERE id=$1",[job.id]);await client.query('COMMIT');}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
    if(!job)return res.json({job:null});
    const draft=(await q('SELECT title,grade_level,assignment_prompt FROM essay_drafts WHERE id=$1',[job.draft_id]))[0];
    res.json({job:{id:job.id,mode:job.mode,title:draft.title,gradeLevel:draft.grade_level,assignmentPrompt:draft.assignment_prompt,sourceText:job.source_override,imageUrls:job.mode==='photos'?job.page_ids.map(p=>`/draft-pages/${p}/image`):[]}});
  }));
  app.post('/api/v1/draft-jobs/:id/result',wrap(async(req,res)=>{
    const job=(await q('SELECT * FROM essay_draft_jobs WHERE id=$1',[req.params.id]))[0];if(!job)return res.status(404).json({error:'未找到任务'});
    if(job.status==='done')return res.json({ok:true,alreadyDone:true});
    if(job.status!=='claimed')bad('任务未被领取',409);
    const original=job.mode==='corrected_text'?job.source_override:limit(req.body?.originalText,20000);
    const polished=limit(req.body?.polishedText,20000);
    const notes=Array.isArray(req.body?.changeNotes)?req.body.changeNotes.slice(0,20).map(x=>limit(x,300)).filter(Boolean):[];
    const uncertain=Array.isArray(req.body?.uncertainties)?req.body.uncertainties.slice(0,30).map(x=>limit(x,300)).filter(Boolean):[];
    if(!original||!polished)bad('AI 结果缺少原文或示例稿');
    if(!validDraftPolish(original,polished,notes))bad('润色稿未落实可核对的修改');
    const hash=/^[a-f0-9]{64}$/.test(req.body?.workerMeta?.promptHash||'')?req.body.workerMeta.promptHash:null;
    const version=limit(req.body?.workerMeta?.workerVersion,80);
    const systemChecked=uncertain.length===0;
    const row=(await q("UPDATE essay_draft_jobs SET status='done',original_text=$2,polished_text=$3,change_notes=$4,uncertainties=$5,prompt_hash=$6,worker_version=$7,completed_at=now(),reviewed_at=CASE WHEN $8 THEN now() ELSE NULL END,review_source=CASE WHEN $8 THEN 'system' ELSE NULL END WHERE id=$1 AND status='claimed' RETURNING id",[job.id,original,polished,JSON.stringify(notes),JSON.stringify(uncertain),hash,version,systemChecked]))[0];
    if(!row)bad('任务状态已改变',409);
    console.info('草稿候选已保存 '+JSON.stringify({jobId:job.id,draftId:job.draft_id,
      mode:job.mode,changeNoteCount:notes.length,uncertaintyCount:uncertain.length,
      promptHash:hash,workerVersion:version,systemChecked,teacherReviewed:false}));
    res.json({ok:true});
  }));
  app.post('/api/v1/draft-jobs/:id/fail',wrap(async(req,res)=>{
    const row=(await q("UPDATE essay_draft_jobs SET status='failed',error_message=$2,completed_at=now() WHERE id=$1 AND status='claimed' RETURNING id",[req.params.id,limit(req.body?.error||'处理失败',160)]))[0];
    if(!row)return res.status(404).json({error:'未找到任务'});res.json({ok:true});
  }));
}
