import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {assertTeacherSubject,loadSubjectCatalog} from './teacher-subjects.js';

const id=()=>crypto.randomUUID();
const clean=(value,max)=>String(value??'').trim().slice(0,max);
const bad=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const wrap=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(e=>{const status=e.status||500;if(status===500)console.error(e);res.status(status).json({error:status===500?'操作失败，请稍后重试':e.message});});

export async function mountHomeworkDesigns(app,{db,dataDir,rosterDb=null,rosterClassId=null}){
  const catalogPath=process.env.XUZHOU_CATALOG||path.join(dataDir,'resources/xuzhou/catalog.json');
  let files=[];
  try{files=JSON.parse(await fs.readFile(catalogPath,'utf8')).files;}catch(e){console.error('徐州资源索引暂不可用：'+e.message);}
  const byId=new Map(files.map(file=>[file.id,file]));
  const q=(sql,args=[])=>db.query(sql,args).then(r=>r.rows);
  const publicFile=f=>({id:f.id,name:f.name,path:f.path,subject:f.subject,grade:f.grade,semester:f.semester,topic:f.topic,extractStatus:f.extractStatus,sha256:f.sha256});
  const publicDesign=d=>({...d,resources:(d.resource_ids||[]).map(id=>byId.get(id)).filter(Boolean).map(publicFile)});
  const checkSubject=async(req,subject)=>{
    if(!rosterClassId)return;
    assertTeacherSubject(req.teacherSubjects,subject,'homework.design.use',await loadSubjectCatalog(rosterDb));
  };

  app.get('/api/v1/homework-resources',wrap(async(req,res)=>{
    const subject=clean(req.query.subject,10),grade=Number(req.query.grade),semester=clean(req.query.semester,2),term=clean(req.query.q,80).toLowerCase();
    if(!['语文','数学','英语'].includes(subject)||!Number.isInteger(grade)||grade<1||grade>6||!['上','下'].includes(semester))bad('请先选择学科、年级和学期');
    await checkSubject(req,subject);
    const rows=files.filter(f=>f.subject===subject&&f.grade===grade&&f.semester===semester&&!f.isAnswer&&f.extractStatus==='indexed'&&(!term||(f.path+' '+f.topic).toLowerCase().includes(term)));
    res.json({resources:rows.map(publicFile),coverage:{count:rows.length,available:rows.length>0}});
  }));
  app.get('/api/v1/homework-designs',wrap(async(_req,res)=>res.json((await q('SELECT * FROM homework_designs ORDER BY created_at DESC LIMIT 50')).map(publicDesign))));
  app.post('/api/v1/homework-designs',wrap(async(req,res)=>{
    const subject=clean(req.body?.subject,10),grade=Number(req.body?.grade),semester=clean(req.body?.semester,2);
    const topic=clean(req.body?.topic,120),requirements=clean(req.body?.requirements,1000),itemCount=Number(req.body?.itemCount),minutes=Number(req.body?.minutes);
    const mix=req.body?.questionMix,difficulty=clean(req.body?.difficulty,12)||'适中';
    const resourceIds=req.body?.resourceIds;
    if(!['语文','数学','英语'].includes(subject)||!Number.isInteger(grade)||grade<1||grade>6||semester!=='上'||!topic)bad('学科、年级、学期或主题无效');
    await checkSubject(req,subject);
    if(!Number.isInteger(itemCount)||itemCount<1||itemCount>12||!Number.isInteger(minutes)||minutes<1||minutes>60)bad('题数须为 1–12，预计用时须为 1–60 分钟');
    if(!mix||!Number.isInteger(mix.basic)||!Number.isInteger(mix.understanding)||mix.basic<0||mix.understanding<0||mix.basic+mix.understanding>itemCount||!['基础','适中','进阶'].includes(difficulty))bad('基础题和理解题数量须为非负整数，合计不能超过总题数');
    if(!Array.isArray(resourceIds)||resourceIds.length<1||resourceIds.length>3||new Set(resourceIds).size!==resourceIds.length)bad('请选择 1–3 份资源');
    const selected=resourceIds.map(x=>byId.get(x));
    if(selected.some(f=>!f||f.subject!==subject||f.grade!==grade||f.semester!==semester||f.isAnswer||f.extractStatus!=='indexed'))bad('所选资源与学科、年级或学期不符');
    const designId=id(),jobId=id();
    const client=await db.connect();
    try{await client.query('BEGIN');
      const row=(await client.query('INSERT INTO homework_designs(id,subject,grade,semester,topic,requirements,item_count,minutes,resource_ids,question_mix,difficulty,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *',[designId,subject,grade,semester,topic,requirements,itemCount,minutes,JSON.stringify(resourceIds),JSON.stringify(mix),difficulty,req.teacherId||null])).rows[0];
      await client.query('INSERT INTO homework_design_jobs(id,design_id) VALUES($1,$2)',[jobId,designId]);await client.query('COMMIT');res.status(201).json(publicDesign(row));
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
  }));
  app.get('/api/v1/homework-designs/:id',wrap(async(req,res)=>{
    const row=(await q('SELECT * FROM homework_designs WHERE id=$1',[req.params.id]))[0];if(!row)return res.status(404).json({error:'未找到作业草案'});res.json(publicDesign(row));
  }));
  app.patch('/api/v1/homework-designs/:id',wrap(async(req,res)=>{
    const content=clean(req.body?.content,20000),answer=clean(req.body?.answerKey,15000);
    if(!content)bad('请填写作业内容');
    const existing=(await q('SELECT subject FROM homework_designs WHERE id=$1',[req.params.id]))[0];
    if(!existing)return res.status(404).json({error:'未找到作业草案'});
    await checkSubject(req,existing.subject);
    const row=(await q("UPDATE homework_designs SET content=$2,answer_key=$3,reviewed_at=NULL,status='review_pending',updated_at=now() WHERE id=$1 AND status IN ('review_pending','approved') RETURNING *",[req.params.id,content,answer]))[0];
    if(!row)return res.status(409).json({error:'草案尚未生成或不存在'});res.json(publicDesign(row));
  }));
  app.post('/api/v1/homework-designs/:id/approve',wrap(async(req,res)=>{
    const existing=(await q('SELECT subject FROM homework_designs WHERE id=$1',[req.params.id]))[0];
    if(!existing)return res.status(404).json({error:'未找到作业草案'});
    await checkSubject(req,existing.subject);
    const row=(await q("UPDATE homework_designs SET reviewed_at=now(),status='approved',updated_at=now() WHERE id=$1 AND status='review_pending' AND length(content)>0 RETURNING *",[req.params.id]))[0];
    if(!row)return res.status(409).json({error:'请先生成并核对作业内容'});res.json(publicDesign(row));
  }));

  app.get('/api/v1/homework-design-jobs/next',wrap(async(_req,res)=>{
    const rows=await q(`UPDATE homework_design_jobs SET status='claimed',claimed_at=now() WHERE id=(SELECT id FROM homework_design_jobs WHERE status='queued' OR (status='claimed' AND claimed_at<now()-interval '20 minutes') ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`);
    const job=rows[0];if(!job)return res.json({job:null});
    const design=(await q('SELECT * FROM homework_designs WHERE id=$1',[job.design_id]))[0];
    await q("UPDATE homework_designs SET status='processing',updated_at=now() WHERE id=$1",[design.id]);
    const sources=design.resource_ids.map(sourceId=>byId.get(sourceId)).filter(Boolean).map(f=>({id:f.id,path:f.path,sha256:f.sha256,excerpt:f.text.slice(0,10000)}));
    res.json({job:{id:job.id,designId:design.id,subject:design.subject,grade:design.grade,semester:design.semester,topic:design.topic,requirements:design.requirements,itemCount:design.item_count,minutes:design.minutes,questionMix:design.question_mix,difficulty:design.difficulty,sources}});
  }));
  app.post('/api/v1/homework-design-jobs/:id/result',wrap(async(req,res)=>{
    const content=clean(req.body?.content,20000),answer=clean(req.body?.answerKey,15000),notes=clean(req.body?.generationNotes,3000);
    if(!content||!answer)bad('生成结果缺少题目或参考答案');
    const client=await db.connect();try{await client.query('BEGIN');
      const job=(await client.query("UPDATE homework_design_jobs SET status='done',completed_at=now(),prompt_hash=$2,worker_version=$3 WHERE id=$1 AND status='claimed' RETURNING design_id",[req.params.id,/^[a-f0-9]{64}$/.test(req.body?.workerMeta?.promptHash||'')?req.body.workerMeta.promptHash:null,clean(req.body?.workerMeta?.workerVersion,80)])).rows[0];
      if(!job){await client.query('ROLLBACK');return res.status(409).json({error:'任务状态已改变'});}
      await client.query("UPDATE homework_designs SET status='review_pending',content=$2,answer_key=$3,generation_notes=$4,updated_at=now() WHERE id=$1",[job.design_id,content,answer,notes]);await client.query('COMMIT');res.json({ok:true});
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
  }));
  app.post('/api/v1/homework-design-jobs/:id/fail',wrap(async(req,res)=>{
    const message=clean(req.body?.error,500)||'生成失败';
    const row=(await q("UPDATE homework_design_jobs SET status='failed',error_message=$2,completed_at=now() WHERE id=$1 AND status='claimed' RETURNING design_id",[req.params.id,message]))[0];
    if(row)await q("UPDATE homework_designs SET status='failed',error_message=$2,updated_at=now() WHERE id=$1",[row.design_id,message]);res.json({ok:true});
  }));
}
