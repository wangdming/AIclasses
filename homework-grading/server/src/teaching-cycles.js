import crypto from 'node:crypto';

const id=()=>crypto.randomUUID();
const fail=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const text=(value,max)=>String(value??'').trim().slice(0,max);
const uuid=value=>/^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(String(value||''));
import {assertTeacherSubject,loadSubjectCatalog} from './teacher-subjects.js';

const subjects=new Set(['语文','数学','英语']);
const sources=new Set(['课堂作业','家庭作业','随堂练习','课堂观察']);
const statuses=new Set(['planned','implemented','rechecked']);
function payload(body){
  const classId=body?.classId,subject=text(body?.subject,10),topic=text(body?.topic,120),sourceType=text(body?.sourceType,20);
  const finding=text(body?.finding,240),evidenceNote=text(body?.evidenceNote,1200),plannedChange=text(body?.plannedChange,1200),checkTask=text(body?.checkTask,1200),checkResult=text(body?.checkResult,1200),status=text(body?.status,20)||'planned';
  const hasSample=body?.sampleSize!==''&&body?.sampleSize!==null&&body?.sampleSize!==undefined;
  const hasAffected=body?.affectedCount!==''&&body?.affectedCount!==null&&body?.affectedCount!==undefined;
  const sampleSize=hasSample?Number(body.sampleSize):null,affectedCount=hasAffected?Number(body.affectedCount):null;
  if(!uuid(classId)||!subjects.has(subject)||!topic||!sources.has(sourceType)||!finding||!evidenceNote||!plannedChange||!checkTask||!statuses.has(status))fail('请填写班级、学科、主题、证据、下一课调整和复核任务');
  if(hasSample!==hasAffected||hasSample&&(!Number.isInteger(sampleSize)||!Number.isInteger(affectedCount)||sampleSize<1||sampleSize>1000||affectedCount<0||affectedCount>sampleSize))fail('样本人数与涉及人数须同时填写，且涉及人数不能超过样本人数');
  if(status==='rechecked'&&!checkResult)fail('完成复核时请填写复核结果');
  return {classId,subject,topic,sourceType,sampleSize,affectedCount,finding,evidenceNote,plannedChange,checkTask,checkResult,status};
}

export function mountTeachingCycles(app,{db,need}){
  const query=(sql,args=[])=>db.query(sql,args).then(r=>r.rows);
  const teacher=req=>{if(req.organizationUser.role!=='teacher')fail('仅教师可以记录教学改进',403);};
  async function classExists(req,classId){
    const rows=await query('SELECT class_id FROM organization_teacher_classes WHERE organization_id=$1 AND teacher_id=$2 AND class_id=$3',[req.organizationUser.organization_id,req.organizationUser.user_id,classId]);
    if(!rows.length)fail('班级不在本人负责范围内',403);
  }
  const viewSql='SELECT t.*,c.name AS class_name,g.name AS grade_name FROM teaching_cycles t JOIN organization_classes c ON c.id=t.class_id JOIN organization_grades g ON g.id=c.grade_id WHERE t.organization_id=$1 AND t.created_by=$2 AND t.deleted_at IS NULL AND EXISTS (SELECT 1 FROM organization_teacher_classes tc WHERE tc.organization_id=t.organization_id AND tc.teacher_id=$2 AND tc.class_id=t.class_id)';
  app.get('/api/v1/identity/teaching-cycles/classes',need('teaching.cycle.use',async(req,res)=>{
    teacher(req);
    const rows=await query('SELECT c.id,c.name,g.name AS grade_name FROM organization_teacher_classes tc JOIN organization_classes c ON c.id=tc.class_id JOIN organization_grades g ON g.id=c.grade_id WHERE tc.organization_id=$1 AND tc.teacher_id=$2 ORDER BY g.name,c.name',[req.organizationUser.organization_id,req.organizationUser.user_id]);
    res.json({classes:rows});
  }));
  app.get('/api/v1/identity/teaching-cycles',need('teaching.cycle.use',async(req,res)=>{
    teacher(req);
    const rows=await query(viewSql+' ORDER BY t.updated_at DESC LIMIT 100',[req.organizationUser.organization_id,req.organizationUser.user_id]);
    res.json({records:rows});
  }));
  app.post('/api/v1/identity/teaching-cycles',need('teaching.cycle.use',async(req,res)=>{
    teacher(req);const p=payload(req.body);await classExists(req,p.classId);
    assertTeacherSubject(req.organizationUser.teacher_subjects,p.subject,'teaching.cycle.use',await loadSubjectCatalog(db));
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const row=(await client.query('INSERT INTO teaching_cycles(id,organization_id,class_id,created_by,subject,topic,source_type,sample_size,affected_count,finding,evidence_note,planned_change,check_task,check_result,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *',[id(),req.organizationUser.organization_id,p.classId,req.organizationUser.user_id,p.subject,p.topic,p.sourceType,p.sampleSize,p.affectedCount,p.finding,p.evidenceNote,p.plannedChange,p.checkTask,p.checkResult,p.status])).rows[0];
      await client.query('INSERT INTO teaching_cycle_events(id,cycle_id,actor_id,action,after_state) VALUES($1,$2,$3,$4,$5)',[id(),row.id,req.organizationUser.user_id,'created',row]);
      await client.query('COMMIT');res.status(201).json(row);
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
  }));
  app.put('/api/v1/identity/teaching-cycles/:id',need('teaching.cycle.use',async(req,res)=>{
    teacher(req);if(!uuid(req.params.id))fail('记录编号无效');
    const p=payload(req.body),version=Number(req.body?.version);
    assertTeacherSubject(req.organizationUser.teacher_subjects,p.subject,'teaching.cycle.use',await loadSubjectCatalog(db));
    if(!Number.isInteger(version)||version<1)fail('记录版本无效');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const before=(await client.query('SELECT * FROM teaching_cycles WHERE id=$1 AND organization_id=$2 AND created_by=$3 AND deleted_at IS NULL FOR UPDATE',[req.params.id,req.organizationUser.organization_id,req.organizationUser.user_id])).rows[0];
      if(!before)fail('记录不存在',404);await classExists(req,before.class_id);
      if(before.version!==version)fail('记录已在其他页面更改，请刷新后重试',409);
      await classExists(req,p.classId);
      const after=(await client.query('UPDATE teaching_cycles SET class_id=$2,subject=$3,topic=$4,source_type=$5,sample_size=$6,affected_count=$7,finding=$8,evidence_note=$9,planned_change=$10,check_task=$11,check_result=$12,status=$13,version=version+1,updated_at=now() WHERE id=$1 RETURNING *',[before.id,p.classId,p.subject,p.topic,p.sourceType,p.sampleSize,p.affectedCount,p.finding,p.evidenceNote,p.plannedChange,p.checkTask,p.checkResult,p.status])).rows[0];
      await client.query('INSERT INTO teaching_cycle_events(id,cycle_id,actor_id,action,before_state,after_state) VALUES($1,$2,$3,$4,$5,$6)',[id(),before.id,req.organizationUser.user_id,'updated',before,after]);
      await client.query('COMMIT');res.json(after);
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
  }));
  app.delete('/api/v1/identity/teaching-cycles/:id',need('teaching.cycle.use',async(req,res)=>{
    teacher(req);if(!uuid(req.params.id))fail('记录编号无效');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const before=(await client.query('SELECT * FROM teaching_cycles WHERE id=$1 AND organization_id=$2 AND created_by=$3 AND deleted_at IS NULL FOR UPDATE',[req.params.id,req.organizationUser.organization_id,req.organizationUser.user_id])).rows[0];
      if(!before)fail('记录不存在',404);await classExists(req,before.class_id);
      const after=(await client.query('UPDATE teaching_cycles SET deleted_at=now(),version=version+1,updated_at=now() WHERE id=$1 RETURNING *',[before.id])).rows[0];
      await client.query('INSERT INTO teaching_cycle_events(id,cycle_id,actor_id,action,before_state,after_state) VALUES($1,$2,$3,$4,$5,$6)',[id(),before.id,req.organizationUser.user_id,'deleted',before,after]);
      await client.query('COMMIT');res.json({ok:true});
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
  }));
}
