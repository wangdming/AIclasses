import {workspaceDb,aggregateDb} from './workspace-db.js';
import {directUpload} from './oss-transport.js';
import {startMiniPdfRunner} from './mini-pdf-conversions.js';
import {createClassQueueScan} from './class-queue-scan.js';
import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import {loadAccountSession,accountCookie,persistentAccountCookie} from './account-session.js';
import {subjectAllowsPermission,assertTeacherSubject,loadSubjectCatalog} from './teacher-subjects.js';
import {mountLegacyRoutes} from './legacy-routes.js';
import {buildClassSchema,ensureClassSchema} from './schema-control.js';
import {createSchoolWorkerCapacity} from './school-worker-capacity.js';
import {mountStudentEvidence} from './student-evidence.js';
import {mountStudentProfiles} from './student-profiles.js';
import {mountStudentPractice} from './student-practice.js';
import {startTimedPdfRunner} from './timed-pdf-conversions.js';
import {startCompositionPdfRunner} from './composition-pdf-conversions.js';

export {buildClassSchema};

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function scopedRoutes(router){
  return new Proxy(router,{get(target,key){
    if(['get','post','patch','put','delete','use'].includes(key))return (route,...handlers)=>target[key](route.replace(/^\/api\/v1(?=\/|$)/,''),...handlers);
    return Reflect.get(target,key);
  }});
}

export function rewriteImages(data,classId){
  if(typeof data==='string')return data.replaceAll('/grading-api/api/v1/timed-homework/photos/','/grading-api/api/v1/classes/'+classId+'/timed-homework/photos/').replaceAll('/grading-api/api/v1/timed-homework/references/','/grading-api/api/v1/classes/'+classId+'/timed-homework/references/').replaceAll('/grading-api/api/v1/timed-homework/blank-papers/','/grading-api/api/v1/classes/'+classId+'/timed-homework/blank-papers/').replaceAll('/grading-api/api/v1/composition-photos/','/grading-api/api/v1/classes/'+classId+'/composition-photos/').replaceAll('/grading-api/api/v1/draft-pages/','/grading-api/api/v1/classes/'+classId+'/draft-pages/').replaceAll('/grading-api/api/v1/pages/','/grading-api/api/v1/classes/'+classId+'/pages/');
  if(Array.isArray(data))return data.map(item=>rewriteImages(item,classId));
  if(data&&typeof data==='object'&&Object.getPrototypeOf(data)===Object.prototype)return Object.fromEntries(Object.entries(data).map(([key,value])=>[key,rewriteImages(value,classId)]));
  return data;
}

const featurePermission=route=>route.startsWith('/talks/')?'talks.use':
  route.startsWith('/timed-homework/')?'timed_homework.use':
  route.startsWith('/draft')?'drafts.use':
  route.startsWith('/homework-design')||route.startsWith('/homework-resources')?'homework.design.use':'grading.use';
const workerOnly=route=>route==='/worker/job-heartbeat'||route==='/timed-homework/worker/performance-events'||route.startsWith('/timed-homework/blank-template/jobs/')||/^\/jobs\/(next|[a-f0-9-]{36}\/(result|fail))$|^\/draft-jobs\/(next|[a-f0-9-]{36}\/(result|fail))$|^\/(draft-imports|composition-imports)\/jobs\/(next|[a-f0-9-]{36}\/(checkpoint|heartbeat|result|fail))$|^\/composition-grading-jobs\/(next|[a-f0-9-]{36}\/(result|fail))$|^\/homework-design-jobs\/(next|[a-f0-9-]{36}\/(result|fail))$|^\/timed-homework\/(jobs|grouping-jobs)\/(next|[a-f0-9-]{36}\/(heartbeat|result|fail))$|^\/timed-homework\/batches\/[a-f0-9-]{36}\/canonical-rubric$/.test(route);
export const workerRouteNeedsLease=workerOnly;

export function mountClassWorkspaces(app,{db,dataDir,secret,origin,isWorker,uploadAdmission}){
  startMiniPdfRunner(dataDir);
  startTimedPdfRunner(dataDir);
  startCompositionPdfRunner(dataDir);
  const cache=new Map();
  const capacity=createSchoolWorkerCapacity(db),scan=createClassQueueScan();
  async function workspace(classId){
    if(cache.has(classId))return cache.get(classId);
    const ready=(async()=>{
      await ensureClassSchema(db,classId);
      const imageDir=path.join(dataDir,'class-images',classId);
      await fs.mkdir(imageDir,{recursive:true,mode:0o700});
      const classDb=workspaceDb(db,classId),router=express.Router();
      await mountLegacyRoutes(scopedRoutes(router),{db:classDb,imageDir,dataDir,secret,rosterDb:db,rosterClassId:classId});
      return {router,classDb};
    })();
    cache.set(classId,ready);
    try{return await ready;}catch(error){cache.delete(classId);throw error;}
  }
  async function readWorkspace(classId){
    if(!uuid.test(classId))throw Object.assign(new Error('来源班级不存在'),{status:404});
    await ensureClassSchema(db,classId);
    return {classDb:workspaceDb(db,classId)};
  }

  app.locals.classWorkspaceStats=workspaceStats.bind(null,db);
  mountStudentEvidence(app,{db,dataDir,getWorkspace:readWorkspace});
  mountStudentProfiles(app,{db,getWorkspace:readWorkspace,isWorker,origin});
  mountStudentPractice(app,{db,isWorker,origin});

  app.post('/api/v1/worker/school-leases',async(req,res)=>{
    if(!isWorker(req))return res.status(401).json({error:'工作进程未授权'});
    try{const lease=await capacity.acquire(req.body?.classId,req.body?.workerKey);
      if(!lease){res.set('Retry-After','2');return res.status(429).json({error:'本校执行通道已满'});}
      res.status(201).json(lease);
    }catch(error){res.status(error.status||500).json({error:error.status?error.message:'容量暂不可用'});}
  });
  app.post('/api/v1/worker/school-leases/:id/renew',async(req,res)=>{
    if(!isWorker(req))return res.status(401).json({error:'工作进程未授权'});
    try{await capacity.renew(req.params.id,req.body?.workerKey);res.json({ok:true});}
    catch(error){res.status(error.status||500).json({error:error.status?error.message:'容量暂不可用'});}
  });
  app.delete('/api/v1/worker/school-leases/:id',async(req,res)=>{
    if(!isWorker(req))return res.status(401).json({error:'工作进程未授权'});
    try{await capacity.release(req.params.id,req.body?.workerKey);res.json({ok:true});}
    catch(error){res.status(error.status||500).json({error:error.status?error.message:'容量暂不可用'});}
  });

  app.get('/api/v1/worker/next-class',async(req,res)=>{
    if(!isWorker(req))return res.status(401).json({error:'工作进程未授权'});
    try{
      const classId=await scan(db,await capacity.eligibleClasses());
      res.json({classId});
    }catch(error){console.error('class queue scan failed',error);res.status(500).json({error:'任务队列暂不可用'});}
  });

  app.use('/api/v1/classes/:classId',async(req,res,next)=>{
    const classId=req.params.classId.toLowerCase();
    if(!uuid.test(classId))return res.status(404).json({error:'班级不存在'});
    if(workerOnly(req.path)&&!isWorker(req))return res.status(403).json({error:'仅工作进程可访问'});
    try{
      if(workerOnly(req.path)){
        const leaseId=req.get('x-worker-lease'),workerKey=req.get('x-worker-key');
        if(!uuid.test(leaseId||'')||!uuid.test(workerKey||''))return res.status(403).json({error:'学校容量租约无效'});
        const valid=(await db.query(`SELECT 1 FROM worker_school_leases WHERE id=$1 AND class_id=$2
          AND worker_key=$3 AND expires_at>now()`,[leaseId,classId,workerKey])).rowCount;
        if(!valid)return res.status(403).json({error:'学校容量租约已失效'});
      }
      if(!isWorker(req)){
        const account=await loadAccountSession(db,req);
        if(!account||account.selected_role!=='teacher'||account.must_change_password)return res.status(403).json({error:'请以教师身份登录'});
        if(!['GET','HEAD','OPTIONS'].includes(req.method)&&!req.get('authorization')&&req.get('origin')!==origin)return res.status(403).json({error:'请求来源无效'});
        const assignment=(await db.query(`SELECT 1 FROM organization_teacher_classes tc JOIN organization_classes c
          ON c.id=tc.class_id AND c.organization_id=tc.organization_id JOIN organizations o ON o.id=c.organization_id
          WHERE tc.teacher_id=$1 AND tc.organization_id=$2 AND tc.class_id=$3 AND o.status='active'`,[account.user_id,account.organization_id,classId])).rowCount;
        if(!assignment)return res.status(403).json({error:'该班级不在你的负责范围内'});
        req.teacherId=account.user_id;
        req.organizationId=account.organization_id;
        const key=req.path==='/session'?'portal.view':featurePermission(req.path);
        const subjectCatalog=await loadSubjectCatalog(db);
        if(!subjectAllowsPermission(account.teacher_subjects,key,subjectCatalog))return res.status(403).json({error:'未开通该科目的功能权限'});
        if(req.path.startsWith('/draft'))assertTeacherSubject(account.teacher_subjects,'语文','drafts.use',subjectCatalog);
        if(req.path.startsWith('/composition'))assertTeacherSubject(account.teacher_subjects,'语文','grading.use',subjectCatalog);
        if(req.path.startsWith('/timed-homework')){
          const subject=req.get('x-homework-subject')||'chinese';
          if(!['chinese','english'].includes(subject)||subject==='english'&&
             (process.env.ENGLISH_HOMEWORK_ENABLED==='false'||req.path.startsWith('/timed-homework/blank-template')))
            return res.status(410).json({error:'此科目作业功能已暂停'});
          assertTeacherSubject(account.teacher_subjects,subject==='english'?'英语':'语文','timed_homework.use',subjectCatalog);
          req.homeworkSubject=subject;
        }
        const allowed=(await db.query(`SELECT COALESCE(up.allowed,rp.allowed,false) AS allowed FROM organization_permissions p
          LEFT JOIN organization_role_permissions rp ON rp.organization_id=$1 AND rp.role='teacher' AND rp.permission_key=p.key
          LEFT JOIN organization_user_permissions up ON up.user_id=$2 AND up.permission_key=p.key
          WHERE p.key=$3 AND p.implemented=true`,[account.organization_id,account.user_id,key])).rows[0]?.allowed;
        if(!allowed)return res.status(403).json({error:'没有此功能权限'});
        req.teacherSubjects=account.teacher_subjects||[];
        if(account.client_type==='web'&&accountCookie(req))res.set('Set-Cookie',persistentAccountCookie(accountCookie(req)));
      }
      req.isWorker=isWorker(req);
      if(!req.isWorker&&uploadAdmission&&!uploadAdmission.acquire(req,res,req.teacherId))return;
      const {router,classDb:uploadDb}=await workspace(classId);
      if(!req.isWorker){
        req.ossClass=classId;
        if(await directUpload(req,res,uploadDb,path.join(dataDir,'class-images',classId)))return;
      }
      if(req.path==='/worker/job-heartbeat'){
        const tables={single_page:['grading_jobs','claimed'],draft_polish:['essay_draft_jobs','claimed'],
          composition_score:['composition_grading_jobs','claimed'],homework_design:['homework_design_jobs','claimed']};
        const target=tables[req.body?.jobKind];
        if(!target||!uuid.test(req.body?.jobId||''))return res.status(422).json({error:'任务心跳参数无效'});
        const {classDb}=await workspace(classId);
        const updated=await classDb.query(`UPDATE ${target[0]} SET claimed_at=now() WHERE id=$1 AND status=$2 RETURNING id`,
          [req.body.jobId,target[1]]);
        return res.status(updated.rowCount?200:409).json(updated.rowCount?{ok:true}:{error:'任务不再执行'});
      }
      const originalJson=res.json.bind(res);
      res.json=value=>originalJson(rewriteImages(value,classId));
      router(req,res,next);
    }catch(error){if(!error.status)console.error('class workspace failed',error);res.status(error.status||500).json({error:error.status?error.message:'班级工作台暂不可用'});}
  });
}

export async function workspaceStats(db,ids){
  if(!ids.length)return {homeworkDesigns:0,markingCases:0,markedPages:0,essayDrafts:0,talkNotes:0};
  const {rows:[row]}=await aggregateDb(db,ids).query(`SELECT
    (SELECT count(*)::int FROM workspace.homework_designs) AS "homeworkDesigns",
    ((SELECT count(*) FROM workspace.homeworks)+(SELECT count(*) FROM workspace.compositions)+
      (SELECT count(*) FROM workspace.timed_homework_groups))::int AS "markingCases",
    ((SELECT count(*) FROM workspace.pages)+(SELECT count(*) FROM workspace.composition_group_photos g
      JOIN workspace.compositions c ON c.workspace_id=g.workspace_id AND c.id=g.composition_id WHERE c.status IN ('done','reviewed'))+
      (SELECT count(*) FROM workspace.timed_homework_photos p JOIN workspace.timed_homework_groups g
        ON g.workspace_id=p.workspace_id AND g.id=p.group_id WHERE g.status IN ('ready','reviewed')))::int AS "markedPages",
    (SELECT count(*)::int FROM workspace.essay_drafts WHERE kind='essay') AS "essayDrafts",
    ((SELECT count(*) FROM workspace.talk_notes)+(SELECT count(*) FROM workspace.teacher_talk_records))::int AS "talkNotes"`);
  return row;
}
