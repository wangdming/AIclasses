import {snapshotFilter} from './profile-evidence-scope.js';
import crypto from 'node:crypto';
import {loadAccountSession} from './account-session.js';

const validId=value=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value||''));
const fail=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sourceKey=ref=>`${ref.kind}:${ref.sourceClassId}:${ref.recordId}`;
const safe=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(error=>{
  if(!error.status)console.error('student profile failed',error);
  res.status(error.status||500).json({error:error.status?error.message:'长期学情暂不可用'});
});

export function mountStudentProfiles(app,{db,getWorkspace,isWorker=()=>false,origin}){
  const allowedSnapshots=app.locals.chineseSnapshots=snapshotFilter(db,getWorkspace);
  const rows=(sql,args=[])=>db.query(sql,args).then(result=>result.rows);
  async function context(req,write=false,requireEnabled=write){
    if(!validId(req.params.studentId))fail('学生不存在',404);
    const account=await loadAccountSession(db,req);
    if(!account||account.selected_role!=='teacher'||account.must_change_password)fail('请以教师身份登录',403);
    if(write&&!/^Bearer [a-f0-9]{64}$/i.test(req.get('authorization')||'')&&
      req.get('origin')!==origin)fail('请求来源无效',403);
    const [scope]=await rows(`SELECT u.id AS student_id,u.class_id,u.organization_id,
      COALESCE(s.enabled,false) AS enabled
      FROM organization_users u JOIN organization_teacher_classes tc
        ON tc.organization_id=u.organization_id AND tc.class_id=u.class_id AND tc.teacher_id=$2
      LEFT JOIN student_profile_class_settings s ON s.organization_id=u.organization_id AND s.class_id=u.class_id
      WHERE u.organization_id=$1 AND u.id=$3 AND u.role='student'`,
      [account.organization_id,account.user_id,req.params.studentId]);
    if(!scope)fail('该学生不在本人当前负责班级',403);
    const grants=await rows(`SELECT p.key,COALESCE(up.allowed,rp.allowed,false) AS allowed
      FROM organization_permissions p
      LEFT JOIN organization_role_permissions rp ON rp.organization_id=$1 AND rp.role='teacher' AND rp.permission_key=p.key
      LEFT JOIN organization_user_permissions up ON up.user_id=$2 AND up.permission_key=p.key
      WHERE p.key=ANY($3::text[]) AND p.implemented=true`,
      [account.organization_id,account.user_id,['student.profile.use','homework.assign.use','grading.use','timed_homework.use']]);
    const allowed=new Set(grants.filter(item=>item.allowed).map(item=>item.key));
    if(!account.teacher_subjects?.includes('chinese'))fail('当前科目尚未开放',403);
    if(!allowed.has('student.profile.use'))fail('没有长期学情权限',403);
    if(requireEnabled&&!scope.enabled)fail('本班尚未开放长期学情',403);
    return {account,scope,allowed};
  }
  async function source({account,scope,allowed},ref){
    if(!['parent','composition','timed'].includes(ref?.kind)||!validId(ref.sourceClassId)||!validId(ref.recordId))
      fail('证据引用无效');
    const permissions=ref.kind==='parent'?['homework.assign.use','grading.use']:
      [ref.kind==='composition'?'grading.use':'timed_homework.use'];
    if(permissions.some(permission=>!allowed.has(permission))||
      !account.teacher_subjects?.includes('chinese'))fail('没有此类证据的查看权限',403);
    const [klass]=await rows(`SELECT c.id FROM organization_classes c
      WHERE c.organization_id=$1 AND c.id=$2`,[account.organization_id,ref.sourceClassId]);
    if(!klass)fail('证据来源班级不属于本校',403);
    const {classDb}=await getWorkspace(ref.sourceClassId);
    if(ref.kind==='parent'){
      const [homework]=await rows(`SELECT h.title,h.assigned_on,h.class_id,
        r.updated_at AS receipt_updated_at,run.id AS run_id,run.class_homework_id,
        run.source_revision
        FROM parent_homeworks h JOIN parent_homework_targets t
          ON t.homework_id=h.id AND t.student_id=$2 AND t.organization_id=$3
        JOIN parent_homework_receipts r ON r.homework_id=h.id AND r.student_id=$2
        JOIN LATERAL (SELECT * FROM parent_homework_grading_runs gr
          WHERE gr.homework_id=h.id AND gr.student_id=$2 AND gr.status='ready'
            AND gr.source=r.effective_source
            AND gr.source_submission_id=CASE WHEN r.effective_source='parent'
              THEN r.parent_submission_id ELSE r.teacher_submission_id END
            AND gr.source_revision=r.effective_revision
          ORDER BY gr.created_at DESC LIMIT 1) run ON true
        WHERE h.id=$1 AND h.organization_id=$3 AND h.class_id=$4`,
        [ref.recordId,scope.student_id,account.organization_id,ref.sourceClassId]);
      if(!homework)fail('作业批改尚未完成或有效收件已更正',409);
      const pages=(await classDb.query(`SELECT p.id,p.status,p.overall_comment,p.score,p.reviewed_at,
        (SELECT json_agg(json_build_object('note',a.note,'status',a.status) ORDER BY a."index")
          FROM annotations a WHERE a.page_id=p.id AND a.status<>'deleted') AS annotations
        FROM pages p WHERE p.homework_id=$1 ORDER BY p.created_at,p.id`,[homework.class_homework_id])).rows;
      if(!pages.length||pages.some(page=>!['graded','reviewed'].includes(page.status)))
        fail('作业批改结果不完整',409);
      const state={title:homework.title,assignedOn:homework.assigned_on,
        receiptUpdatedAt:homework.receipt_updated_at,runId:homework.run_id,
        sourceRevision:homework.source_revision,pages};
      const summary=pages.map((page,index)=>`第${index+1}页：${page.overall_comment||''} ${(page.annotations||[]).map(a=>a.note).join('；')}`)
        .join('\n').slice(0,1200);
      return {kind:'parent',sourceClassId:ref.sourceClassId,recordId:ref.recordId,
        sourceHash:digest(state),title:homework.title,summary,
        score:pages.map(page=>page.score),reviewSource:pages.every(page=>page.reviewed_at)?'teacher':null,
        reviewedAt:pages.every(page=>page.reviewed_at)?pages.at(-1).reviewed_at:null,
        occurredAt:homework.assigned_on};
    }
    const sql=ref.kind==='composition'?
      `SELECT id,title,score,teacher_score,overall_comment,teacher_comment,review_source,
        reviewed_at,created_at,updated_at,status,identity_status,completion
        FROM compositions WHERE id=$1 AND student_id=$2 AND identity_status='matched'
        AND status IN ('done','reviewed')`:
      `SELECT id,paper_title AS title,final_score,score_basis,review_source,reviewed_at,
        created_at,status,identity_decision,analysis,edited_result FROM timed_homework_groups
        WHERE id=$1 AND student_id=$2 AND identity_decision IS NOT NULL
        AND batch_id IN (SELECT id FROM timed_homework_batches WHERE subject_code='chinese')
        AND status IN ('ready','reviewed')`;
    const [record]=(await classDb.query(sql,[ref.recordId,scope.student_id])).rows;
    if(!record)fail('证据已撤回、未完成或学生身份不匹配',409);
    const photos=ref.kind==='composition'?
      (await classDb.query(`SELECT p.id,p.source_fingerprint,g.page_order
        FROM composition_group_photos g JOIN composition_photos p ON p.id=g.photo_id
        WHERE g.composition_id=$1 ORDER BY g.page_order,p.id`,[ref.recordId])).rows:
      (await classDb.query(`SELECT id,sha256,sequence_no FROM timed_homework_photos
        WHERE group_id=$1 ORDER BY sequence_no,id`,[ref.recordId])).rows;
    const state=ref.kind==='composition'?{
      title:record.title,score:record.teacher_score??record.score,summary:record.teacher_comment??record.overall_comment,
      reviewSource:record.review_source,reviewedAt:record.reviewed_at,status:record.status,
      completion:record.completion,updatedAt:record.updated_at,photos
    }:{
      title:record.title||'限时作业',score:record.final_score,
      summary:record.score_basis||JSON.stringify(record.edited_result??record.analysis??{}).slice(0,1200),
      reviewSource:record.review_source,reviewedAt:record.reviewed_at,status:record.status,
      analysis:record.edited_result??record.analysis,photos
    };
    return {kind:ref.kind,sourceClassId:ref.sourceClassId,recordId:ref.recordId,
      sourceHash:digest(state),title:state.title,summary:String(state.summary||'').slice(0,1200),
      score:state.score??null,reviewSource:state.reviewSource||null,reviewedAt:state.reviewedAt||null,
      occurredAt:record.reviewed_at||record.created_at};
  }
  async function snapshot(ctx,refs){
    if(!Array.isArray(refs)||refs.length<2||refs.length>30)fail('请选择 2 至 30 条已处理的作业或考试证据');
    const keys=refs.map(sourceKey);
    if(new Set(keys).size!==keys.length)fail('证据不能重复');
    const result=[];
    for(const ref of refs)result.push(await source(ctx,ref));
    return result;
  }
  function claims(value,evidence){
    if(!Array.isArray(value)||value.length>12)fail('学情判断数量无效');
    const keys=new Set(evidence.map(sourceKey));
    return value.map(item=>{
      const category=item?.category,text=String(item?.text||'').trim(),refs=item?.evidenceKeys;
      if(!['stable','repeated','change','insufficient'].includes(category)||!text||text.length>300||
        !Array.isArray(refs)||refs.length<1||refs.length>12||new Set(refs).size!==refs.length||
        refs.some(key=>!keys.has(key)))fail('学情判断或引用无效');
      if(category!=='insufficient'&&refs.length<2)fail('确定性判断至少引用两条不同记录');
      return {category,text,evidenceKeys:refs};
    });
  }
  const publicVersion=row=>({id:row.id,status:row.status,evidence:row.evidence_snapshot,
    claims:row.claims,caveats:row.caveats,modelId:row.model_id,promptVersion:row.prompt_version,
    parentVersionId:row.parent_version_id,createdBy:row.created_by,reviewedBy:row.reviewed_by,
    reviewedAt:row.reviewed_at,createdAt:row.created_at,updatedAt:row.updated_at});
  async function checkFresh(ctx,evidence){
    const current=await snapshot(ctx,evidence);
    return current.every((item,index)=>item.sourceHash===evidence[index].sourceHash);
  }
  app.locals.verifyPublishedStudentProfile=async({organizationId,studentId,profileId})=>{
    if(![organizationId,studentId,profileId].every(validId))return null;
    const [version]=await rows(`SELECT * FROM student_profile_versions
      WHERE id=$1 AND organization_id=$2 AND student_id=$3 AND status='published'`,
      [profileId,organizationId,studentId]);
    if(!version)return null;
    const ctx={account:{organization_id:organizationId,teacher_subjects:['chinese']},
      scope:{student_id:studentId},allowed:new Set(['homework.assign.use','grading.use','timed_homework.use'])};
    try{return await checkFresh(ctx,version.evidence_snapshot)?version:null;}catch{return null;}
  };
  async function workerScope(req,classId){
    if(!isWorker(req))fail('仅工作进程可访问',403);
    if(!validId(classId)||!validId(req.get('x-worker-lease'))||!validId(req.get('x-worker-key')))
      fail('学校容量租约无效',403);
    const [lease]=await rows(`SELECT 1 FROM worker_school_leases
      WHERE id=$1 AND class_id=$2 AND worker_key=$3 AND expires_at>now()`,
      [req.get('x-worker-lease'),classId,req.get('x-worker-key')]);
    if(!lease)fail('学校容量租约已失效',403);
  }
  async function jobAllowed(job){
    const [active]=await rows(`SELECT 1 FROM organization_users u
      JOIN organization_teacher_classes tc ON tc.organization_id=u.organization_id
        AND tc.class_id=u.class_id AND tc.teacher_id=$2
      JOIN organization_users teacher ON teacher.id=tc.teacher_id AND teacher.organization_id=u.organization_id
        AND teacher.role='teacher' AND teacher.status='active'
        AND 'chinese'=ANY(teacher.teacher_subjects)
      JOIN student_profile_class_settings s ON s.organization_id=u.organization_id
        AND s.class_id=u.class_id AND s.enabled=true
      WHERE u.id=$1 AND u.organization_id=$3 AND u.class_id=$4 AND u.role='student'`,
      [job.student_id,job.requested_by,job.organization_id,job.class_id]);
    const required=['student.profile.use',...new Set(job.evidence_snapshot.flatMap(ref=>
      ref.kind==='parent'?['homework.assign.use','grading.use']:
        [ref.kind==='composition'?'grading.use':'timed_homework.use']))];
    const permissions=await rows(`SELECT p.key,COALESCE(up.allowed,rp.allowed,false) AS allowed
      FROM organization_permissions p
      LEFT JOIN organization_role_permissions rp ON rp.organization_id=$1 AND rp.role='teacher'
        AND rp.permission_key=p.key
      LEFT JOIN organization_user_permissions up ON up.user_id=$2 AND up.permission_key=p.key
      WHERE p.key=ANY($3::text[]) AND p.implemented=true`,
      [job.organization_id,job.requested_by,required]);
    return !!active&&required.every(key=>permissions.some(item=>item.key===key&&item.allowed));
  }

  app.get('/api/v1/student-profiles/:studentId',safe(async(req,res)=>{
    const ctx=await context(req);
    const versions=await rows(`SELECT * FROM (
        SELECT * FROM student_profile_versions
        WHERE organization_id=$1 AND student_id=$2
        ORDER BY (status='published') DESC,created_at DESC,id DESC LIMIT 50
      ) visible ORDER BY created_at DESC,id DESC`,
      [ctx.account.organization_id,ctx.scope.student_id]);
    for(const version of versions){
      if(version.evidence_snapshot.some(ref=>ref.kind==='parent'?
        !ctx.allowed.has('homework.assign.use')||!ctx.allowed.has('grading.use'):
        !ctx.allowed.has(ref.kind==='composition'?'grading.use':'timed_homework.use')))
        fail('没有此类证据的查看权限',403);
    }
    const scoped=await allowedSnapshots(ctx,versions);
    const visible=scoped.map(publicVersion);
    const published=scoped.find(version=>version.status==='published');
    if(published){
      let stale=false;
      for(const ref of published.evidence_snapshot){
        try{const current=await source(ctx,ref);if(current.sourceHash!==ref.sourceHash){stale=true;break;}}
        catch(error){if(error.status===403)throw error;stale=true;break;}
      }
      visible.find(version=>version.id===published.id).stale=stale;
    }
    res.set('Cache-Control','private, no-store').json({enabled:ctx.scope.enabled,versions:visible,excludedCount:versions.length-visible.length});
  }));
  app.post('/api/v1/student-profiles/:studentId/drafts',safe(async(req,res)=>{
    const ctx=await context(req,true);
    const evidence=await snapshot(ctx,req.body?.evidence);
    const statements=claims(req.body?.claims,evidence);
    const caveats=Array.isArray(req.body?.caveats)?req.body.caveats.map(value=>String(value).trim()).filter(Boolean):[];
    if(caveats.length>12||caveats.some(value=>value.length>300))fail('证据不足说明过长');
    if(!statements.length&&!caveats.length)fail('草案内容为空');
    const parent=req.body?.parentVersionId||null;
    if(parent){
      if(!validId(parent))fail('上一版本编号无效');
      const [previous]=await rows(`SELECT id FROM student_profile_versions
        WHERE id=$1 AND organization_id=$2 AND student_id=$3`,[parent,ctx.account.organization_id,ctx.scope.student_id]);
      if(!previous)fail('上一版本不存在',404);
    }
    const id=crypto.randomUUID();
    const [row]=await rows(`INSERT INTO student_profile_versions
      (id,organization_id,student_id,class_id,status,evidence_snapshot,claims,caveats,
        model_id,prompt_version,parent_version_id,created_by)
      VALUES($1,$2,$3,$4,'draft',$5::jsonb,$6::jsonb,$7::jsonb,NULL,'teacher_manual_v1',$8,$9)
      RETURNING *`,[id,ctx.account.organization_id,ctx.scope.student_id,ctx.scope.class_id,
        JSON.stringify(evidence),JSON.stringify(statements),JSON.stringify(caveats),parent,ctx.account.user_id]);
    await rows(`INSERT INTO student_profile_events(id,organization_id,student_id,version_id,actor_id,action)
      VALUES($1,$2,$3,$4,$5,'draft_saved')`,
      [crypto.randomUUID(),ctx.account.organization_id,ctx.scope.student_id,id,ctx.account.user_id]);
    res.status(201).set('Cache-Control','private, no-store').json({version:publicVersion(row)});
  }));
  app.post('/api/v1/student-profiles/:studentId/generate',safe(async(req,res)=>{
    const ctx=await context(req,true),evidence=await snapshot(ctx,req.body?.evidence);
    const id=crypto.randomUUID();
    await rows(`INSERT INTO student_profile_jobs
      (id,organization_id,class_id,student_id,requested_by,evidence_snapshot)
      VALUES($1,$2,$3,$4,$5,$6::jsonb)`,
      [id,ctx.account.organization_id,ctx.scope.class_id,ctx.scope.student_id,
        ctx.account.user_id,JSON.stringify(evidence)]);
    res.status(202).json({jobId:id,status:'queued'});
  }));
  app.get('/api/v1/student-profiles/:studentId/jobs/:jobId',safe(async(req,res)=>{
    const ctx=await context(req);
    if(!validId(req.params.jobId))fail('任务不存在',404);
    const [job]=await rows(`SELECT id,status,draft_version_id,error_code,created_at,completed_at
      FROM student_profile_jobs WHERE id=$1 AND organization_id=$2 AND student_id=$3`,
      [req.params.jobId,ctx.account.organization_id,ctx.scope.student_id]);
    if(!job)fail('任务不存在',404);
    res.set('Cache-Control','private, no-store').json({jobId:job.id,status:job.status,
      draftVersionId:job.draft_version_id,errorCode:job.error_code,
      createdAt:job.created_at,completedAt:job.completed_at});
  }));
  app.get('/api/v1/worker/student-profile-jobs/next',safe(async(req,res)=>{
    const classId=req.query.classId;
    await workerScope(req,classId);
    const [job]=await rows(`UPDATE student_profile_jobs SET status='processing',claimed_at=now()
      WHERE id=(SELECT id FROM student_profile_jobs WHERE class_id=$1
        AND (status='queued' OR (status='processing' AND claimed_at<now()-interval '20 minutes'))
        ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING *`,[classId]);
    if(!job)return res.json({job:null});
    if(!await jobAllowed(job)){
      await rows(`UPDATE student_profile_jobs SET status='failed',error_code='scope_changed',completed_at=now() WHERE id=$1`,[job.id]);
      return res.json({job:null});
    }
    const ctx={account:{organization_id:job.organization_id,teacher_subjects:['chinese']},
      scope:{student_id:job.student_id},allowed:new Set(['homework.assign.use','grading.use','timed_homework.use'])};
    let fresh=false;
    try{fresh=await checkFresh(ctx,job.evidence_snapshot);}catch{}
    if(!fresh){
      await rows(`UPDATE student_profile_jobs SET status='failed',error_code='evidence_changed',completed_at=now() WHERE id=$1`,[job.id]);
      return res.json({job:null});
    }
    res.set('Cache-Control','private, no-store').json({job:{id:job.id,classId:job.class_id,
      studentId:job.student_id,evidence:job.evidence_snapshot}});
  }));
  app.post('/api/v1/worker/student-profile-jobs/:jobId/result',safe(async(req,res)=>{
    if(!isWorker(req))fail('仅工作进程可访问',403);
    if(!validId(req.params.jobId))fail('任务不存在',404);
    const [job]=await rows(`SELECT * FROM student_profile_jobs WHERE id=$1 AND status='processing'`,[req.params.jobId]);
    if(!job)fail('任务不存在或已处理',409);
    await workerScope(req,job.class_id);
    if(!await jobAllowed(job))fail('班级或教师权限已变化，丢弃草案',409);
    const ctx={account:{organization_id:job.organization_id,teacher_subjects:['chinese']},
      scope:{student_id:job.student_id},allowed:new Set(['homework.assign.use','grading.use','timed_homework.use'])};
    if(!await checkFresh(ctx,job.evidence_snapshot))fail('证据已更正，丢弃草案',409);
    const statements=claims(req.body?.claims,job.evidence_snapshot);
    const caveats=Array.isArray(req.body?.caveats)?req.body.caveats.map(value=>String(value).trim()).filter(Boolean):[];
    if(!statements.length&&!caveats.length||caveats.length>12||caveats.some(value=>value.length>300))
      fail('草案内容无效');
    const reviewed=new Set(job.evidence_snapshot.filter(ref=>ref.reviewSource==='teacher').map(sourceKey));
    if(statements.some(item=>item.category!=='insufficient'&&
      item.evidenceKeys.filter(key=>reviewed.has(key)).length<2))
      fail('未人工审定的证据不能单独形成确定的长期结论');
    if(job.evidence_snapshot.some(ref=>ref.reviewSource!=='teacher')&&!caveats.length)
      fail('包含待核证据时须说明其审核限制');
    const modelId=String(req.body?.modelId||''),promptHash=String(req.body?.promptHash||'');
    if(!/^[a-zA-Z0-9._:-]{1,128}$/.test(modelId)||!/^[a-f0-9]{64}$/.test(promptHash))
      fail('模型或提示词版本无效');
    const [knownPrompt]=await rows(`SELECT 1 FROM ai_prompt_versions
      WHERE task_key='student_profile' AND sha256=$1`,[promptHash]);
    if(!knownPrompt)fail('学情提示词版本未登记',409);
    const client=await db.connect(),versionId=crypto.randomUUID();
    try{
      await client.query('BEGIN');
      const locked=(await client.query(`SELECT id FROM student_profile_jobs
        WHERE id=$1 AND status='processing' FOR UPDATE`,[job.id])).rows[0];
      if(!locked)fail('任务已由其他操作处理',409);
      await client.query(`INSERT INTO student_profile_versions
        (id,organization_id,student_id,class_id,status,evidence_snapshot,claims,caveats,
          model_id,prompt_version,created_by)
        VALUES($1,$2,$3,$4,'draft',$5::jsonb,$6::jsonb,$7::jsonb,$8,$9,$10)`,
        [versionId,job.organization_id,job.student_id,job.class_id,JSON.stringify(job.evidence_snapshot),
          JSON.stringify(statements),JSON.stringify(caveats),modelId,promptHash,job.requested_by]);
      await client.query(`UPDATE student_profile_jobs SET status='done',draft_version_id=$2,
        completed_at=now() WHERE id=$1`,[job.id,versionId]);
      await client.query(`INSERT INTO student_profile_events
        (id,organization_id,student_id,version_id,actor_id,action)
        VALUES($1,$2,$3,$4,$5,'draft_saved')`,
        [crypto.randomUUID(),job.organization_id,job.student_id,versionId,job.requested_by]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.json({draftVersionId:versionId});
  }));
  app.post('/api/v1/worker/student-profile-jobs/:jobId/fail',safe(async(req,res)=>{
    if(!isWorker(req))fail('仅工作进程可访问',403);
    if(!validId(req.params.jobId))fail('任务不存在',404);
    const [job]=await rows(`SELECT class_id FROM student_profile_jobs WHERE id=$1`,[req.params.jobId]);
    if(!job)fail('任务不存在',404);
    await workerScope(req,job.class_id);
    const code=['auth','network','rate_limit','timeout','invalid_output','evidence_changed','other']
      .includes(req.body?.errorCode)?req.body.errorCode:'other';
    const [updated]=await rows(`UPDATE student_profile_jobs SET status='failed',error_code=$2,
      completed_at=now() WHERE id=$1 AND status='processing' RETURNING id`,[req.params.jobId,code]);
    if(!updated)fail('任务已由其他操作处理',409);
    res.json({status:'failed'});
  }));
  app.post('/api/v1/student-profiles/:studentId/versions/:versionId/reject',safe(async(req,res)=>{
    const ctx=await context(req,true,false);
    if(!validId(req.params.versionId))fail('草案不存在',404);
    const [row]=await rows(`UPDATE student_profile_versions SET status='rejected',
      reviewed_by=$4,reviewed_at=now(),updated_at=now()
      WHERE id=$1 AND organization_id=$2 AND student_id=$3 AND status='draft' RETURNING id`,
      [req.params.versionId,ctx.account.organization_id,ctx.scope.student_id,ctx.account.user_id]);
    if(!row)fail('草案不存在或已处理',409);
    await rows(`INSERT INTO student_profile_events(id,organization_id,student_id,version_id,actor_id,action)
      VALUES($1,$2,$3,$4,$5,'draft_rejected')`,
      [crypto.randomUUID(),ctx.account.organization_id,ctx.scope.student_id,row.id,ctx.account.user_id]);
    res.json({status:'rejected'});
  }));
  app.post('/api/v1/student-profiles/:studentId/versions/:versionId/publish',safe(async(req,res)=>{
    const ctx=await context(req,true);
    if(req.body?.teacherChecked!==true)fail('请先逐条核对原始证据与学情判断');
    if(!validId(req.params.versionId))fail('草案不存在',404);
    const [draft]=await rows(`SELECT * FROM student_profile_versions
      WHERE id=$1 AND organization_id=$2 AND student_id=$3 AND status='draft'`,
      [req.params.versionId,ctx.account.organization_id,ctx.scope.student_id]);
    if(!draft)fail('草案不存在或已处理',409);
    if(!await checkFresh(ctx,draft.evidence_snapshot))
      fail('原始证据已更正，请重新生成草案',409);
    if(!draft.claims.length)fail('没有可发布的学情判断');
    if(draft.claims.every(item=>item.category==='insufficient'))fail('证据不足，不能发布确定学情');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const locked=(await client.query(`SELECT id FROM student_profile_versions
        WHERE id=$1 AND organization_id=$2 AND student_id=$3 AND status='draft' FOR UPDATE`,
        [draft.id,ctx.account.organization_id,ctx.scope.student_id])).rows[0];
      if(!locked)fail('草案已由其他操作处理',409);
      await client.query(`UPDATE student_profile_versions SET status='superseded',updated_at=now()
        WHERE organization_id=$1 AND student_id=$2 AND status='published'`,
        [ctx.account.organization_id,ctx.scope.student_id]);
      await client.query(`UPDATE student_profile_versions SET status='published',
        reviewed_by=$2,reviewed_at=now(),updated_at=now() WHERE id=$1`,[draft.id,ctx.account.user_id]);
      await client.query(`INSERT INTO student_profile_events(id,organization_id,student_id,version_id,actor_id,action)
        VALUES($1,$2,$3,$4,$5,'profile_published')`,
        [crypto.randomUUID(),ctx.account.organization_id,ctx.scope.student_id,draft.id,ctx.account.user_id]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.json({status:'published',versionId:draft.id});
  }));
}
