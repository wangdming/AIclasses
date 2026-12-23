import {offerObject} from './oss-transport.js';
import {syncCollectionGrading,failCollectionJob} from './collection-result.js';
import express from 'express';
import multer from 'multer';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {cleanAnchor,cleanNote,cleanCategory,cleanSeverity,cleanResult,isCompositionHomework} from './grade.js';
import {cleanMark,rotateMark} from './marks.js';
import {exportPng} from './export.js';
import {mountTalks} from './talks.js';
import {mountTeacherTalkRecords} from './talk-records.js';
import {mountDrafts} from './drafts.js';
import {mountDraftImports} from './draft-imports.js';
import {mountCompositionImports} from './composition-imports.js';
import {mountHomeworkDesigns} from './homework-designs.js';
import {mountTimedHomework} from './timed-homework.js';
import {mountTimedBlankTemplate} from './timed-blank-template.js';
import {mountMiniPdfConversions} from './mini-pdf-conversions.js';

export async function resolveHomeworkClass(rosterClassId,rosterDb,teacherSubjects,subject,gradeLevel){
  if(!rosterClassId)return String(gradeLevel||'').trim().slice(0,20);
  const code={语文:'chinese',数学:'math',英语:'english'}[subject];
  if(!code||!teacherSubjects?.includes(code))throw Object.assign(new Error('未开通该科目的教师权限'),{status:403});
  const row=(await rosterDb.query(`SELECT g.name AS grade_name FROM organization_classes c
    JOIN organization_grades g ON g.id=c.grade_id AND g.organization_id=c.organization_id
    WHERE c.id=$1`,[rosterClassId])).rows[0];
  if(!row)throw Object.assign(new Error('班级不存在'),{status:404});
  return row.grade_name;
}

export async function mountLegacyRoutes(app,{db,imageDir,dataDir,secret,rosterDb=null,rosterClassId=null}){
mountTalks(app,{db,secret});
if(rosterClassId)mountTeacherTalkRecords(app,{db,rosterDb,rosterClassId});
mountDrafts(app,{db,imageDir,secret});
mountDraftImports(app,{db,imageDir,secret,rosterDb,rosterClassId});
mountCompositionImports(app,{db,imageDir,secret,rosterDb,rosterClassId});
if(rosterClassId)mountTimedHomework(app,{db,rosterDb,rosterClassId,imageDir});
if(rosterClassId)mountTimedBlankTemplate(app,{db,imageDir});
if(rosterClassId)mountMiniPdfConversions(app,{db,imageDir,secret});
await mountHomeworkDesigns(app,{db,dataDir,rosterDb,rosterClassId});
const query=(sql,args=[])=>db.query(sql,args).then(x=>x.rows);
const id=()=>crypto.randomUUID();
async function transaction(fn){const client=await db.connect();try{await client.query('BEGIN');const result=await fn(client);await client.query('COMMIT');return result;}catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}}
const eventState=row=>row&&Object.fromEntries(['id','page_id','index','anchor','note','quote','suggestion','category','severity','status','source','confidence','kind','geometry','color','overall_comment','reviewed_at','width','height'].filter(key=>key in row).map(key=>[key,row[key]]));
const changedFields=(before,after)=>[...new Set([...Object.keys(before||{}),...Object.keys(after||{})])].filter(key=>JSON.stringify(before?.[key])!==JSON.stringify(after?.[key]));
const reasonCodes=new Set(['ocr_error','judgment_error','location_error','wording','duplicate','ai_missed','teacher_supplement','other','test']);
function reasonFrom(req){const code=req.body?.reasonCode||null,note=String(req.body?.reasonNote||'').trim().slice(0,200);if(code&&!reasonCodes.has(code)){const error=new Error('操作原因无效');error.status=422;throw error;}return {code,note:note||null};}
async function logEvent(client,req,{pageId,targetType,targetId,jobId=null,actorType='teacher',action,before=null,after=null}){
  const token=(req.get('authorization')||'').replace(/^Bearer /,'')||(req.get('cookie')||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('grading_session='))?.slice(16)||'';
  const actorKey=actorType==='ai'?'agent-worker':crypto.createHmac('sha256',secret).update(token).digest('hex').slice(0,24);
  const {code,note}=actorType==='teacher'?reasonFrom(req):{code:null,note:null};
  if(!jobId&&targetType==='annotation'&&before?.source==='ai')jobId=(await client.query("SELECT job_id FROM grading_events WHERE target_id=$1 AND action='ai_suggested' ORDER BY created_at DESC LIMIT 1",[targetId])).rows[0]?.job_id||null;
  const a=eventState(before),b=eventState(after);
  await client.query(`INSERT INTO grading_events(id,page_id,target_type,target_id,job_id,actor_type,client_type,actor_key,action,reason_code,reason_note,before_state,after_state,changed_fields)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,[id(),pageId,targetType,targetId,jobId,actorType,actorType==='ai'?'agent_worker':req.get('authorization')?'mini':'web',actorKey,action,code,note,a,b,changedFields(a,b)]);
}
const fail=(res,e)=>{const code=e.status||(/锚点|长度|类别|级别|图片|字段|科目/.test(e.message)?422:500);if(code===500) console.error(e);res.status(code).json({error:code===500?'操作失败，请稍后重试':e.message});};
const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(e=>fail(res,e));
const missing=res=>res.status(404).json({error:'未找到记录'});
const annotations=pageId=>query('SELECT * FROM annotations WHERE page_id=$1 AND status<>\'deleted\' ORDER BY "index"',[pageId]);
const marks=pageId=>query('SELECT * FROM page_marks WHERE page_id=$1 ORDER BY created_at,id',[pageId]);
const toPage=row=>{const {image_file:_privateFile,...publicPage}=row;return {...publicPage,imageUrl:`/grading-api/api/v1/pages/${row.id}/image`};};
app.get('/api/v1/session',(req,res)=>res.json({ok:true,aiMode:'domestic_agent_worker'}));
app.get('/api/v1/homeworks',wrap(async(req,res)=>{
  const rows=await query('SELECT h.*,(SELECT count(*)::int FROM pages p WHERE p.homework_id=h.id) AS page_count FROM homeworks h ORDER BY h.created_at DESC LIMIT 100');
  res.json(rows);
}));
app.post('/api/v1/homeworks',wrap(async(req,res)=>{
  if(rosterClassId)return res.status(410).json({error:'请使用作文旁批的批量照片上传入口'});
  const title=String(req.body?.title||'').trim().slice(0,100),subject=String(req.body?.subject||'其他');
  if(!title||!['语文','数学','英语','其他'].includes(subject)) return res.status(422).json({error:'标题或科目无效'});
  const grade=await resolveHomeworkClass(rosterClassId,rosterDb,req.teacherSubjects,subject,req.body?.gradeLevel);
  const type=rosterClassId?'':String(req.body?.taskType||'').trim().slice(0,30),prompt=String(req.body?.assignmentPrompt||'').trim().slice(0,500),rubric=String(req.body?.rubric||'').trim().slice(0,500);
  const rows=await query('INSERT INTO homeworks(id,title,subject,grade_level,task_type,assignment_prompt,rubric,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[id(),title,subject,grade||null,type||null,prompt||null,rubric||null,req.teacherId||null]);
  res.status(201).json(rows[0]);
}));
app.get('/api/v1/homeworks/:id/pages',wrap(async(req,res)=>{
  const rows=await query('SELECT * FROM pages WHERE homework_id=$1 ORDER BY created_at',[req.params.id]);
  res.json(rows.map(toPage));
}));
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:8*1024*1024,files:1}});
app.post('/api/v1/homeworks/:id/pages',upload.single('file'),wrap(async(req,res)=>{
  if(rosterClassId)return res.status(410).json({error:'请使用作文旁批的批量照片上传入口'});
  if(!req.file) return res.status(422).json({error:'请选择作业照片'});
  if(!(await query('SELECT id FROM homeworks WHERE id=$1',[req.params.id])).length) return missing(res);
  let processed,meta;
  try {
    processed=await sharp(req.file.buffer,{limitInputPixels:16000000}).rotate().resize({width:2000,height:2000,fit:'inside',withoutEnlargement:true}).jpeg({quality:88,mozjpeg:true}).toBuffer();
    meta=await sharp(processed).metadata();
  }catch{ return res.status(422).json({error:'仅支持有效 JPEG、PNG、WebP 图片（最多 8 MB）'}); }
  const pageId=id(),file=path.join(imageDir,pageId+'.jpg');
  await fs.writeFile(file,processed,{mode:0o600,flag:'wx'});
  const row=await transaction(async client=>{const created=(await client.query('INSERT INTO pages(id,homework_id,image_file,width,height,status) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[pageId,req.params.id,file,meta.width,meta.height,'uploaded'])).rows[0];
    await logEvent(client,req,{pageId,targetType:'page',targetId:pageId,action:'photo_uploaded',after:created});return created;});res.status(201).json(toPage(row));
}));
app.get('/api/v1/pages/:id',wrap(async(req,res)=>{
  const rows=await query('SELECT * FROM pages WHERE id=$1',[req.params.id]);if(!rows.length)return missing(res);
  res.json({page:toPage(rows[0]),annotations:await annotations(req.params.id),marks:await marks(req.params.id)});
}));
app.get('/api/v1/pages/:id/image',wrap(async(req,res)=>{
  const rows=await query('SELECT image_file FROM pages WHERE id=$1',[req.params.id]);if(!rows.length)return missing(res);
  if(await offerObject(req,res,rows[0].image_file,'image/jpeg'))return;
  res.type('jpeg').send(await fs.readFile(rows[0].image_file));
}));
const rotateBox=(box,direction)=>direction==='cw'
  ? {x:1-box.y-box.h,y:box.x,w:box.h,h:box.w}
  : {x:box.y,y:1-box.x-box.w,w:box.h,h:box.w};
app.post('/api/v1/pages/:id/rotate',wrap(async(req,res)=>{
  const direction=req.body?.direction;
  if(!['cw','ccw'].includes(direction))return res.status(422).json({error:'旋转方向无效'});
  const client=await db.connect();let nextFile;
  try{
    await client.query('BEGIN');
    const page=(await client.query('SELECT * FROM pages WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
    if(!page){await client.query('ROLLBACK');return missing(res);}
    if(page.status==='processing'){await client.query('ROLLBACK');return res.status(409).json({error:'AI 处理期间不能旋转照片'});}
    const jpeg=await sharp(await fs.readFile(page.image_file)).rotate(direction==='cw'?90:270).jpeg({quality:88,mozjpeg:true}).toBuffer();
    const meta=await sharp(jpeg).metadata();nextFile=path.join(imageDir,id()+'.jpg');
    await fs.writeFile(nextFile,jpeg,{mode:0o600,flag:'wx'});
    const notes=(await client.query("SELECT id,anchor FROM annotations WHERE page_id=$1 AND status<>'deleted'",[page.id])).rows;
    for(const note of notes)await client.query('UPDATE annotations SET anchor=$2,updated_at=now() WHERE id=$1',[note.id,cleanAnchor(rotateBox(note.anchor,direction))]);
    const existingMarks=(await client.query('SELECT id,geometry FROM page_marks WHERE page_id=$1',[page.id])).rows;
    for(const mark of existingMarks)await client.query('UPDATE page_marks SET geometry=$2,updated_at=now() WHERE id=$1',[mark.id,rotateMark(mark.geometry,direction)]);
    const lines=Array.isArray(page.ocr_lines)?page.ocr_lines.map(line=>({...line,anchor:cleanAnchor(rotateBox(line.anchor,direction))})):[];
    const updated=(await client.query('UPDATE pages SET image_file=$2,width=$3,height=$4,ocr_lines=$5,reviewed_at=NULL WHERE id=$1 RETURNING *',[page.id,nextFile,meta.width,meta.height,JSON.stringify(lines)])).rows[0];
    await logEvent(client,req,{pageId:page.id,targetType:'page',targetId:page.id,action:direction==='cw'?'photo_rotated_cw':'photo_rotated_ccw',before:page,after:updated});
    await client.query('COMMIT');
    await fs.unlink(page.image_file).catch(e=>console.error('old image cleanup failed',e));
    res.json(toPage(updated));
  }catch(e){await client.query('ROLLBACK').catch(()=>{});if(nextFile)await fs.unlink(nextFile).catch(()=>{});throw e;}finally{client.release();}
}));
app.post('/api/v1/pages/:id/marks',wrap(async(req,res)=>{
  let mark;try{mark=cleanMark(req.body);}catch(e){return res.status(422).json({error:e.message});}
  const row=await transaction(async client=>{const page=(await client.query('SELECT id FROM pages WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!page)return null;
    const created=(await client.query('INSERT INTO page_marks(id,page_id,kind,geometry,color) VALUES($1,$2,$3,$4,$5) RETURNING *',[id(),req.params.id,mark.kind,mark.geometry,mark.color])).rows[0];
    await client.query('UPDATE pages SET reviewed_at=NULL WHERE id=$1',[req.params.id]);await logEvent(client,req,{pageId:req.params.id,targetType:'mark',targetId:created.id,action:'mark_added',after:created});return created;});
  if(!row)return missing(res);res.status(201).json(row);
}));
app.patch('/api/v1/marks/:id',wrap(async(req,res)=>{
  const row=await transaction(async client=>{const before=(await client.query('SELECT * FROM page_marks WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!before)return null;
    const mark=cleanMark({...before,...req.body});const after=(await client.query('UPDATE page_marks SET kind=$2,geometry=$3,color=$4,updated_at=now() WHERE id=$1 RETURNING *',[req.params.id,mark.kind,mark.geometry,mark.color])).rows[0];
    await client.query('UPDATE pages SET reviewed_at=NULL WHERE id=$1',[before.page_id]);await logEvent(client,req,{pageId:before.page_id,targetType:'mark',targetId:before.id,action:'mark_edited',before,after});return after;});
  if(!row)return missing(res);res.json(row);
}));
app.delete('/api/v1/marks/:id',wrap(async(req,res)=>{
  const deleted=await transaction(async client=>{const before=(await client.query('SELECT * FROM page_marks WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!before)return false;
    await client.query('DELETE FROM page_marks WHERE id=$1',[req.params.id]);await client.query('UPDATE pages SET reviewed_at=NULL WHERE id=$1',[before.page_id]);
    await logEvent(client,req,{pageId:before.page_id,targetType:'mark',targetId:before.id,action:'mark_deleted',before});return true;});
  if(!deleted)return missing(res);res.json({deleted:true});
}));
app.post('/api/v1/pages/:id/annotations',wrap(async(req,res)=>{
  const a=req.body||{},anchor=cleanAnchor(a.anchor),note=cleanNote(a.note),category=cleanCategory(a.category),severity=cleanSeverity(a.severity);
  const row=await transaction(async client=>{
    const page=(await client.query('SELECT p.id,h.subject,h.task_type FROM pages p JOIN homeworks h ON h.id=p.homework_id WHERE p.id=$1 FOR UPDATE OF p',[req.params.id])).rows[0];if(!page)return null;
    if(isCompositionHomework(page)){
      const activeCount=Number((await client.query("SELECT count(*)::int AS n FROM annotations WHERE page_id=$1 AND status<>'deleted'",[req.params.id])).rows[0].n);
      if(activeCount>=5)throw Object.assign(new Error('作文每页最多 5 条旁批，请先删除或合并已有旁批'),{status:422});
    }
    const created=(await client.query(`INSERT INTO annotations(id,page_id,"index",anchor,note,quote,suggestion,category,severity,status,source)
      VALUES($1,$2,(SELECT COALESCE(MAX("index"),0)+1 FROM annotations WHERE page_id=$2),$3,$4,$5,$6,$7,$8,'edited','human') RETURNING *`,
      [id(),req.params.id,anchor,note,String(a.quote||'').slice(0,120),String(a.suggestion||'').slice(0,120),category,severity])).rows[0];
    await client.query('UPDATE pages SET reviewed_at=NULL WHERE id=$1',[req.params.id]);
    await logEvent(client,req,{pageId:req.params.id,targetType:'annotation',targetId:created.id,action:'teacher_added',after:created});return created;
  });if(!row)return missing(res);res.status(201).json(row);
}));
app.patch('/api/v1/annotations/:id',wrap(async(req,res)=>{
  const row=await transaction(async client=>{
    const existing=(await client.query("SELECT * FROM annotations WHERE id=$1 AND status<>'deleted' FOR UPDATE",[req.params.id])).rows[0];if(!existing)return null;
    const a=req.body||{},anchor=a.anchor===undefined?existing.anchor:cleanAnchor(a.anchor),note=a.note===undefined?existing.note:cleanNote(a.note);
    const category=a.category===undefined?existing.category:cleanCategory(a.category),severity=a.severity===undefined?existing.severity:cleanSeverity(a.severity);
    const quote=String(a.quote??existing.quote??'').slice(0,120),suggestion=String(a.suggestion??existing.suggestion??'').slice(0,120);
    const contentChanged=note!==existing.note||category!==existing.category||severity!==existing.severity||quote!==String(existing.quote??'')||suggestion!==String(existing.suggestion??'');
    const moved=JSON.stringify(anchor)!==JSON.stringify(existing.anchor);
    const status=a.status==='confirmed'?'confirmed':contentChanged?'edited':existing.status;
    if(!contentChanged&&!moved&&status===existing.status)return existing;
    const updated=(await client.query(`UPDATE annotations SET anchor=$2,note=$3,category=$4,severity=$5,quote=$6,suggestion=$7,status=$8,updated_at=now() WHERE id=$1 RETURNING *`,
      [req.params.id,anchor,note,category,severity,quote,suggestion,status])).rows[0];
    await client.query('UPDATE pages SET reviewed_at=NULL WHERE id=$1',[existing.page_id]);
    await logEvent(client,req,{pageId:existing.page_id,targetType:'annotation',targetId:existing.id,action:contentChanged?'teacher_edited':status==='confirmed'&&existing.status!=='confirmed'?'teacher_confirmed':'teacher_relocated',before:existing,after:updated});
    return updated;
  });if(!row)return missing(res);res.json(row);
}));
app.delete('/api/v1/annotations/:id',wrap(async(req,res)=>{
  const deleted=await transaction(async client=>{const before=(await client.query("SELECT * FROM annotations WHERE id=$1 AND status<>'deleted' FOR UPDATE",[req.params.id])).rows[0];if(!before)return false;
    const after=(await client.query("UPDATE annotations SET status='deleted',updated_at=now() WHERE id=$1 RETURNING *",[req.params.id])).rows[0];
    await client.query('UPDATE pages SET reviewed_at=NULL WHERE id=$1',[before.page_id]);
    await logEvent(client,req,{pageId:before.page_id,targetType:'annotation',targetId:before.id,action:'teacher_deleted',before,after});return true;});
  if(!deleted)return missing(res);res.json({deleted:true});
}));
app.patch('/api/v1/pages/:id',wrap(async(req,res)=>{
  const comment=String(req.body?.overallComment||'').slice(0,400);
  const row=await transaction(async client=>{const before=(await client.query('SELECT * FROM pages WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!before)return null;
    const after=(await client.query('UPDATE pages SET overall_comment=$2,reviewed_at=NULL WHERE id=$1 RETURNING *',[req.params.id,comment])).rows[0];
    await logEvent(client,req,{pageId:before.id,targetType:'page',targetId:before.id,action:'overall_comment_edited',before,after});return after;});if(!row)return missing(res);res.json(toPage(row));
}));
app.post('/api/v1/pages/:id/confirm',wrap(async(req,res)=>{
  const row=await transaction(async client=>{const before=(await client.query('SELECT * FROM pages WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!before)return null;
    if(before.status!=='graded'){
      const manual=(await client.query(`SELECT
        (SELECT count(*) FROM annotations WHERE page_id=$1 AND status<>'deleted' AND source='human')+
        (SELECT count(*) FROM page_marks WHERE page_id=$1) AS n`,[req.params.id])).rows[0];
      if(!Number(manual?.n))throw Object.assign(new Error('批改结果尚未生成，不能核对完成'),{status:409});
    }
    const pending=(await client.query("SELECT count(*)::int AS n FROM annotations WHERE page_id=$1 AND status='ai_draft'",[req.params.id])).rows[0].n;
    if(pending)throw Object.assign(new Error('请先逐条确认或删除 AI 待确认批注'),{status:409});
    const after=(await client.query('UPDATE pages SET reviewed_at=now() WHERE id=$1 RETURNING *',[req.params.id])).rows[0];
    await logEvent(client,req,{pageId:before.id,targetType:'page',targetId:before.id,action:'page_confirmed',before,after});return after;});if(!row)return missing(res);res.json(toPage(row));
}));
app.post('/api/v1/pages/:id/regrade',wrap(async(req,res)=>{
  if(req.body?.authorizationConfirmed!==true) return res.status(422).json({error:'须确认已获学生数据处理授权且照片已去标识化'});
  const page=await transaction(async client=>{const before=(await client.query('SELECT * FROM pages WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];if(!before)return null;
    if(before.status==='processing')throw Object.assign(new Error('本页已有待处理任务'),{status:409});
    const after=(await client.query("UPDATE pages SET status='processing',error_message=NULL,reviewed_at=NULL WHERE id=$1 RETURNING *",[before.id])).rows[0];const jobId=id();
    await client.query("INSERT INTO grading_jobs(id,page_id,status) VALUES($1,$2,'queued')",[jobId,before.id]);
    await logEvent(client,req,{pageId:before.id,targetType:'job',targetId:jobId,jobId,action:'ai_requested',before,after});return after;});
  if(!page)return missing(res);res.status(202).json(toPage(page));
}));
app.get('/api/v1/jobs/next',wrap(async(_req,res)=>{
  const client=await db.connect();
  try{
    await client.query('BEGIN');
    const rows=(await client.query(`SELECT * FROM grading_jobs WHERE status='queued' OR (status='claimed' AND claimed_at<now()-interval '15 minutes') ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows;
    if(!rows.length){await client.query('COMMIT');return res.json({job:null});}
    const job=rows[0];
    await client.query("UPDATE grading_jobs SET status='claimed',claimed_at=now(),attempts=attempts+1 WHERE id=$1",[job.id]);
    const page=(await client.query(`SELECT p.id,p.homework_id,p.width,p.height,h.subject,h.task_type,
      h.title,h.assignment_prompt,h.rubric FROM pages p JOIN homeworks h ON h.id=p.homework_id
      WHERE p.id=$1`,[job.page_id])).rows[0];
    if(!page)throw Error('作业页缺失，无法领取任务');
    if(rosterDb&&rosterClassId)await client.query(`UPDATE public.parent_homework_grading_runs r
      SET status='processing' FROM public.parent_homeworks h
      WHERE r.homework_id=h.id AND h.class_id=$2 AND r.class_homework_id=$1 AND r.status='queued'`,
      [page.homework_id,rosterClassId]);
    await client.query('COMMIT');
    res.json({job:{id:job.id,pageId:job.page_id,width:page.width,height:page.height,isComposition:isCompositionHomework(page),imageUrl:'/pages/'+page.id+'/image',assignment:{title:page.title,instructions:page.assignment_prompt,rubric:page.rubric}}});
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}));
app.post('/api/v1/jobs/:id/result',wrap(async(req,res)=>{
  const completed=(await query("SELECT id FROM grading_jobs WHERE id=$1 AND status='done'",[req.params.id]))[0];
  if(completed)return res.json({ok:true,alreadyDone:true});
  const job=(await query("SELECT * FROM grading_jobs WHERE id=$1 AND status='claimed'",[req.params.id]))[0];if(!job)return missing(res);
  const result=cleanResult(req.body);
  const homework=(await query('SELECT h.subject,h.task_type FROM homeworks h JOIN pages p ON p.homework_id=h.id WHERE p.id=$1',[job.page_id]))[0];
  if(isCompositionHomework(homework)&&(!Array.isArray(req.body?.annotations)||req.body.annotations.length<2||req.body.annotations.length>5||result.annotations.length<2))
    throw Object.assign(new Error('作文每页须生成 2—5 条可定位的旁批'),{status:422});
  if(!result.annotations.length&&!result.overallComment.trim())
    throw Object.assign(new Error('AI 未生成可核对的批改结果'),{status:422});
  const promptHash=/^[a-f0-9]{64}$/.test(req.body?.workerMeta?.promptHash||'')?req.body.workerMeta.promptHash:null;
  const workerVersion=String(req.body?.workerMeta?.workerVersion||'').slice(0,80)||null;
  const client=await db.connect();
  try{
    await client.query('BEGIN');
    const lockedJob=(await client.query('SELECT status FROM grading_jobs WHERE id=$1 FOR UPDATE',[job.id])).rows[0];
    if(lockedJob?.status==='done'){await client.query('COMMIT');return res.json({ok:true,alreadyDone:true});}
    if(lockedJob?.status!=='claimed'){await client.query('ROLLBACK');return missing(res);}
    const superseded=(await client.query("SELECT * FROM annotations WHERE page_id=$1 AND status='ai_draft' FOR UPDATE",[job.page_id])).rows;
    for(const before of superseded){const after=(await client.query("UPDATE annotations SET status='deleted',updated_at=now() WHERE id=$1 RETURNING *",[before.id])).rows[0];
      await logEvent(client,req,{pageId:job.page_id,targetType:'annotation',targetId:before.id,jobId:job.id,actorType:'ai',action:'ai_superseded',before,after});}
    let next=Number((await client.query('SELECT COALESCE(MAX("index"),0) AS n FROM annotations WHERE page_id=$1',[job.page_id])).rows[0].n)+1;
    for(const row of result.annotations){const created=(await client.query(`INSERT INTO annotations(id,page_id,"index",anchor,note,quote,suggestion,category,severity,status,source,confidence) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'ai_draft','ai',$10) RETURNING *`,[id(),job.page_id,next++,row.anchor,row.note,row.quote,row.suggestion,row.category,row.severity,row.confidence])).rows[0];
      await logEvent(client,req,{pageId:job.page_id,targetType:'annotation',targetId:created.id,jobId:job.id,actorType:'ai',action:'ai_suggested',after:created});}
    await client.query("UPDATE pages SET status='graded',overall_comment=$2,ocr_lines=$3,error_message=NULL WHERE id=$1",[job.page_id,result.overallComment,JSON.stringify(result.ocrLines)]);
    await client.query("UPDATE grading_jobs SET status='done',completed_at=now(),prompt_hash=$2,worker_version=$3,ocr_lines=$4,overall_comment=$5 WHERE id=$1",[job.id,promptHash,workerVersion,JSON.stringify(result.ocrLines),result.overallComment]);
    if(rosterDb&&rosterClassId)await syncCollectionGrading(client,job.page_id);
    await client.query('COMMIT');
    res.json({ok:true,annotations:result.annotations.length,ocrLines:result.ocrLines.length});
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}));
app.post('/api/v1/jobs/:id/fail',wrap(async(req,res)=>{
  const changed=await failCollectionJob(db,req.params.id,String(req.body?.error||'AI 处理失败').slice(0,160),rosterDb&&rosterClassId);
  if(!changed)return missing(res);
  res.json({ok:true});
}));
app.get('/api/v1/pages/:id/export',wrap(async(req,res)=>{
  const rows=await query('SELECT * FROM pages WHERE id=$1',[req.params.id]);if(!rows.length)return missing(res);
  const png=await exportPng(rows[0],await annotations(req.params.id),await marks(req.params.id));
  res.set({'Content-Type':'image/png','Content-Disposition':`attachment; filename="grading-${req.params.id}.png"`}).send(png);
}));
}
