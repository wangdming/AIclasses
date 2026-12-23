import crypto from 'node:crypto';
import {loadAccountSession} from './account-session.js';

const validId=value=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value||''));
const fail=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const safe=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(error=>{
  if(!error.status)console.error('student practice failed',error);
  res.status(error.status||500).json({error:error.status?error.message:'逐人练习暂不可用'});
});
const compact=value=>String(value??'').trim();
const validDay=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&
  Number.isFinite(Date.parse(value+'T00:00:00Z'))&&
  new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const statusName={queued:'排队中',processing:'生成中',done:'已生成',failed:'失败'};
const evidenceAllowed=(grants,evidence)=>Array.isArray(evidence)&&evidence.every(ref=>
  ref.kind==='parent'?grants.has('homework.assign.use')&&grants.has('grading.use'):
    ref.kind==='composition'?grants.has('grading.use'):
      ref.kind==='timed'&&grants.has('timed_homework.use'));

export function mountStudentPractice(app,{db,isWorker,origin}){
  const rows=(sql,args=[])=>db.query(sql,args).then(result=>result.rows);
  const allowedSnapshots=app.locals.chineseSnapshots;
  const verifyProfile=app.locals.verifyPublishedStudentProfile;
  if(typeof verifyProfile!=='function')throw new Error('student profile verifier not mounted');
  async function teacher(req,write=false){
    const account=await loadAccountSession(db,req);
    if(!account||account.selected_role!=='teacher'||account.must_change_password)
      fail('请以教师身份登录',403);
    if(write&&!/^Bearer [a-f0-9]{64}$/i.test(req.get('authorization')||'')&&
      req.get('origin')!==origin)fail('请求来源无效',403);
    if(!account.teacher_subjects?.includes('chinese'))fail('当前科目尚未开放',403);
    const grants=await rows(`SELECT p.key,COALESCE(up.allowed,rp.allowed,false) AS allowed
      FROM organization_permissions p
      LEFT JOIN organization_role_permissions rp ON rp.organization_id=$1 AND rp.role='teacher' AND rp.permission_key=p.key
      LEFT JOIN organization_user_permissions up ON up.user_id=$2 AND up.permission_key=p.key
      WHERE p.key=ANY($3::text[]) AND p.implemented=true`,
      [account.organization_id,account.user_id,['student.practice.use','student.profile.use',
        'homework.assign.use','grading.use','timed_homework.use']]);
    if(!['student.practice.use','student.profile.use'].every(key=>
      grants.some(grant=>grant.key===key&&grant.allowed)))fail('没有逐人练习或学情权限',403);
    account.practice_grants=new Set(grants.filter(grant=>grant.allowed).map(grant=>grant.key));
    return account;
  }
  async function classScope(req,write=false){
    const account=await teacher(req,write),classId=req.params.classId;
    if(!validId(classId))fail('班级不存在',404);
    const [scope]=await rows(`SELECT c.id,COALESCE(s.enabled,false) AS enabled
      FROM organization_classes c JOIN organization_teacher_classes tc
        ON tc.organization_id=c.organization_id AND tc.class_id=c.id AND tc.teacher_id=$2
      LEFT JOIN student_practice_class_settings s ON s.organization_id=c.organization_id AND s.class_id=c.id
      WHERE c.id=$3 AND c.organization_id=$1`,
      [account.organization_id,account.user_id,classId]);
    if(!scope)fail('该班级不在本人负责范围',403);
    if(write&&!scope.enabled)fail('本班尚未开放逐人练习',403);
    return {account,scope};
  }
  async function studentScope(req,write=false,requireEnabled=write){
    const account=await teacher(req,write),studentId=req.params.studentId;
    if(!validId(studentId))fail('学生不存在',404);
    const [scope]=await rows(`SELECT u.id AS student_id,u.class_id,COALESCE(s.enabled,false) AS enabled
      FROM organization_users u JOIN organization_teacher_classes tc
        ON tc.organization_id=u.organization_id AND tc.class_id=u.class_id AND tc.teacher_id=$2
      LEFT JOIN student_practice_class_settings s ON s.organization_id=u.organization_id AND s.class_id=u.class_id
      WHERE u.id=$3 AND u.organization_id=$1 AND u.role='student'`,
      [account.organization_id,account.user_id,studentId]);
    if(!scope)fail('该学生不在本人当前负责班级',403);
    if(requireEnabled&&!scope.enabled)fail('本班尚未开放逐人练习',403);
    return {account,scope};
  }
  async function resource(ctx,id){
    if(!validId(id))fail('资源不存在',404);
    const [item]=await rows(`SELECT * FROM student_practice_resources
      WHERE id=$1 AND organization_id=$2 AND class_id=$3 AND status='active'`,
      [id,ctx.account.organization_id,ctx.scope.class_id]);
    if(!item)fail('资源不存在或已停用',404);
    return item;
  }
  async function publishedProfile(ctx,id){
    const profile=await verifyProfile({organizationId:ctx.account.organization_id,
      studentId:ctx.scope.student_id,profileId:id});
    if(!profile)fail('已发布学情不存在或证据已更正',409);
    if(ctx.account.practice_grants&&!evidenceAllowed(ctx.account.practice_grants,profile.evidence_snapshot))
      fail('没有原学情证据的查看权限',403);
    if(!profile.claims.some(item=>item.category!=='insufficient'))fail('学情证据不足，不能生成逐人练习',409);
    return profile;
  }
  function items(value,profile,resourceItem){
    if(!Array.isArray(value)||value.length<1||value.length>5)fail('练习题数量须为 1 至 5');
    return value.map(item=>{
      const question=compact(item?.question),answer=compact(item?.answer),
        rubric=compact(item?.rubric),excerpt=compact(item?.sourceExcerpt),
        focusClaimIndex=item?.focusClaimIndex;
      if(!question||question.length>600||!answer||answer.length>600||
        !rubric||rubric.length>800||!excerpt||excerpt.length>300||
        !resourceItem.source_text.includes(excerpt)||!Number.isInteger(focusClaimIndex)||
        focusClaimIndex<0||focusClaimIndex>=profile.claims.length||
        profile.claims[focusClaimIndex].category==='insufficient')
        fail('练习题、答案、评分依据或来源引用无效');
      return {question,answer,rubric,sourceExcerpt:excerpt,focusClaimIndex};
    });
  }
  async function event(client,version,actorId,action){
    await client.query(`INSERT INTO student_practice_events
      (id,organization_id,student_id,version_id,actor_id,action)
      VALUES($1,$2,$3,$4,$5,$6)`,
      [crypto.randomUUID(),version.organization_id,version.student_id,version.id,actorId,action]);
  }
  async function workerScope(req,classId){
    if(!isWorker(req))fail('仅工作进程可访问',403);
    if(!validId(classId)||!validId(req.get('x-worker-lease'))||!validId(req.get('x-worker-key')))
      fail('学校容量租约无效',403);
    const [lease]=await rows(`SELECT 1 FROM worker_school_leases
      WHERE id=$1 AND class_id=$2 AND worker_key=$3 AND expires_at>now()`,
      [req.get('x-worker-lease'),classId,req.get('x-worker-key')]);
    if(!lease)fail('学校容量租约已失效',403);
  }
  async function jobContext(job){
    const [scope]=await rows(`SELECT u.id AS student_id,u.class_id,COALESCE(s.enabled,false) AS enabled
      FROM organization_users u JOIN organization_teacher_classes tc
        ON tc.organization_id=u.organization_id AND tc.class_id=u.class_id AND tc.teacher_id=$2
      JOIN organization_users teacher ON teacher.id=tc.teacher_id AND teacher.role='teacher'
        AND teacher.status='active' AND 'chinese'=ANY(teacher.teacher_subjects)
      LEFT JOIN student_practice_class_settings s ON s.organization_id=u.organization_id AND s.class_id=u.class_id
      WHERE u.id=$3 AND u.organization_id=$1 AND u.class_id=$4 AND u.role='student'`,
      [job.organization_id,job.requested_by,job.student_id,job.class_id]);
    if(!scope?.enabled)return null;
    const grants=await rows(`SELECT p.key,COALESCE(up.allowed,rp.allowed,false) AS allowed
      FROM organization_permissions p
      LEFT JOIN organization_role_permissions rp ON rp.organization_id=$1 AND rp.role='teacher' AND rp.permission_key=p.key
      LEFT JOIN organization_user_permissions up ON up.user_id=$2 AND up.permission_key=p.key
      WHERE p.key=ANY($3::text[]) AND p.implemented=true`,
      [job.organization_id,job.requested_by,['student.practice.use','student.profile.use',
        'homework.assign.use','grading.use','timed_homework.use']]);
    if(!['student.practice.use','student.profile.use'].every(key=>
      grants.some(grant=>grant.key===key&&grant.allowed)))return null;
    const ctx={account:{organization_id:job.organization_id,user_id:job.requested_by,
      practice_grants:new Set(grants.filter(grant=>grant.allowed).map(grant=>grant.key))},scope};
    try{
      const profile=await publishedProfile(ctx,job.profile_version_id);
      const resourceItem=await resource(ctx,job.resource_id);
      return {...ctx,profile,resourceItem};
    }catch{return null;}
  }
  const publicVersion=row=>({id:row.id,status:row.status,profileVersionId:row.profile_version_id,
    resourceId:row.resource_id,items:row.items,difficulty:row.difficulty,rationale:row.rationale,
    modelId:row.model_id,promptVersion:row.prompt_version,parentVersionId:row.parent_version_id,
    publishedHomeworkId:row.published_homework_id,createdAt:row.created_at,
    reviewedAt:row.reviewed_at});

  app.get('/api/v1/student-practice/classes/:classId/resources',safe(async(req,res)=>{
    const ctx=await classScope(req);
    const resources=await rows(`SELECT id,title,source_text,answer_key,rights_basis,created_at
      FROM student_practice_resources WHERE organization_id=$1 AND class_id=$2 AND status='active'
      ORDER BY created_at DESC LIMIT 100`,[ctx.account.organization_id,ctx.scope.id]);
    res.set('Cache-Control','private, no-store').json({enabled:ctx.scope.enabled,resources});
  }));
  app.post('/api/v1/student-practice/classes/:classId/resources',safe(async(req,res)=>{
    const ctx=await classScope(req,true);
    const title=compact(req.body?.title),sourceText=compact(req.body?.sourceText),
      answerKey=compact(req.body?.answerKey);
    if(req.body?.teacherOriginalConfirmed!==true)fail('请确认资源由本人原创且可用于本班');
    if(!title||title.length>120||!sourceText||sourceText.length>8000||
      !answerKey||answerKey.length>4000)fail('请填写来源题目和参考答案');
    const id=crypto.randomUUID();
    await rows(`INSERT INTO student_practice_resources
      (id,organization_id,class_id,title,source_text,answer_key,rights_basis,created_by)
      VALUES($1,$2,$3,$4,$5,$6,'teacher_original',$7)`,
      [id,ctx.account.organization_id,ctx.scope.id,title,sourceText,answerKey,ctx.account.user_id]);
    res.status(201).json({resourceId:id});
  }));
  app.get('/api/v1/student-practice/:studentId',safe(async(req,res)=>{
    const ctx=await studentScope(req);
    const versions=await rows(`SELECT v.*,p.evidence_snapshot FROM student_practice_versions v
      JOIN student_profile_versions p ON p.id=v.profile_version_id
      WHERE v.organization_id=$1 AND v.student_id=$2 ORDER BY v.created_at DESC LIMIT 50`,
      [ctx.account.organization_id,ctx.scope.student_id]);
    if(versions.some(version=>!evidenceAllowed(ctx.account.practice_grants,version.evidence_snapshot)))
      fail('没有原学情证据的查看权限',403);
    res.set('Cache-Control','private, no-store').json({enabled:ctx.scope.enabled,
      versions:(await allowedSnapshots(ctx,versions)).map(publicVersion)});
  }));
  app.post('/api/v1/student-practice/:studentId/generate',safe(async(req,res)=>{
    const ctx=await studentScope(req,true),profile=await publishedProfile(ctx,req.body?.profileVersionId);
    const source=await resource(ctx,req.body?.resourceId);
    const id=crypto.randomUUID();
    await rows(`INSERT INTO student_practice_jobs
      (id,organization_id,class_id,student_id,profile_version_id,resource_id,requested_by)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [id,ctx.account.organization_id,ctx.scope.class_id,ctx.scope.student_id,
        profile.id,source.id,ctx.account.user_id]);
    res.status(202).json({jobId:id,status:'queued'});
  }));
  app.get('/api/v1/student-practice/:studentId/jobs/:jobId',safe(async(req,res)=>{
    const ctx=await studentScope(req);
    if(!validId(req.params.jobId))fail('任务不存在',404);
    const [job]=await rows(`SELECT id,status,draft_version_id,error_code
      FROM student_practice_jobs WHERE id=$1 AND organization_id=$2 AND student_id=$3`,
      [req.params.jobId,ctx.account.organization_id,ctx.scope.student_id]);
    if(!job)fail('任务不存在',404);
    res.json({jobId:job.id,status:job.status,statusName:statusName[job.status],
      draftVersionId:job.draft_version_id,errorCode:job.error_code});
  }));
  app.get('/api/v1/worker/student-practice-jobs/next',safe(async(req,res)=>{
    const classId=req.query.classId;await workerScope(req,classId);
    const [job]=await rows(`UPDATE student_practice_jobs SET status='processing',claimed_at=now()
      WHERE id=(SELECT id FROM student_practice_jobs WHERE class_id=$1 AND
        (status='queued' OR (status='processing' AND claimed_at<now()-interval '20 minutes'))
        ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,[classId]);
    if(!job)return res.json({job:null});
    const ctx=await jobContext(job);
    if(!ctx){
      await rows(`UPDATE student_practice_jobs SET status='failed',error_code='scope_changed',
        completed_at=now() WHERE id=$1`,[job.id]);
      return res.json({job:null});
    }
    res.set('Cache-Control','private, no-store').json({job:{id:job.id,
      profile:{claims:ctx.profile.claims,caveats:ctx.profile.caveats},
      resource:{title:ctx.resourceItem.title,sourceText:ctx.resourceItem.source_text,
        answerKey:ctx.resourceItem.answer_key}}});
  }));
  app.post('/api/v1/worker/student-practice-jobs/:jobId/result',safe(async(req,res)=>{
    if(!isWorker(req))fail('仅工作进程可访问',403);
    if(!validId(req.params.jobId))fail('任务不存在',404);
    const [job]=await rows(`SELECT * FROM student_practice_jobs
      WHERE id=$1 AND status='processing'`,[req.params.jobId]);
    if(!job)fail('任务不存在或已处理',409);
    await workerScope(req,job.class_id);
    const ctx=await jobContext(job);
    if(!ctx)fail('学情、资源或班级权限已变化',409);
    const checked=items(req.body?.items,ctx.profile,ctx.resourceItem);
    const difficulty=compact(req.body?.difficulty),rationale=compact(req.body?.rationale);
    const modelId=compact(req.body?.modelId),promptHash=compact(req.body?.promptHash);
    if(!['基础','适中','进阶'].includes(difficulty)||!rationale||rationale.length>600||
      !/^[a-zA-Z0-9._:-]{1,128}$/.test(modelId)||!/^[a-f0-9]{64}$/.test(promptHash))
      fail('练习难度、依据或模型版本无效');
    const [knownPrompt]=await rows(`SELECT 1 FROM ai_prompt_versions
      WHERE task_key='student_practice' AND sha256=$1`,[promptHash]);
    if(!knownPrompt)fail('练习提示词版本未登记',409);
    const client=await db.connect(),versionId=crypto.randomUUID();
    try{
      await client.query('BEGIN');
      const locked=(await client.query(`SELECT id FROM student_practice_jobs
        WHERE id=$1 AND status='processing' FOR UPDATE`,[job.id])).rows[0];
      if(!locked)fail('任务已由其他操作处理',409);
      const [version]=(await client.query(`INSERT INTO student_practice_versions
        (id,organization_id,class_id,student_id,profile_version_id,resource_id,status,
          items,difficulty,rationale,model_id,prompt_version,created_by)
        VALUES($1,$2,$3,$4,$5,$6,'draft',$7::jsonb,$8,$9,$10,$11,$12) RETURNING *`,
        [versionId,job.organization_id,job.class_id,job.student_id,job.profile_version_id,
          job.resource_id,JSON.stringify(checked),difficulty,rationale,modelId,promptHash,job.requested_by])).rows;
      await client.query(`UPDATE student_practice_jobs SET status='done',
        draft_version_id=$2,completed_at=now() WHERE id=$1`,[job.id,versionId]);
      await event(client,version,job.requested_by,'draft_saved');
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.json({draftVersionId:versionId});
  }));
  app.post('/api/v1/worker/student-practice-jobs/:jobId/fail',safe(async(req,res)=>{
    if(!isWorker(req))fail('仅工作进程可访问',403);
    if(!validId(req.params.jobId))fail('任务不存在',404);
    const [job]=await rows(`SELECT class_id FROM student_practice_jobs WHERE id=$1`,[req.params.jobId]);
    if(!job)fail('任务不存在',404);
    await workerScope(req,job.class_id);
    const code=['auth','network','rate_limit','timeout','invalid_output','other'].includes(req.body?.errorCode)?
      req.body.errorCode:'other';
    const [updated]=await rows(`UPDATE student_practice_jobs SET status='failed',error_code=$2,
      completed_at=now() WHERE id=$1 AND status='processing' RETURNING id`,[req.params.jobId,code]);
    if(!updated)fail('任务已由其他操作处理',409);
    res.json({status:'failed'});
  }));
  async function versionContext(req,{dependencies=true,allowDisabled=false}={}){
    const ctx=await studentScope(req,true,!allowDisabled),versionId=req.params.versionId;
    if(!validId(versionId))fail('练习草案不存在',404);
    const [version]=await rows(`SELECT * FROM student_practice_versions
      WHERE id=$1 AND organization_id=$2 AND student_id=$3`,
      [versionId,ctx.account.organization_id,ctx.scope.student_id]);
    if(!version)fail('练习草案不存在',404);
    if(version.class_id!==ctx.scope.class_id)fail('学生已转班，请重新生成练习',409);
    const profile=dependencies?await publishedProfile(ctx,version.profile_version_id):null;
    const source=dependencies?await resource(ctx,version.resource_id):null;
    return {...ctx,version,profile,source};
  }
  app.post('/api/v1/student-practice/:studentId/versions/:versionId/revisions',safe(async(req,res)=>{
    const ctx=await versionContext(req);
    if(ctx.version.status!=='draft')fail('只有草案可修改',409);
    const checked=items(req.body?.items,ctx.profile,ctx.source);
    const difficulty=compact(req.body?.difficulty),rationale=compact(req.body?.rationale);
    if(!['基础','适中','进阶'].includes(difficulty)||!rationale||rationale.length>600)
      fail('难度或练习依据无效');
    const client=await db.connect(),id=crypto.randomUUID();
    try{
      await client.query('BEGIN');
      const [version]=(await client.query(`INSERT INTO student_practice_versions
        (id,organization_id,class_id,student_id,profile_version_id,resource_id,status,
          items,difficulty,rationale,parent_version_id,created_by)
        VALUES($1,$2,$3,$4,$5,$6,'draft',$7::jsonb,$8,$9,$10,$11) RETURNING *`,
        [id,ctx.account.organization_id,ctx.scope.class_id,ctx.scope.student_id,
          ctx.profile.id,ctx.source.id,JSON.stringify(checked),difficulty,rationale,
          ctx.version.id,ctx.account.user_id])).rows;
      await event(client,version,ctx.account.user_id,'draft_saved');
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.status(201).json({versionId:id});
  }));
  app.post('/api/v1/student-practice/:studentId/versions/:versionId/reject',safe(async(req,res)=>{
    const ctx=await versionContext(req,{dependencies:false,allowDisabled:true});
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const [version]=(await client.query(`UPDATE student_practice_versions
        SET status='rejected',reviewed_by=$2,reviewed_at=now(),updated_at=now()
        WHERE id=$1 AND status='draft' RETURNING *`,[ctx.version.id,ctx.account.user_id])).rows;
      if(!version)fail('草案已处理',409);
      await event(client,version,ctx.account.user_id,'draft_rejected');
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.json({status:'rejected'});
  }));
  app.post('/api/v1/student-practice/:studentId/versions/:versionId/approve',safe(async(req,res)=>{
    const ctx=await versionContext(req);
    if(req.body?.teacherChecked!==true)fail('请先核对逐题答案、评分依据和原资源');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const [version]=(await client.query(`UPDATE student_practice_versions
        SET status='approved',reviewed_by=$2,reviewed_at=now(),updated_at=now()
        WHERE id=$1 AND status='draft' RETURNING *`,[ctx.version.id,ctx.account.user_id])).rows;
      if(!version)fail('草案已处理',409);
      await event(client,version,ctx.account.user_id,'draft_approved');
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.json({status:'approved'});
  }));
  app.post('/api/v1/student-practice/:studentId/versions/:versionId/publish',safe(async(req,res)=>{
    const ctx=await versionContext(req);
    if(ctx.version.status!=='approved')fail('请先审核批准练习',409);
    const [assignmentGrant]=await rows(`SELECT COALESCE(up.allowed,rp.allowed,false) AS allowed
      FROM organization_permissions p
      LEFT JOIN organization_role_permissions rp ON rp.organization_id=$1 AND rp.role='teacher' AND rp.permission_key=p.key
      LEFT JOIN organization_user_permissions up ON up.user_id=$2 AND up.permission_key=p.key
      WHERE p.key='homework.assign.use' AND p.implemented=true`,
      [ctx.account.organization_id,ctx.account.user_id]);
    if(!assignmentGrant?.allowed)fail('没有作业发布权限',403);
    const day=compact(req.body?.assignedOn),due=req.body?.dueAt?new Date(req.body.dueAt):null;
    if(!validDay(day))
      fail('作业日期无效');
    if(due&&(!Number.isFinite(due.getTime())||due<=new Date()))fail('截止时间须晚于当前时间');
    const title=compact(req.body?.title)||'逐人练习';
    if(title.length>120)fail('作业标题过长');
    const instructions=ctx.version.items.map((item,index)=>`${index+1}. ${item.question}`).join('\n');
    if(instructions.length>3000)fail('作业内容过长');
    const client=await db.connect(),homeworkId=crypto.randomUUID();
    try{
      await client.query('BEGIN');
      const [switchRow]=(await client.query(`SELECT 1 FROM student_practice_class_settings
        WHERE organization_id=$1 AND class_id=$2 AND enabled=true FOR SHARE`,
        [ctx.account.organization_id,ctx.scope.class_id])).rows;
      if(!switchRow)fail('本班已关闭逐人练习',409);
      const [locked]=(await client.query(`SELECT id FROM student_practice_versions
        WHERE id=$1 AND status='approved' FOR UPDATE`,[ctx.version.id])).rows;
      if(!locked)fail('练习已发放或状态变化',409);
      const [still]=(await client.query(`SELECT 1 FROM organization_users u
        JOIN organization_teacher_classes tc ON tc.organization_id=u.organization_id
          AND tc.class_id=u.class_id AND tc.teacher_id=$2
        JOIN student_practice_class_settings s ON s.organization_id=u.organization_id
          AND s.class_id=u.class_id AND s.enabled=true
        WHERE u.id=$1 AND u.organization_id=$3 AND u.class_id=$4 AND u.role='student'`,
        [ctx.scope.student_id,ctx.account.user_id,ctx.account.organization_id,ctx.scope.class_id])).rows;
      if(!still)fail('班级或学生归属已变化',409);
      await client.query(`INSERT INTO parent_homeworks
        (id,organization_id,class_id,teacher_id,subject_code,title,instructions,mode,due_at,
          assigned_on,estimated_minutes,task_type,rubric,parent_upload_enabled,auto_grade_enabled,grading_content_type)
        VALUES($1,$2,$3,$4,'chinese',$5,$6,'photo',$7,$8,0,'written_school','',false,false,'other')`,
        [homeworkId,ctx.account.organization_id,ctx.scope.class_id,ctx.account.user_id,
          title,instructions,due,day]);
      await client.query(`INSERT INTO parent_homework_targets(homework_id,student_id,organization_id)
        VALUES($1,$2,$3)`,[homeworkId,ctx.scope.student_id,ctx.account.organization_id]);
      await client.query(`INSERT INTO parent_homework_collection_events
        (id,homework_id,student_id,actor_id,action,detail)
        VALUES($1,$2,$3,$4,'homework_published',$5::jsonb)`,
        [crypto.randomUUID(),homeworkId,ctx.scope.student_id,ctx.account.user_id,
          JSON.stringify({targetCount:1,targetScope:'selected',source:'student_practice'})]);
      await client.query(`UPDATE student_practice_versions SET status='published',
        published_homework_id=$2,updated_at=now() WHERE id=$1`,[ctx.version.id,homeworkId]);
      await event(client,ctx.version,ctx.account.user_id,'practice_published');
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.status(201).json({homeworkId});
  }));

  app.get('/api/v1/student-practice/classes/:classId/approved',safe(async(req,res)=>{
    const ctx=await classScope(req);
    const versions=await rows(`SELECT v.id,v.student_id,u.display_name,u.student_number,
      v.difficulty,v.created_at,jsonb_array_length(v.items) AS question_count,p.evidence_snapshot
      FROM student_practice_versions v JOIN organization_users u
        ON u.id=v.student_id AND u.organization_id=v.organization_id AND u.class_id=v.class_id
      JOIN student_profile_versions p ON p.id=v.profile_version_id
      WHERE v.organization_id=$1 AND v.class_id=$2 AND v.status='approved'
      ORDER BY v.created_at DESC LIMIT 100`,[ctx.account.organization_id,ctx.scope.id]);
    if(versions.some(version=>!evidenceAllowed(ctx.account.practice_grants,version.evidence_snapshot)))
      fail('没有原学情证据的查看权限',403);
    res.set('Cache-Control','private, no-store').json({enabled:ctx.scope.enabled,
      versions:(await allowedSnapshots(ctx,versions)).map(({evidence_snapshot,...version})=>version)});
  }));
  app.post('/api/v1/student-practice/classes/:classId/publish-batch',safe(async(req,res)=>{
    const ctx=await classScope(req,true),selections=req.body?.versions;
    if(!Array.isArray(selections)||selections.length<1||selections.length>20||
      selections.some(id=>!validId(id))||new Set(selections).size!==selections.length)
      fail('请选择 1 至 20 份不同的已批准练习');
    const day=compact(req.body?.assignedOn),due=req.body?.dueAt?new Date(req.body.dueAt):null;
    if(!validDay(day))fail('作业日期无效');
    if(due&&(!Number.isFinite(due.getTime())||due<=new Date()))fail('截止时间须晚于当前时间');
    const [grant]=await rows(`SELECT COALESCE(up.allowed,rp.allowed,false) AS allowed
      FROM organization_permissions p
      LEFT JOIN organization_role_permissions rp ON rp.organization_id=$1 AND rp.role='teacher' AND rp.permission_key=p.key
      LEFT JOIN organization_user_permissions up ON up.user_id=$2 AND up.permission_key=p.key
      WHERE p.key='homework.assign.use' AND p.implemented=true`,
      [ctx.account.organization_id,ctx.account.user_id]);
    if(!grant?.allowed)fail('没有作业发布权限',403);
    const versions=await rows(`SELECT v.* FROM student_practice_versions v
      JOIN organization_users u ON u.id=v.student_id AND u.organization_id=v.organization_id
        AND u.class_id=v.class_id AND u.role='student'
      WHERE v.id=ANY($1::uuid[]) AND v.organization_id=$2 AND v.class_id=$3
        AND v.status='approved'`,[selections,ctx.account.organization_id,ctx.scope.id]);
    if(versions.length!==selections.length)fail('有练习已处理或学生已转班，请刷新',409);
    if(new Set(versions.map(version=>version.student_id)).size!==versions.length)
      fail('同一学生本次只能选择一份练习');
    for(const version of versions){
      const studentCtx={account:ctx.account,scope:{student_id:version.student_id,class_id:ctx.scope.id}};
      await publishedProfile(studentCtx,version.profile_version_id);
      await resource(studentCtx,version.resource_id);
      if(version.items.map((item,index)=>`${index+1}. ${item.question}`).join('\n').length>3000)
        fail('作业内容过长');
    }
    const client=await db.connect(),released=[];
    try{
      await client.query('BEGIN');
      const [switchRow]=(await client.query(`SELECT 1 FROM student_practice_class_settings
        WHERE organization_id=$1 AND class_id=$2 AND enabled=true FOR SHARE`,
        [ctx.account.organization_id,ctx.scope.id])).rows;
      if(!switchRow)fail('本班已关闭逐人练习',409);
      for(const id of selections){
        const version=versions.find(item=>item.id===id);
        const [locked]=(await client.query(`SELECT v.id FROM student_practice_versions v
          JOIN organization_users u ON u.id=v.student_id AND u.organization_id=v.organization_id
            AND u.class_id=v.class_id AND u.role='student'
          WHERE v.id=$1 AND v.status='approved' FOR UPDATE OF v,u`,[id])).rows;
        if(!locked)fail('有练习已发放或学生已转班，请刷新',409);
        const homeworkId=crypto.randomUUID(),title='逐人练习';
        const instructions=version.items.map((item,index)=>`${index+1}. ${item.question}`).join('\n');
        await client.query(`INSERT INTO parent_homeworks
          (id,organization_id,class_id,teacher_id,subject_code,title,instructions,mode,due_at,
            assigned_on,estimated_minutes,task_type,rubric,parent_upload_enabled,auto_grade_enabled,grading_content_type)
          VALUES($1,$2,$3,$4,'chinese',$5,$6,'photo',$7,$8,0,'written_school','',false,false,'other')`,
          [homeworkId,ctx.account.organization_id,ctx.scope.id,ctx.account.user_id,
            title,instructions,due,day]);
        await client.query(`INSERT INTO parent_homework_targets(homework_id,student_id,organization_id)
          VALUES($1,$2,$3)`,[homeworkId,version.student_id,ctx.account.organization_id]);
        await client.query(`INSERT INTO parent_homework_collection_events
          (id,homework_id,student_id,actor_id,action,detail)
          VALUES($1,$2,$3,$4,'homework_published',$5::jsonb)`,
          [crypto.randomUUID(),homeworkId,version.student_id,ctx.account.user_id,
            JSON.stringify({targetCount:1,targetScope:'selected',source:'student_practice_batch'})]);
        await client.query(`UPDATE student_practice_versions SET status='published',
          published_homework_id=$2,updated_at=now() WHERE id=$1`,[id,homeworkId]);
        await event(client,version,ctx.account.user_id,'practice_published');
        released.push({versionId:id,studentId:version.student_id,homeworkId});
      }
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.status(201).json({released});
  }));

  async function followupContext(req,write=false,requireEnabled=write){
    const ctx=await studentScope(req,write,requireEnabled);
    if(!validId(req.params.versionId))fail('逐人练习不存在',404);
    const [version]=await rows(`SELECT * FROM student_practice_versions
      WHERE id=$1 AND organization_id=$2 AND student_id=$3 AND status='published'`,
      [req.params.versionId,ctx.account.organization_id,ctx.scope.student_id]);
    if(!version)fail('已发放练习不存在',404);
    if(write&&version.class_id!==ctx.scope.class_id)fail('学生已转班，请在当前班重新发放练习',409);
    const itemIndex=Number(req.params.itemIndex);
    if(!Number.isInteger(itemIndex)||itemIndex<0||itemIndex>=version.items.length)
      fail('题号不存在',404);
    const [profile]=await rows(`SELECT claims,evidence_snapshot FROM student_profile_versions
      WHERE id=$1 AND organization_id=$2 AND student_id=$3`,
      [version.profile_version_id,ctx.account.organization_id,ctx.scope.student_id]);
    if(!profile)fail('原学情不存在',409);
    if(!evidenceAllowed(ctx.account.practice_grants,profile.evidence_snapshot))
      fail('没有原学情证据的查看权限',403);
    if(!(await allowedSnapshots(ctx,[profile])).length)fail('原学情证据不适用于语文，请重新选择',409);
    const claim=profile.claims[version.items[itemIndex].focusClaimIndex];
    if(!claim)fail('原薄弱点不存在',409);
    const [response]=await rows(`SELECT r.paper_received_at,r.effective_source,r.effective_revision,
      r.effective_submitted_at,r.effective_photo_ids,r.conflict,r.updated_at,
      t.exempt_at,gr.id AS grading_run_id,gr.status AS grading_status
      FROM parent_homework_targets t
      LEFT JOIN parent_homework_receipts r ON r.homework_id=t.homework_id AND r.student_id=t.student_id
      LEFT JOIN LATERAL (SELECT id,status FROM parent_homework_grading_runs
        WHERE homework_id=t.homework_id AND student_id=t.student_id
        ORDER BY created_at DESC LIMIT 1) gr ON true
      WHERE t.homework_id=$1 AND t.student_id=$2 AND t.organization_id=$3`,
      [version.published_homework_id,ctx.scope.student_id,ctx.account.organization_id]);
    if(!response)fail('发放目标已失效',409);
    const responseSnapshot={paperReceivedAt:response.paper_received_at,
      effectiveSource:response.effective_source,effectiveRevision:response.effective_revision,
      effectiveSubmittedAt:response.effective_submitted_at,
      effectivePhotoIds:response.effective_photo_ids||[],conflict:response.conflict,
      exemptAt:response.exempt_at,gradingRunId:response.grading_run_id,
      gradingStatus:response.grading_status};
    const responseHash=crypto.createHash('sha256').update(JSON.stringify(responseSnapshot)).digest('hex');
    return {...ctx,version,itemIndex,claim,oldEvidence:profile.evidence_snapshot.filter(item=>
      claim.evidenceKeys.includes(`${item.kind}:${item.sourceClassId}:${item.recordId}`)),
      response:responseSnapshot,responseHash};
  }
  const nextHint={improved:'可考虑下一道同技能、稍有变化的题，继续核对是否稳定。',
    unchanged:'可考虑换一种讲解或题型，再用可比题复核。',
    worse:'可考虑回到基础材料，核对本次作答条件与困难。',
    insufficient:'先补齐作答或可比条件，再判断变化。'};
  app.get('/api/v1/student-practice/:studentId/versions/:versionId/followup/:itemIndex',safe(async(req,res)=>{
    const ctx=await followupContext(req);
    const [review]=await rows(`SELECT * FROM student_practice_followups
      WHERE version_id=$1 AND item_index=$2 AND organization_id=$3 AND student_id=$4`,
      [ctx.version.id,ctx.itemIndex,ctx.account.organization_id,ctx.scope.student_id]);
    const profileFresh=!!await verifyProfile({organizationId:ctx.account.organization_id,
      studentId:ctx.scope.student_id,profileId:ctx.version.profile_version_id});
    res.set('Cache-Control','private, no-store').json({homeworkId:ctx.version.published_homework_id,
      question:ctx.version.items[ctx.itemIndex],oldClaim:ctx.claim,oldEvidence:ctx.oldEvidence,
      response:ctx.response,hasNewWork:!!(ctx.response.paperReceivedAt||ctx.response.effectiveSource),
      newPhotos:ctx.response.effectivePhotoIds.filter(validId).map(id=>({id,
        url:`/grading-api/api/v1/student-evidence/${ctx.scope.student_id}/parent-homeworks/${ctx.version.published_homework_id}/photos/${id}`})),
      profileFresh,review:review?{...review,stale:review.response_hash!==ctx.responseHash||!profileFresh}:null,
      nextHints:nextHint});
  }));
  app.post('/api/v1/student-practice/:studentId/versions/:versionId/followup/:itemIndex',safe(async(req,res)=>{
    const ctx=await followupContext(req,true);
    if(!ctx.response.paperReceivedAt&&!ctx.response.effectiveSource)fail('尚无新作答或纸本收件',409);
    if(ctx.response.exemptAt)fail('该学生本次免交，不能形成复核结论',409);
    if(ctx.response.conflict)fail('收件来源冲突，请先处理',409);
    if(!await verifyProfile({organizationId:ctx.account.organization_id,
      studentId:ctx.scope.student_id,profileId:ctx.version.profile_version_id}))
      fail('原学情证据已更正，请重新核对',409);
    if(req.body?.teacherCheckedNewWork!==true)fail('请先核对新作答与原题',422);
    const comparable=req.body?.comparable===true;
    const judgement=compact(req.body?.judgement);
    if(!['improved','unchanged','worse','insufficient'].includes(judgement)||
      !comparable&&judgement!=='insufficient')fail('不可比时只能记录证据不足');
    const fields=['comparisonReason','newObservation','uncertainty','nextStep'].map(key=>compact(req.body?.[key]));
    if(fields.some(value=>!value||value.length>800))fail('请填写可比条件、新作答观察、不确定性和下一步决定');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const [latest]=(await client.query(`SELECT r.paper_received_at,r.effective_source,r.effective_revision,
        r.effective_submitted_at,r.effective_photo_ids,r.conflict,t.exempt_at,
        gr.id AS grading_run_id,gr.status AS grading_status
        FROM parent_homework_targets t
        LEFT JOIN parent_homework_receipts r ON r.homework_id=t.homework_id AND r.student_id=t.student_id
        LEFT JOIN LATERAL (SELECT id,status FROM parent_homework_grading_runs
          WHERE homework_id=t.homework_id AND student_id=t.student_id ORDER BY created_at DESC LIMIT 1) gr ON true
        WHERE t.homework_id=$1 AND t.student_id=$2 FOR UPDATE OF t`,
        [ctx.version.published_homework_id,ctx.scope.student_id])).rows;
      const latestSnapshot={paperReceivedAt:latest?.paper_received_at,
        effectiveSource:latest?.effective_source,effectiveRevision:latest?.effective_revision,
        effectiveSubmittedAt:latest?.effective_submitted_at,effectivePhotoIds:latest?.effective_photo_ids||[],
        conflict:latest?.conflict,exemptAt:latest?.exempt_at,gradingRunId:latest?.grading_run_id,
        gradingStatus:latest?.grading_status};
      if(crypto.createHash('sha256').update(JSON.stringify(latestSnapshot)).digest('hex')!==ctx.responseHash)
        fail('新作答状态已变化，请刷新后复核',409);
      const [saved]=(await client.query(`INSERT INTO student_practice_followups
        (version_id,item_index,organization_id,student_id,status,response_hash,comparable,
          comparison_reason,new_observation,judgement,uncertainty,next_step,reviewed_by)
        VALUES($1,$2,$3,$4,'reviewed',$5,$6,$7,$8,$9,$10,$11,$12)
        ON CONFLICT(version_id,item_index) DO UPDATE SET status='reviewed',response_hash=excluded.response_hash,
          comparable=excluded.comparable,comparison_reason=excluded.comparison_reason,
          new_observation=excluded.new_observation,judgement=excluded.judgement,
          uncertainty=excluded.uncertainty,next_step=excluded.next_step,
          reviewed_by=excluded.reviewed_by,reviewed_at=now() RETURNING *`,
        [ctx.version.id,ctx.itemIndex,ctx.account.organization_id,ctx.scope.student_id,
          ctx.responseHash,comparable,...fields.slice(0,2),judgement,...fields.slice(2),ctx.account.user_id])).rows;
      await client.query(`INSERT INTO student_practice_followup_events
        (id,version_id,item_index,organization_id,student_id,actor_id,action,detail)
        VALUES($1,$2,$3,$4,$5,$6,'review_saved',$7::jsonb)`,
        [crypto.randomUUID(),ctx.version.id,ctx.itemIndex,ctx.account.organization_id,
          ctx.scope.student_id,ctx.account.user_id,JSON.stringify(saved)]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.json({status:'reviewed'});
  }));
  app.post('/api/v1/student-practice/:studentId/versions/:versionId/followup/:itemIndex/retract',safe(async(req,res)=>{
    const ctx=await followupContext(req,true,false),client=await db.connect();
    try{
      await client.query('BEGIN');
      const [saved]=(await client.query(`UPDATE student_practice_followups
        SET status='retracted',reviewed_by=$3,reviewed_at=now()
        WHERE version_id=$1 AND item_index=$2 AND status='reviewed' RETURNING *`,
        [ctx.version.id,ctx.itemIndex,ctx.account.user_id])).rows;
      if(!saved)fail('没有可撤回的复核结论',409);
      await client.query(`INSERT INTO student_practice_followup_events
        (id,version_id,item_index,organization_id,student_id,actor_id,action,detail)
        VALUES($1,$2,$3,$4,$5,$6,'review_retracted',$7::jsonb)`,
        [crypto.randomUUID(),ctx.version.id,ctx.itemIndex,ctx.account.organization_id,
          ctx.scope.student_id,ctx.account.user_id,JSON.stringify(saved)]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.json({status:'retracted'});
  }));
}
