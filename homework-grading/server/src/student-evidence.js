import {aggregateDb} from './workspace-db.js';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {loadAccountSession} from './account-session.js';
import {collectionStatus} from './collection-status.js';

const validId=value=>/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value||''));
const fail=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const safe=fn=>(req,res)=>Promise.resolve(fn(req,res)).catch(error=>{
  if(!error.status)console.error('student evidence failed',error);
  res.status(error.status||500).json({error:error.status?error.message:'学生历史暂不可用'});
});
const permissions=['homework.assign.use','grading.use','timed_homework.use','talks.use'];
const sourcePermission={parent:'homework.assign.use',composition:'grading.use',timed:'timed_homework.use',talk:'talks.use'};

export function mountStudentEvidence(app,{db,dataDir,getWorkspace}){
  const query=(sql,args=[])=>db.query(sql,args).then(result=>result.rows);
  async function context(req,kind){
    if(!validId(req.params.studentId))fail('学生不存在',404);
    const account=await loadAccountSession(db,req);
    if(!account||account.selected_role!=='teacher'||account.must_change_password)fail('请以教师身份登录',403);
    const students=await query(`SELECT u.id,u.class_id,u.organization_id,u.display_name,u.student_number
      FROM organization_users u JOIN organization_teacher_classes tc
        ON tc.organization_id=u.organization_id AND tc.class_id=u.class_id AND tc.teacher_id=$2
      WHERE u.organization_id=$1 AND u.id=$3 AND u.role='student'`,
      [account.organization_id,account.user_id,req.params.studentId]);
    if(!students.length)fail('该学生不在本人当前负责班级',403);
    const allowed=await query(`SELECT p.key FROM organization_permissions p
      LEFT JOIN organization_role_permissions rp ON rp.organization_id=$1 AND rp.role='teacher' AND rp.permission_key=p.key
      LEFT JOIN organization_user_permissions up ON up.user_id=$2 AND up.permission_key=p.key
      WHERE p.key=ANY($3::text[]) AND p.implemented=true AND COALESCE(up.allowed,rp.allowed,false)=true`,
      [account.organization_id,account.user_id,permissions]);
    const grants=new Set(allowed.map(row=>row.key));
    if(!account.teacher_subjects?.includes('chinese'))for(const key of ['homework.assign.use','grading.use','timed_homework.use'])grants.delete(key);
    if(kind&&!grants.has(sourcePermission[kind]))fail('没有此类学生记录的查看权限',403);
    if(!grants.size)fail('没有学生历史查看权限',403);
    return {account,student:students[0],grants};
  }
  async function audit({account,student},action,kind,sourceClassId=null,sourceRecordId=null){
    await query(`INSERT INTO student_evidence_access_events
      (id,organization_id,student_id,actor_id,source_kind,source_class_id,source_record_id,action)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [crypto.randomUUID(),account.organization_id,student.id,account.user_id,kind,sourceClassId,sourceRecordId,action]);
  }
  async function sourceClasses({account,student,grants}){
    const classes=await query(`SELECT c.id,c.name,g.name AS grade_name FROM organization_classes c
      JOIN organization_grades g ON g.id=c.grade_id AND g.organization_id=c.organization_id
      WHERE c.organization_id=$1 ORDER BY c.id`,[account.organization_id]);
    if(classes.length<2)return classes;
    // Locate classes with actual evidence in one authorized read, without loading the other classes.
    const terms=[];
    if(grants.has('grading.use'))terms.push(`SELECT workspace_id FROM workspace.compositions
      WHERE student_id=$1 AND identity_status='matched' AND status IN ('done','reviewed')`);
    if(grants.has('timed_homework.use'))terms.push(`SELECT g.workspace_id FROM workspace.timed_homework_groups g
      JOIN workspace.timed_homework_batches b ON b.workspace_id=g.workspace_id AND b.id=g.batch_id
      WHERE g.student_id=$1 AND g.identity_decision IS NOT NULL AND g.status IN ('ready','reviewed') AND b.subject_code='chinese'`);
    if(grants.has('talks.use'))terms.push('SELECT workspace_id FROM workspace.teacher_talk_records WHERE student_id=$1');
    if(!terms.length)return [];
    const {rows}=await aggregateDb(db,classes.map(c=>c.id)).query(
      'SELECT DISTINCT workspace_id FROM ('+terms.join(' UNION ALL ')+') sources',[student.id]);
    const found=new Set(rows.map(row=>row.workspace_id));
    return classes.filter(c=>found.has(c.id));
  }
  async function sourceWorkspace(account,classId){
    if(!validId(classId))fail('来源班级不存在',404);
    const rows=await query(`SELECT 1 FROM organization_classes c
      WHERE c.organization_id=$1 AND c.id=$2`,[account.organization_id,classId]);
    if(!rows.length)fail('来源班级不存在',404);
    return getWorkspace(classId);
  }
  const photoUrl=(studentId,classId,kind,recordId,photoId)=>
    `/grading-api/api/v1/student-evidence/${studentId}/classes/${classId}/${kind}/${recordId}/photos/${photoId}`;

  app.get('/api/v1/student-evidence/:studentId',safe(async(req,res)=>{
    const scope=await context(req),items=[];let limited=false;
    const studentId=scope.student.id;
    const from=String(req.query.from||''),to=String(req.query.to||'');
    const validDay=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&
      new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
    if((from||to)&&(!validDay(from)||!validDay(to)||from>to))fail('日期范围无效');
    if(from&&(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000>400)fail('日期范围最长 400 天');
    let cursor=null;
    if(req.query.cursor){
      try{
        const raw=String(req.query.cursor);
        if(raw.length>500||!/^[A-Za-z0-9_-]+$/.test(raw))throw Error();
        cursor=JSON.parse(Buffer.from(raw,'base64url').toString('utf8'));
        if(cursor.studentId!==studentId||cursor.from!==from||cursor.to!==to||
          !validId(cursor.id)||!validId(cursor.classId)||
          !Object.hasOwn(sourcePermission,cursor.kind)||!Number.isFinite(Date.parse(cursor.time))||
          new Date(cursor.time).toISOString()!==cursor.time)throw Error();
      }catch{fail('分页位置无效');}
    }
    const cursorDate=cursor?.time.slice(0,10);
    if(scope.grants.has('homework.assign.use')){
      const rows=await query(`SELECT h.id,h.class_id,c.name AS class_name,g.name AS grade_name,
        h.title,h.assigned_on,h.due_at,h.status AS homework_status,
        t.exempt_at,r.paper_received_at,r.effective_source,r.effective_submitted_at,r.effective_photo_ids,
        r.conflict,r.updated_at AS receipt_updated_at,gr.status AS grading_status,
        (SELECT count(*)::int FROM parent_homework_submissions s
          WHERE s.homework_id=t.homework_id AND s.student_id=t.student_id AND s.status='draft') AS draft_count
        FROM parent_homework_targets t JOIN parent_homeworks h ON h.id=t.homework_id
        JOIN organization_classes c ON c.id=h.class_id AND c.organization_id=h.organization_id
        JOIN organization_grades g ON g.id=c.grade_id AND g.organization_id=c.organization_id
        LEFT JOIN parent_homework_receipts r ON r.homework_id=t.homework_id AND r.student_id=t.student_id
        LEFT JOIN LATERAL (SELECT run.status FROM parent_homework_grading_runs run
          WHERE run.homework_id=h.id AND run.student_id=t.student_id
            AND run.source=r.effective_source
            AND run.source_submission_id=CASE WHEN r.effective_source='parent'
              THEN r.parent_submission_id ELSE r.teacher_submission_id END
            AND run.source_revision=r.effective_revision
          ORDER BY run.created_at DESC LIMIT 1) gr ON true
        WHERE t.organization_id=$1 AND t.student_id=$2 AND h.organization_id=$1
          ${from?'AND h.assigned_on BETWEEN $3::date AND $4::date':''}
          ${cursor?`AND (h.assigned_on < $${from?5:3}::date OR
            (h.assigned_on = $${from?5:3}::date AND
              (h.id::text,'parent'::text,h.class_id::text) <
              ($${from?6:4}::text,$${from?7:5}::text,$${from?8:6}::text)))`:''}
        ORDER BY h.assigned_on DESC,h.id DESC LIMIT 501`,
        [scope.account.organization_id,studentId,...(from?[from,to]:[]),
          ...(cursor?[cursorDate,cursor.id,cursor.kind,cursor.classId]:[])]);
      if(rows.length>500)limited=true;
      for(const row of rows.slice(0,500)){
        const state=collectionStatus(row);
        items.push({kind:'parent',sourceClassId:row.class_id,sourceClassName:`${row.grade_name} · ${row.class_name}`,
          recordId:row.id,occurredAt:row.assigned_on,
          title:row.title,summary:state,reviewSource:null,eligibleForProfile:row.grading_status==='ready',
          evidenceStatus:row.grading_status==='ready'?'system_suggestion':'receipt_only',
          sourceVersion:row.receipt_updated_at||row.assigned_on,
          originalPhotos:(Array.isArray(row.effective_photo_ids)?row.effective_photo_ids:[]).filter(validId)
            .map(id=>({id,url:`/grading-api/api/v1/student-evidence/${studentId}/parent-homeworks/${row.id}/photos/${id}`}))});
      }
    }
    for(const {id:classId,name:className,grade_name:gradeName} of await sourceClasses(scope)){
      const sourceClassName=`${gradeName} · ${className}`;
      const {classDb}=await getWorkspace(classId);
      const rows=(sql,args=[])=>classDb.query(sql,args).then(result=>result.rows);
      if(scope.grants.has('grading.use')){
        const cases=await rows(`SELECT id,title,teacher_score,score,teacher_comment,overall_comment,
          review_source,reviewed_at,created_at,updated_at,status FROM compositions
          WHERE student_id=$1 AND identity_status='matched' AND status IN ('done','reviewed')
            ${from?"AND COALESCE(reviewed_at,created_at) >= $2::date AND COALESCE(reviewed_at,created_at) < ($3::date + interval '1 day')":''}
            ${cursor?`AND (COALESCE(reviewed_at,created_at) < $${from?4:2}::timestamptz OR
              (COALESCE(reviewed_at,created_at) = $${from?4:2}::timestamptz AND
                (id::text,'composition'::text,$${from?8:6}::text) <
                ($${from?5:3}::text,$${from?6:4}::text,$${from?7:5}::text)))`:''}
          ORDER BY COALESCE(reviewed_at,created_at) DESC,id DESC LIMIT 501`,
          [studentId,...(from?[from,to]:[]),
            ...(cursor?[cursor.time,cursor.id,cursor.kind,cursor.classId,classId]:[])]);
        if(cases.length>500)limited=true;
        const kept=cases.slice(0,500),ids=kept.map(item=>item.id);
        const photos=ids.length?await rows(`SELECT g.composition_id,p.id FROM composition_group_photos g
          JOIN composition_photos p ON p.id=g.photo_id
          WHERE g.composition_id=ANY($1::uuid[]) AND p.image_file IS NOT NULL ORDER BY g.composition_id,g.page_order`,[ids]):[];
        const byCase=new Map(ids.map(id=>[id,[]]));
        for(const photo of photos)byCase.get(photo.composition_id)?.push({id:photo.id,
          url:photoUrl(studentId,classId,'composition',photo.composition_id,photo.id)});
        for(const item of kept)items.push({kind:'composition',sourceClassId:classId,sourceClassName,recordId:item.id,
          occurredAt:item.reviewed_at||item.created_at,title:item.title,summary:item.teacher_comment??item.overall_comment??'',
          score:item.teacher_score??item.score??null,reviewSource:item.review_source,reviewedAt:item.reviewed_at,
          evidenceStatus:item.review_source==='teacher'?'teacher_reviewed':'pending_teacher_review',
          eligibleForProfile:true,sourceVersion:item.updated_at,originalPhotos:byCase.get(item.id)});
      }
      if(scope.grants.has('timed_homework.use')){
        const groups=await rows(`SELECT id,paper_title,final_score,score_basis,review_source,reviewed_at,created_at,analysis,edited_result
          FROM timed_homework_groups WHERE student_id=$1 AND identity_decision IS NOT NULL
            AND batch_id IN (SELECT id FROM timed_homework_batches WHERE subject_code='chinese')
            AND status IN ('ready','reviewed')
            ${from?"AND COALESCE(reviewed_at,created_at) >= $2::date AND COALESCE(reviewed_at,created_at) < ($3::date + interval '1 day')":''}
            ${cursor?`AND (COALESCE(reviewed_at,created_at) < $${from?4:2}::timestamptz OR
              (COALESCE(reviewed_at,created_at) = $${from?4:2}::timestamptz AND
                (id::text,'timed'::text,$${from?8:6}::text) <
                ($${from?5:3}::text,$${from?6:4}::text,$${from?7:5}::text)))`:''}
          ORDER BY COALESCE(reviewed_at,created_at) DESC,id DESC LIMIT 501`,
          [studentId,...(from?[from,to]:[]),
            ...(cursor?[cursor.time,cursor.id,cursor.kind,cursor.classId,classId]:[])]);
        if(groups.length>500)limited=true;
        const kept=groups.slice(0,500),ids=kept.map(item=>item.id);
        const photos=ids.length?await rows(`SELECT group_id,id FROM timed_homework_photos
          WHERE group_id=ANY($1::uuid[]) ORDER BY group_id,sequence_no`,[ids]):[];
        const byGroup=new Map(ids.map(id=>[id,[]]));
        for(const photo of photos)byGroup.get(photo.group_id)?.push({id:photo.id,
          url:photoUrl(studentId,classId,'timed',photo.group_id,photo.id)});
        for(const item of kept)items.push({kind:'timed',sourceClassId:classId,sourceClassName,recordId:item.id,
          occurredAt:item.reviewed_at||item.created_at,title:item.paper_title||'限时作业',
          summary:item.score_basis||JSON.stringify(item.edited_result??item.analysis??{}).slice(0,1200),
          score:item.final_score===null?null:Number(item.final_score),reviewSource:item.review_source,
          reviewedAt:item.reviewed_at,evidenceStatus:item.review_source==='teacher'?'teacher_reviewed':'pending_teacher_review',
          eligibleForProfile:true,sourceVersion:item.reviewed_at||item.created_at,originalPhotos:byGroup.get(item.id)});
      }
      if(scope.grants.has('talks.use')){
        const talks=await rows(`SELECT id,occurred_on,content,ratings,rating_notes,created_by,created_at,updated_at
          FROM teacher_talk_records WHERE student_id=$1 ${from?'AND occurred_on BETWEEN $2::date AND $3::date':''}
            ${cursor?`AND (occurred_on < $${from?4:2}::date OR
              (occurred_on = $${from?4:2}::date AND
                (id::text,'talk'::text,$${from?8:6}::text) <
                ($${from?5:3}::text,$${from?6:4}::text,$${from?7:5}::text)))`:''}
          ORDER BY occurred_on DESC,id DESC LIMIT 501`,
          [studentId,...(from?[from,to]:[]),
            ...(cursor?[cursorDate,cursor.id,cursor.kind,cursor.classId,classId]:[])]);
        if(talks.length>500)limited=true;
        for(const item of talks.slice(0,500))items.push({kind:'talk',sourceClassId:classId,sourceClassName,recordId:item.id,
          occurredAt:item.occurred_on,title:'教师谈话',summary:item.content,content:item.content,
          ratings:item.ratings,ratingNotes:item.rating_notes,reviewSource:'teacher_authored',
          eligibleForProfile:false,sourceVersion:item.updated_at,originalPhotos:[]});
      }
    }
    const descending=(a,b)=>a<b?1:a>b?-1:0;
    items.sort((a,b)=>new Date(b.occurredAt)-new Date(a.occurredAt)||
      descending(String(a.recordId),String(b.recordId))||
      descending(a.kind,b.kind)||descending(a.sourceClassId,b.sourceClassId));
    if(items.length>500){items.length=500;limited=true;}
    const last=items.at(-1);
    const nextCursor=limited&&last?Buffer.from(JSON.stringify({studentId,from,to,
      time:new Date(last.occurredAt).toISOString(),id:last.recordId,
      kind:last.kind,classId:last.sourceClassId})).toString('base64url'):null;
    await audit(scope,'timeline_viewed','timeline');
    res.set('Cache-Control','private, no-store').json({student:scope.student,items,limited,
      nextCursor,from:from||null,to:to||null});
  }));

  app.get('/api/v1/student-evidence/:studentId/classes/:classId/:kind/:recordId/photos/:photoId',safe(async(req,res)=>{
    const {classId,kind,recordId,photoId}=req.params;
    if(!['composition','timed'].includes(kind)||![recordId,photoId].every(validId))fail('原图不存在',404);
    const scope=await context(req,kind),{classDb}=await sourceWorkspace(scope.account,classId);
    const args=[recordId,scope.student.id,photoId];
    const sql=kind==='composition'?`SELECT p.image_file,p.image_format FROM composition_group_photos g
      JOIN compositions c ON c.id=g.composition_id JOIN composition_photos p ON p.id=g.photo_id
      WHERE c.id=$1 AND c.student_id=$2 AND c.identity_status='matched'
        AND c.status IN ('done','reviewed') AND p.id=$3`:
      `SELECT p.image_file,p.mime_type FROM timed_homework_photos p
      JOIN timed_homework_groups g ON g.id=p.group_id
      JOIN timed_homework_batches b ON b.id=g.batch_id AND b.subject_code='chinese'
      WHERE g.id=$1 AND g.student_id=$2 AND g.identity_decision IS NOT NULL
        AND g.status IN ('ready','reviewed') AND p.id=$3`;
    const photo=(await classDb.query(sql,args)).rows[0];
    if(!photo?.image_file)fail('原图不存在',404);
    const folder=path.join(dataDir,'class-images',classId);
    if(path.dirname(path.resolve(photo.image_file))!==path.resolve(folder))fail('原图位置异常',409);
    const mime=kind==='timed'?photo.mime_type:photo.image_format==='png'?'image/png':
      photo.image_format==='webp'?'image/webp':'image/jpeg';
    const bytes=await fs.readFile(photo.image_file);
    await audit(scope,'original_viewed',kind,classId,recordId);
    res.set('Cache-Control','private, no-store').type(mime).send(bytes);
  }));

  app.get('/api/v1/student-evidence/:studentId/parent-homeworks/:homeworkId/photos/:photoId',safe(async(req,res)=>{
    if(!validId(req.params.homeworkId)||!validId(req.params.photoId))fail('原图不存在',404);
    const scope=await context(req,'parent');
    const receipts=await query(`SELECT h.class_id,r.effective_source,r.effective_photo_ids
      FROM parent_homework_targets t JOIN parent_homeworks h ON h.id=t.homework_id
      JOIN parent_homework_receipts r ON r.homework_id=t.homework_id AND r.student_id=t.student_id
      WHERE t.student_id=$1 AND t.homework_id=$2 AND t.organization_id=$3 AND h.organization_id=$3`,
      [scope.student.id,req.params.homeworkId,scope.account.organization_id]);
    const receipt=receipts[0];
    if(!receipt||!Array.isArray(receipt.effective_photo_ids)||!receipt.effective_photo_ids.includes(req.params.photoId))fail('原图不存在',404);
    const table=receipt.effective_source==='parent'?'parent_homework_photos':
      receipt.effective_source==='teacher'?'parent_homework_teacher_photos':null;
    const submissions=receipt.effective_source==='parent'?'parent_homework_submissions':'parent_homework_teacher_submissions';
    if(!table)fail('原图不存在',404);
    const active=await query(`SELECT p.mime_type FROM ${table} p JOIN ${submissions} s ON s.id=p.submission_id
      WHERE p.id=$1 AND s.homework_id=$2 AND s.student_id=$3`,
      [req.params.photoId,req.params.homeworkId,scope.student.id]);
    const archived=active.length?[]:await query(`SELECT mime_type FROM parent_homework_archived_photos
      WHERE id=$1 AND homework_id=$2 AND student_id=$3 AND organization_id=$4 AND source=$5`,
      [req.params.photoId,req.params.homeworkId,scope.student.id,scope.account.organization_id,receipt.effective_source]);
    const mime=active[0]?.mime_type||archived[0]?.mime_type;
    if(!mime)fail('原图不存在',404);
    const file=path.join(dataDir,'parent-homework',scope.account.organization_id,scope.student.id,req.params.photoId);
    const bytes=await fs.readFile(file);
    await audit(scope,'original_viewed','parent',receipt.class_id,req.params.homeworkId);
    res.set('Cache-Control','private, no-store').type(mime).send(bytes);
  }));
}
