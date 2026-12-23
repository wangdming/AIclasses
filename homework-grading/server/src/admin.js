import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {mountOrganizationAdmin} from './identity.js';
import {accountCookie,persistentAccountCookie,clearAccountCookie,loadAccountSession} from './account-session.js';
import {mountPerformanceAdmin} from './performance-admin.js';

const uuid=()=>crypto.randomUUID();
const invalid=(message,status=422)=>Object.assign(new Error(message),{status});
const text=(value,max)=>String(value??'').trim().slice(0,max);
function range(req){const from=String(req.query.from||''),to=String(req.query.to||'');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to))throw invalid('请选择有效的开始和结束日期');
  const start=Date.parse(from+'T00:00:00+08:00'),end=Date.parse(to+'T00:00:00+08:00')+86400000;
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>367*86400000)throw invalid('日期范围无效，最长一年');
  return [new Date(start),new Date(end)];
}

export function adminWriteOriginAllowed(req,account,origin){
  if(['GET','HEAD','OPTIONS'].includes(req.method))return true;
  if(req.get('origin')===origin)return true;
  return account.client_type==='mini'&&/^Bearer [a-f0-9]{64}$/i.test(req.get('authorization')||'');
}

export function mountAdmin(app,{db,secret,adminPassword,origin,imageDir,uploadAdmission,emergencyUploadDisabled=false}){
  const query=(sql,args=[])=>db.query(sql,args).then(result=>result.rows);
  const reviewerKey=req=>crypto.createHmac('sha256',secret).update(req.account?.client_type==='mini'?req.account.account_id:accountCookie(req)).digest('hex').slice(0,24);
  const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(error=>{if(!error.status)console.error('admin route failed',error);res.status(error.status||500).json({error:error.status?error.message:'管理操作失败'});});
  app.post('/api/v1/admin/login',(_req,res)=>res.status(410).json({error:'请使用手机号登录并选择超级管理员角色'}));
  app.use('/api/v1/admin',wrap(async(req,res,next)=>{const account=await loadAccountSession(db,req);if(!account||account.selected_role!=='platform_admin'||account.must_change_password)return res.status(401).json({error:'请先以超级管理员身份登录'});
    if(!adminWriteOriginAllowed(req,account,origin))return res.status(403).json({error:'请求来源无效'});
    if(account.client_type==='web'&&accountCookie(req))res.set('Set-Cookie',persistentAccountCookie(accountCookie(req)));req.account=account;next();}));
  app.get('/api/v1/admin/session',(_req,res)=>res.json({ok:true,role:'admin'}));
  mountPerformanceAdmin(app,{db,admission:uploadAdmission,emergencyDisabled:emergencyUploadDisabled});
  app.get('/api/v1/admin/platform-dashboard',wrap(async(req,res)=>{
    const organizationId=req.query.organizationId||null;
    if(organizationId&&!/^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(organizationId))throw invalid('学校编号无效');
    if(organizationId&&!(await query('SELECT id FROM organizations WHERE id=$1',[organizationId])).length)throw invalid('学校不存在',404);
    const [schools,teachers,students,classes,recent,topology]=await Promise.all([
      query("SELECT count(*) FILTER (WHERE status='active')::int AS active,count(*) FILTER (WHERE status='disabled')::int AS disabled FROM organizations WHERE ($1::uuid IS NULL OR id=$1)",[organizationId]),
      query("SELECT count(*) FILTER (WHERE u.status='active')::int AS active,count(*) FILTER (WHERE u.status='disabled')::int AS disabled FROM organization_users u WHERE u.role='teacher' AND ($1::uuid IS NULL OR u.organization_id=$1)",[organizationId]),
      query("SELECT count(*)::int AS total FROM organization_users u WHERE u.role='student' AND u.class_id IS NOT NULL AND u.student_number IS NOT NULL AND ($1::uuid IS NULL OR u.organization_id=$1)",[organizationId]),
      query(`SELECT count(*)::int AS total,count(*) FILTER (WHERE NOT EXISTS
        (SELECT 1 FROM organization_teacher_classes tc JOIN organization_users u ON u.id=tc.teacher_id AND u.status='active'
         WHERE tc.class_id=c.id AND tc.organization_id=c.organization_id))::int AS unassigned
        FROM organization_classes c WHERE ($1::uuid IS NULL OR c.organization_id=$1)`,[organizationId]),
      query(`SELECT a.action,a.created_at,o.name AS school_name FROM organization_account_audit a
        LEFT JOIN organizations o ON o.id=a.organization_id WHERE ($1::uuid IS NULL OR a.organization_id=$1)
        ORDER BY a.created_at DESC LIMIT 8`,[organizationId]),
      query(`SELECT o.id,o.name,o.status,
        (SELECT count(*)::int FROM organization_users u WHERE u.organization_id=o.id AND u.role='teacher' AND u.status='active') AS teachers,
        (SELECT count(*)::int FROM organization_classes c WHERE c.organization_id=o.id) AS classes,
        (SELECT count(*)::int FROM organization_users u WHERE u.organization_id=o.id AND u.role='student' AND u.class_id IS NOT NULL AND u.student_number IS NOT NULL) AS students,
        (SELECT count(*)::int FROM organization_teacher_classes tc JOIN organization_users u ON u.id=tc.teacher_id AND u.status='active' WHERE tc.organization_id=o.id) AS teacher_class_links,
        (SELECT count(*)::int FROM organization_classes c WHERE c.organization_id=o.id AND NOT EXISTS
          (SELECT 1 FROM organization_teacher_classes tc JOIN organization_users u ON u.id=tc.teacher_id AND u.status='active' WHERE tc.class_id=c.id AND tc.organization_id=o.id)) AS unassigned_classes
        FROM organizations o WHERE ($1::uuid IS NULL OR o.id=$1) ORDER BY o.status,o.name`,[organizationId])
    ]);
    res.json({scope:organizationId||'all',schools:schools[0],teachers:teachers[0],students:students[0],classes:classes[0],topology,recent,asOf:new Date().toISOString()});
  }));
  app.post('/api/v1/admin/logout',wrap(async(req,res)=>{await query('DELETE FROM account_sessions WHERE token_hash=$1',[req.account.token_hash]);res.set('Set-Cookie',clearAccountCookie);res.json({ok:true});}));
  mountOrganizationAdmin(app,{db});
  app.get('/api/v1/admin/summary',wrap(async(req,res)=>{const [from,to]=range(req);
    const actions=await query("SELECT action,count(*)::int AS count FROM grading_events WHERE created_at>=$1 AND created_at<$2 AND reason_code IS DISTINCT FROM 'test' GROUP BY action ORDER BY count DESC",[from,to]);
    const reasons=await query("SELECT action,coalesce(reason_code,'unspecified') AS reason_code,count(*)::int AS count FROM grading_events WHERE created_at>=$1 AND created_at<$2 AND reason_code IS DISTINCT FROM 'test' AND action IN ('teacher_edited','teacher_deleted','teacher_added') GROUP BY action,reason_code ORDER BY action,count DESC",[from,to]);
    const outcomes=await query(`SELECT a.status,count(*)::int AS count FROM grading_events e JOIN annotations a ON a.id=e.target_id
      WHERE e.action='ai_suggested' AND e.created_at>=$1 AND e.created_at<$2 AND e.reason_code IS DISTINCT FROM 'test' GROUP BY a.status`,[from,to]);
    const contexts=await query(`SELECT coalesce(h.subject,'未填') AS subject,coalesce(h.grade_level,'未填') AS grade_level,coalesce(h.task_type,'未填') AS task_type,
      count(*) FILTER (WHERE e.action='ai_suggested')::int AS ai_suggestions,
      count(*) FILTER (WHERE e.action='teacher_added' AND e.reason_code='ai_missed')::int AS reported_misses,
      count(*) FILTER (WHERE e.action='teacher_deleted' AND e.before_state->>'source'='ai')::int AS ai_deletions,
      count(*) FILTER (WHERE e.action='teacher_edited' AND e.before_state->>'source'='ai')::int AS ai_edits
      FROM grading_events e JOIN pages p ON p.id=e.page_id JOIN homeworks h ON h.id=p.homework_id
      WHERE e.created_at>=$1 AND e.created_at<$2 AND e.reason_code IS DISTINCT FROM 'test'
      GROUP BY h.subject,h.grade_level,h.task_type ORDER BY ai_suggestions DESC LIMIT 40`,[from,to]);
    const reviews=await query('SELECT verdict,count(*)::int AS count FROM quality_reviews GROUP BY verdict ORDER BY verdict');
    res.json({from:req.query.from,to:req.query.to,timezone:'Asia/Shanghai',actions,reasons,aiSuggestionCurrentStatus:outcomes,contexts,reviews,
      note:'操作次数按所选日期统计；人工复核结论为累计样本。当前状态可能被重批覆盖，抽样结论不能外推总体准确率。'});
  }));
  app.get('/api/v1/admin/events',wrap(async(req,res)=>{const [from,to]=range(req);const rows=await query(`SELECT e.*,h.subject,h.grade_level,h.task_type,h.assignment_prompt,h.rubric,h.title AS homework_title,j.prompt_hash,j.worker_version
    FROM grading_events e LEFT JOIN pages p ON p.id=e.page_id LEFT JOIN homeworks h ON h.id=p.homework_id LEFT JOIN grading_jobs j ON j.id=e.job_id
    WHERE e.created_at>=$1 AND e.created_at<$2 AND e.reason_code IS DISTINCT FROM 'test' ORDER BY e.created_at,e.id LIMIT 5001`,[from,to]);
    if(rows.length>5000)throw invalid('超过 5000 条，请缩小日期范围',413);res.json({from:req.query.from,to:req.query.to,events:rows});
  }));
  app.get('/api/v1/admin/cases',wrap(async(req,res)=>{const [from,to]=range(req);
    const suggestion=await query(`SELECT 'suggestion' AS case_type,e.target_id AS case_id,e.page_id,e.created_at,h.title,h.subject,h.grade_level,h.task_type,
      a.status AS current_status,e.after_state->>'note' AS snippet,r.verdict,r.dataset_split,
      (SELECT t.action FROM grading_events t WHERE t.target_id=e.target_id AND t.actor_type='teacher' ORDER BY t.created_at DESC LIMIT 1) AS last_action
      FROM grading_events e JOIN pages p ON p.id=e.page_id JOIN homeworks h ON h.id=p.homework_id
      LEFT JOIN annotations a ON a.id=e.target_id LEFT JOIN quality_reviews r ON r.case_type='suggestion' AND r.case_id=e.target_id
      WHERE e.action='ai_suggested' AND e.created_at>=$1 AND e.created_at<$2 AND e.reason_code IS DISTINCT FROM 'test'
      ORDER BY e.created_at DESC LIMIT 200`,[from,to]);
    const missed=await query(`SELECT 'teacher_addition' AS case_type,e.target_id AS case_id,e.page_id,e.created_at,h.title,h.subject,h.grade_level,h.task_type,
      a.status AS current_status,e.after_state->>'note' AS snippet,r.verdict,r.dataset_split,e.action AS last_action
      FROM grading_events e JOIN pages p ON p.id=e.page_id JOIN homeworks h ON h.id=p.homework_id
      LEFT JOIN annotations a ON a.id=e.target_id LEFT JOIN quality_reviews r ON r.case_type='teacher_addition' AND r.case_id=e.target_id
      WHERE e.action='teacher_added' AND e.reason_code='ai_missed' AND e.created_at>=$1 AND e.created_at<$2
      ORDER BY e.created_at DESC LIMIT 100`,[from,to]);
    const legacy=await query(`SELECT 'legacy_suggestion' AS case_type,a.id AS case_id,a.page_id,a.created_at,h.title,h.subject,h.grade_level,h.task_type,
      a.status AS current_status,a.note AS snippet,r.verdict,r.dataset_split,NULL AS last_action
      FROM annotations a JOIN pages p ON p.id=a.page_id JOIN homeworks h ON h.id=p.homework_id
      LEFT JOIN quality_reviews r ON r.case_type='legacy_suggestion' AND r.case_id=a.id
      WHERE a.source='ai' AND a.created_at>=$1 AND a.created_at<$2
      AND NOT EXISTS(SELECT 1 FROM grading_events e WHERE e.action='ai_suggested' AND e.target_id=a.id)
      ORDER BY a.created_at DESC LIMIT 100`,[from,to]);
    const empty=await query(`SELECT 'empty_job' AS case_type,j.id AS case_id,j.page_id,j.created_at,h.title,h.subject,h.grade_level,h.task_type,
      j.status AS current_status,'AI 本次未给出旁批' AS snippet,r.verdict,r.dataset_split,NULL AS last_action
      FROM grading_jobs j JOIN pages p ON p.id=j.page_id JOIN homeworks h ON h.id=p.homework_id
      LEFT JOIN quality_reviews r ON r.case_type='empty_job' AND r.case_id=j.id
      WHERE j.status='done' AND j.prompt_hash IS NOT NULL AND j.created_at>=$1 AND j.created_at<$2
      AND NOT EXISTS(SELECT 1 FROM grading_events e WHERE e.job_id=j.id AND e.action='ai_suggested')
      ORDER BY j.created_at DESC LIMIT 40`,[from,to]);
    const score=row=>row.verdict?-10:row.case_type==='teacher_addition'?5:row.case_type==='empty_job'?4:row.current_status==='deleted'?3:row.current_status==='edited'?2:row.case_type==='legacy_suggestion'?1:0;
    const cases=[...suggestion,...missed,...legacy,...empty].sort((a,b)=>score(b)-score(a)||new Date(b.created_at)-new Date(a.created_at)).slice(0,240);
    res.json({cases,limited:suggestion.length===200||missed.length===100||legacy.length===100||empty.length===40});
  }));
  async function caseData(caseType,caseId){
    if(!/^[a-f0-9-]{36}$/i.test(caseId))throw invalid('案例编号无效');
    if(caseType==='suggestion'){
      const rows=await query("SELECT e.page_id,e.after_state AS original,e.created_at,e.job_id FROM grading_events e WHERE e.action='ai_suggested' AND e.target_id=$1 AND e.reason_code IS DISTINCT FROM 'test' ORDER BY e.created_at LIMIT 1",[caseId]);return rows[0]||null;
    }
    if(caseType==='teacher_addition'){
      const rows=await query("SELECT e.page_id,e.after_state AS original,e.created_at,e.job_id FROM grading_events e WHERE e.action='teacher_added' AND e.reason_code='ai_missed' AND e.target_id=$1 ORDER BY e.created_at LIMIT 1",[caseId]);return rows[0]||null;
    }
    if(caseType==='legacy_suggestion'){
      const rows=await query("SELECT a.page_id,to_jsonb(a) AS original,a.created_at,NULL::uuid AS job_id,TRUE AS legacy FROM annotations a WHERE a.id=$1 AND a.source='ai' AND NOT EXISTS(SELECT 1 FROM grading_events e WHERE e.action='ai_suggested' AND e.target_id=a.id)",[caseId]);return rows[0]||null;
    }
    if(caseType==='empty_job'){
      const rows=await query("SELECT j.page_id,j.id AS job_id,j.created_at,j.ocr_lines,j.overall_comment FROM grading_jobs j WHERE j.id=$1 AND j.status='done' AND j.prompt_hash IS NOT NULL AND NOT EXISTS(SELECT 1 FROM grading_events e WHERE e.job_id=j.id AND e.action='ai_suggested')",[caseId]);return rows[0]||null;
    }
    throw invalid('案例类型无效');
  }
  app.get('/api/v1/admin/cases/:caseType/:caseId',wrap(async(req,res)=>{const {caseType,caseId}=req.params,candidate=await caseData(caseType,caseId);if(!candidate)throw invalid('未找到案例',404);
    const page=(await query(`SELECT p.id,p.width,p.height,p.status,p.reviewed_at,p.ocr_lines,p.overall_comment,h.title,h.subject,h.grade_level,h.task_type,h.assignment_prompt,h.rubric
      FROM pages p JOIN homeworks h ON h.id=p.homework_id WHERE p.id=$1`,[candidate.page_id]))[0];if(!page)throw invalid('作业页已不存在',404);
    const current=caseType==='empty_job'?null:(await query('SELECT * FROM annotations WHERE id=$1',[caseId]))[0]||null;
    const events=caseType==='empty_job'?[]:await query('SELECT action,reason_code,reason_note,before_state,after_state,created_at FROM grading_events WHERE target_id=$1 ORDER BY created_at,id',[caseId]);
    const review=(await query('SELECT * FROM quality_reviews WHERE case_type=$1 AND case_id=$2',[caseType,caseId]))[0]||null;
    res.json({caseType,caseId,candidate,current,events,review,page:{...page,imageUrl:'/grading-api/api/v1/admin/pages/'+page.id+'/image'}});
  }));
  app.get('/api/v1/admin/pages/:id/image',wrap(async(req,res)=>{const row=(await query('SELECT image_file FROM pages WHERE id=$1',[req.params.id]))[0];if(!row)throw invalid('照片不存在',404);
    const file=path.resolve(row.image_file);if(!file.startsWith(path.resolve(imageDir)+path.sep))throw invalid('照片路径无效',500);
    res.type('jpeg').send(await fs.readFile(file));
  }));
  app.put('/api/v1/admin/reviews/:caseType/:caseId',wrap(async(req,res)=>{const {caseType,caseId}=req.params,candidate=await caseData(caseType,caseId);if(!candidate)throw invalid('未找到案例',404);
    const verdict=text(req.body?.verdict,20),issue=text(req.body?.issueType,30),split=text(req.body?.datasetSplit,20),note=text(req.body?.note,500);
    if(!['correct','partial','incorrect','uncertain'].includes(verdict)||!['ocr','judgment','location','wording','duplicate','missed','none','other'].includes(issue)||!['development','holdout'].includes(split))throw invalid('复核字段无效');
    const client=await db.connect();try{await client.query('BEGIN');const before=(await client.query('SELECT * FROM quality_reviews WHERE case_type=$1 AND case_id=$2 FOR UPDATE',[caseType,caseId])).rows[0]||null;
      const after=(await client.query(`INSERT INTO quality_reviews(id,case_type,case_id,page_id,verdict,issue_type,dataset_split,note,reviewer_key)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(case_type,case_id) DO UPDATE SET verdict=excluded.verdict,issue_type=excluded.issue_type,dataset_split=excluded.dataset_split,
        note=excluded.note,reviewer_key=excluded.reviewer_key,updated_at=now() RETURNING *`,[before?.id||uuid(),caseType,caseId,candidate.page_id,verdict,issue,split,note||null,reviewerKey(req)])).rows[0];
      await client.query('INSERT INTO quality_review_history(id,review_id,before_state,after_state) VALUES($1,$2,$3,$4)',[uuid(),after.id,before,after]);
      await client.query('COMMIT');res.json(after);
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
  const statuses=new Set(['idea','testing','accepted','rejected']);
  app.get('/api/v1/admin/improvements',wrap(async(_req,res)=>res.json(await query('SELECT * FROM quality_improvements ORDER BY updated_at DESC LIMIT 100'))));
  app.post('/api/v1/admin/improvements',wrap(async(req,res)=>{const title=text(req.body?.title,100),hypothesis=text(req.body?.hypothesis,500),change=text(req.body?.changePlan,500),evaluation=text(req.body?.evaluationPlan,500);
    if(!title||!hypothesis||!change||!evaluation)throw invalid('请填写完整的改进假设、修改方案和验证方法');
    const row=(await query("INSERT INTO quality_improvements(id,title,hypothesis,change_plan,evaluation_plan,status) VALUES($1,$2,$3,$4,$5,'idea') RETURNING *",[uuid(),title,hypothesis,change,evaluation]))[0];res.status(201).json(row);
  }));
  app.patch('/api/v1/admin/improvements/:id',wrap(async(req,res)=>{const status=text(req.body?.status,20),outcome=text(req.body?.outcomeNote,1000);if(!statuses.has(status))throw invalid('状态无效');
    const row=(await query('UPDATE quality_improvements SET status=$2,outcome_note=$3,updated_at=now() WHERE id=$1 RETURNING *',[req.params.id,status,outcome||null]))[0];if(!row)throw invalid('未找到改进记录',404);res.json(row);
  }));
}
