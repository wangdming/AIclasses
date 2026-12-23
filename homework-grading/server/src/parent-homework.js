import {directUpload,offerObject} from './oss-transport.js';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import sharp from 'sharp';
import {loadAccountSession} from './account-session.js';
import {clientIp} from './client-ip.js';
import {gradeNumberOfName,classNumberOfName} from './rosters.js';
import {collectionStatus,collectionSummary} from './collection-status.js';
import {workspaceDb,setClass} from './workspace-db.js';
import {exportPng} from './export.js';

const uuid=()=>crypto.randomUUID();
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const validUuid=value=>/^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(String(value||''));
const error=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const safe=(handler)=>(req,res,next)=>Promise.resolve(handler(req,res,next)).catch(e=>{
  if(!e.status)console.error('parent homework operation failed',e);
  res.status(e.status||500).json({error:e.status?e.message:'操作失败，请稍后重试'});
});
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:25*1024*1024,files:1}}).single('photo');
const classOrder=(a,b)=>{
  const ag=gradeNumberOfName(a.grade_name),bg=gradeNumberOfName(b.grade_name);
  const ac=classNumberOfName(a.name,ag),bc=classNumberOfName(b.name,bg);
  return (Number.isFinite(ag)?ag:Infinity)-(Number.isFinite(bg)?bg:Infinity)
    || (Number.isFinite(ac)?ac:Infinity)-(Number.isFinite(bc)?bc:Infinity)
    || String(a.grade_name+a.name).localeCompare(String(b.grade_name+b.name),'zh-CN');
};
const guardianRelations=new Set(['爸爸','妈妈','祖父','祖母','外祖父','外祖母','其他监护人']);
const relationFrom=value=>{
  if(typeof value!=='string'||!guardianRelations.has(value))error('请选择亲属关系');
  return value;
};

export function mountParentHomework(app,{db,dataDir,origin,uploadAdmission}){
  const root=path.join(dataDir,'parent-homework');
  const query=(sql,args=[])=>db.query(sql,args).then(result=>result.rows);
  const rate=new Map();
  const catalogRate=new Map();
  const limitAttempts=(bucket,req,max)=>{
    const ip=clientIp(req),now=Date.now(),attempts=(bucket.get(ip)||[]).filter(time=>now-time<600000);
    if(bucket.size>10000)bucket.clear();
    if(attempts.length>=max)error('尝试次数过多，请稍后再试',429);
    attempts.push(now);bucket.set(ip,attempts);
  };
  const requestOrigin=req=>!req.get('origin')||req.get('origin')===origin;
  const parentToken=req=>/^Bearer ([a-f\d]{64})$/i.exec(req.get('authorization')||'')?.[1]||'';
  const parent=async req=>{
    const token=parentToken(req);if(!token)error('请先绑定学生',401);
    const rows=await query(`SELECT d.token_hash,d.student_id,d.organization_id,d.guardian_relation,s.class_id,s.display_name,s.student_number,
      c.name AS class_name,g.name AS grade_name,o.name AS school_name
      FROM parent_devices d JOIN organization_users s ON s.id=d.student_id AND s.organization_id=d.organization_id AND s.role='student'
      JOIN organization_classes c ON c.id=s.class_id AND c.organization_id=s.organization_id
      JOIN organization_grades g ON g.id=c.grade_id JOIN organizations o ON o.id=d.organization_id
      WHERE d.token_hash=$1 AND d.revoked_at IS NULL AND d.verified_at IS NOT NULL
        AND d.guardian_consent_at IS NOT NULL AND d.last_seen_at>now()-interval '180 days' AND o.status='active'`,[hash(token)]);
    if(!rows.length)error('绑定已失效，请重新绑定学生',401);
    await query('UPDATE parent_devices SET last_seen_at=now() WHERE token_hash=$1',[rows[0].token_hash]);
    return rows[0];
  };
  const staff=async(req,roles)=>{
    const account=await loadAccountSession(db,req);
    if(!account||!roles.includes(account.selected_role)||account.must_change_password)error('请先以相应身份登录',403);
    if(!requestOrigin(req)&&req.method!=='GET')error('请求来源无效',403);
    if(account.selected_role==='teacher'){
      if(!account.teacher_subjects?.includes('chinese'))error('当前负责科目尚未开放照片作业',403);
      const allowed=await query(`SELECT 1 FROM organization_permissions p
        LEFT JOIN organization_role_permissions rp ON rp.organization_id=$1 AND rp.role='teacher' AND rp.permission_key=p.key
        LEFT JOIN organization_user_permissions up ON up.user_id=$2 AND up.permission_key=p.key
        WHERE p.key='homework.assign.use' AND p.implemented=true AND COALESCE(up.allowed,rp.allowed,false)=true`,
      [account.organization_id,account.user_id]);
      if(!allowed.length)error('没有布置作业权限',403);
    }
    return account;
  };
  const homework=async(id,user)=>{
    if(!validUuid(id))error('作业不存在',404);
    const rows=await query(`SELECT h.*, (h.parent_upload_enabled AND o.parent_homework_upload_approved) AS parent_upload_enabled
      FROM parent_homeworks h JOIN organizations o ON o.id=h.organization_id
      WHERE h.id=$1 AND h.organization_id=$2 AND h.class_id=$3`,[id,user.organization_id,user.class_id]);
    if(!rows.length)error('作业不存在',404);
    return rows[0];
  };
  const teacherHomework=async(id,account)=>{
    if(!validUuid(id))error('作业不存在',404);
    const rows=await query(`SELECT h.* FROM parent_homeworks h JOIN organization_teacher_classes tc
      ON tc.organization_id=h.organization_id AND tc.class_id=h.class_id AND tc.teacher_id=$2
      WHERE h.id=$1 AND h.organization_id=$3`,[id,account.user_id,account.organization_id]);
    if(!rows.length)error('作业不存在',404);
    return rows[0];
  };
  const isTarget=async(homeworkId,studentId)=>{
    if(!validUuid(studentId))error('学生不存在',404);
    const rows=await query('SELECT student_id,exempt_at FROM parent_homework_targets WHERE homework_id=$1 AND student_id=$2',[homeworkId,studentId]);
    if(!rows.length)error('学生不在这份作业的目标名册中',404);
    if(rows[0].exempt_at)error('该学生已免交此项作业',409);
  };
  const recordEvent=(client,homeworkId,studentId,actorId,action,detail={})=>client.query(
    'INSERT INTO parent_homework_collection_events(id,homework_id,student_id,actor_id,action,detail) VALUES($1,$2,$3,$4,$5,$6)',
    [uuid(),homeworkId,studentId,actorId,action,JSON.stringify(detail)]);
  const editable=h=>{if(h.mode!=='photo')error('电子题目尚未开放',409);if(h.status!=='published'||h.due_at&&new Date(h.due_at)<new Date())error('作业已截止',409);};
  const parentChannel=async item=>{
    if(!item.parent_upload_enabled)error('此作业由教师在校收取',403);
    const rows=await query('SELECT parent_homework_upload_approved FROM organizations WHERE id=$1',[item.organization_id]);
    if(!rows[0]?.parent_homework_upload_approved)error('学校已关闭家长拍照渠道，请向教师交纸本',403);
  };
  const classRows=classId=>{
    const scoped=workspaceDb(db,classId,{qualified:true});
    return async(...args)=>(await scoped.query(...args)).rows;
  };
  const queueGrading=async(item,studentId,source,submission,photoIds)=>{
    if(!item.auto_grade_enabled)return 'not_requested';
    const photos=Array.isArray(photoIds)?photoIds.map(id=>({id})):await query(
      `SELECT id FROM ${source==='parent'?'parent_homework_photos':'parent_homework_teacher_photos'} WHERE submission_id=$1 ORDER BY position,created_at`,[submission.id]);
    if(!photos.length)return 'failed';

    const classHomeworkId=uuid(),folder=path.join(dataDir,'class-images',item.class_id);
    await fs.mkdir(folder,{recursive:true,mode:0o700});
    const pages=[];
    try{
      for(const photo of photos){
        const pageId=uuid(),file=path.join(folder,pageId+'.jpg');
        const original=await fs.readFile(path.join(root,item.organization_id,studentId,photo.id));
        const processed=await sharp(original,{limitInputPixels:50e6}).rotate()
          .resize({width:2000,height:2000,fit:'inside',withoutEnlargement:true}).jpeg({quality:88,mozjpeg:true}).toBuffer();
        const meta=await sharp(processed).metadata();
        await fs.writeFile(file,processed,{mode:0o600,flag:'wx'});
        pages.push({id:pageId,file,width:meta.width,height:meta.height});
      }
      const client=await db.connect();let existing;
      try{await client.query('BEGIN');await setClass(client,item.class_id);
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`collection-grade:${item.id}:${studentId}:${source}:${submission.id}:${submission.revision}`]);
        existing=(await client.query(`SELECT status FROM parent_homework_grading_runs
          WHERE homework_id=$1 AND student_id=$2 AND source=$3 AND source_submission_id=$4 AND source_revision=$5`,
          [item.id,studentId,source,submission.id,submission.revision])).rows[0];
        if(!existing){
          await client.query(`INSERT INTO workspace.homeworks
            (id,title,subject,grade_level,task_type,assignment_prompt,rubric,created_by)
            VALUES($1,$2,'语文',NULL,$3,$4,$5,$6)`,
            [classHomeworkId,item.title,item.grading_content_type==='composition'?'作文':'other',item.instructions,item.rubric||'',item.teacher_id]);
          for(const page of pages){
            await client.query(`INSERT INTO workspace.pages(id,homework_id,image_file,width,height,status)
              VALUES($1,$2,$3,$4,$5,'processing')`,[page.id,classHomeworkId,page.file,page.width,page.height]);
            await client.query(`INSERT INTO workspace.grading_jobs(id,page_id,status) VALUES($1,$2,'queued')`,[uuid(),page.id]);
          }
          await client.query(`INSERT INTO parent_homework_grading_runs
            (id,homework_id,student_id,source,source_submission_id,source_revision,class_homework_id)
            VALUES($1,$2,$3,$4,$5,$6,$7)`,
            [uuid(),item.id,studentId,source,submission.id,submission.revision,classHomeworkId]);
          await recordEvent(client,item.id,studentId,null,'grading_queued',{source,sourceRevision:submission.revision,pageCount:pages.length});
        }
        await client.query('COMMIT');
      }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
      if(existing){for(const page of pages)await fs.unlink(page.file).catch(()=>{});return existing.status;}
      return 'queued';
    }catch(e){for(const page of pages)await fs.unlink(page.file).catch(()=>{});throw e;}
  };
  const queueGradingSafely=async(item,studentId,source,submission,photoIds)=>{
    try{return await queueGrading(item,studentId,source,submission,photoIds);}
    catch(e){
      console.error(JSON.stringify({event:'collection_grading_queue_failed',homeworkId:item.id,studentId,source,error:e.message}));
      await query(`INSERT INTO parent_homework_grading_runs
        (id,homework_id,student_id,source,source_submission_id,source_revision,class_homework_id,status,error_message)
        VALUES($1,$2,$3,$4,$5,$6,$7,'failed','批改队列准备失败')
        ON CONFLICT(homework_id,student_id,source,source_submission_id,source_revision) DO NOTHING`,
        [uuid(),item.id,studentId,source,submission.id,submission.revision,uuid()]).catch(()=>{});
      return 'failed';
    }
  };

  app.get('/api/v1/parent/catalog',safe(async(_req,res)=>res.status(410).json({error:'学生名册不对外公开，请填写学校和学生资料'})));
  app.get('/api/v1/parent/catalog/classes/:id/students',safe(async(_req,res)=>res.status(410).json({error:'学生名册不对外公开，请填写学校和学生资料'})));
  app.get('/api/v1/parent/catalog/schools',safe(async(req,res)=>{
    limitAttempts(catalogRate,req,30);
    const schools=await query(`SELECT DISTINCT o.name AS name FROM organizations o
      WHERE o.kind='school' AND o.status='active'
      ORDER BY o.name`);
    res.json({schools:schools.map(item=>item.name)});
  }));
  app.get('/api/v1/parent/catalog/classes',safe(async(req,res)=>{
    limitAttempts(catalogRate,req,30);
    const schoolName=String(req.query.schoolName||'').trim();
    if(!schoolName||schoolName.length>80)error('请填写学校全名');
    const classes=await query(`SELECT c.id,g.name AS grade_name,c.name
      FROM organizations o JOIN organization_grades g ON g.organization_id=o.id
      JOIN organization_classes c ON c.organization_id=o.id AND c.grade_id=g.id
      WHERE o.name=$1 AND o.status='active' AND o.parent_homework_upload_approved=true
      ORDER BY g.name,c.name LIMIT 500`,[schoolName]);
    res.json({classes:classes.sort(classOrder)});
  }));
  app.post('/api/v1/parent/catalog/match-student',safe(async(req,res)=>{
    limitAttempts(rate,req,10);
    if(!requestOrigin(req))error('请求来源无效',403);
    const fields=['schoolName','gradeName','className','studentName','studentNumber','homeroomTeacherName'];
    const values=fields.map(key=>String(req.body?.[key]||'').trim());
    if(values.some((value,index)=>!value||value.length>(index===4?40:80))||!/^[0-9]{1,40}$/.test(values[4]))
      error('请完整填写学校、班级、学生及班主任全名');
    values[4]=values[4].replace(/^0+(?=\d)/,'');
    const matches=await query(`SELECT s.id,s.display_name,s.student_number
      FROM organizations o JOIN organization_grades g ON g.organization_id=o.id
      JOIN organization_classes c ON c.organization_id=o.id AND c.grade_id=g.id
      JOIN organization_users s ON s.organization_id=o.id AND s.class_id=c.id AND s.role='student'
      JOIN organization_teacher_classes tc ON tc.organization_id=o.id AND tc.class_id=c.id AND tc.is_homeroom=true
      JOIN organization_users t ON t.organization_id=o.id AND t.id=tc.teacher_id AND t.role='teacher'
      WHERE o.name=$1 AND o.status='active' AND o.parent_homework_upload_approved=true
        AND g.name=$2 AND c.name=$3 AND s.display_name=$4 AND s.student_number::text=$5
        AND (s.status='active' OR (s.status='disabled' AND s.account_id IS NULL AND s.password_hash='unprovisioned'))
        AND t.display_name=$6 AND t.status='active' LIMIT 2`,values);
    if(matches.length!==1)error('资料未匹配，请核对班级、学生及班主任全名',404);
    res.json({student:{name:matches[0].display_name,number:matches[0].student_number}});
  }));
  app.post('/api/v1/parent/bind',safe(async(req,res)=>{
    limitAttempts(rate,req,10);
    if(!requestOrigin(req))error('请求来源无效',403);
    if(req.body?.guardianConsent!==true)error('请确认家长知情同意');
    const guardianRelation=relationFrom(req.body?.guardianRelation);
    const fields=['schoolName','gradeName','className','studentName','studentNumber','homeroomTeacherName'];
    const values=fields.map(key=>String(req.body?.[key]||'').trim());
    if(values.some((value,index)=>!value||value.length>(index===4?40:80))||!/^[0-9]{1,40}$/.test(values[4]))
      error('请完整填写学校、班级、学生及班主任全名');
    const [schoolName,gradeName,className,studentName,rawNumber,homeroomTeacherName]=values;
    const studentNumber=rawNumber.replace(/^0+(?=\d)/,'');
    const token=crypto.randomBytes(32).toString('hex');
    const client=await db.connect();let record;
    try{await client.query('BEGIN');
      const matches=(await client.query(`SELECT s.id,s.organization_id,s.class_id,s.display_name,s.student_number
        FROM organizations o JOIN organization_grades g ON g.organization_id=o.id
        JOIN organization_classes c ON c.organization_id=o.id AND c.grade_id=g.id
        JOIN organization_users s ON s.organization_id=o.id AND s.class_id=c.id AND s.role='student'
        JOIN organization_teacher_classes tc ON tc.organization_id=o.id AND tc.class_id=c.id AND tc.is_homeroom=true
        JOIN organization_users t ON t.organization_id=o.id AND t.id=tc.teacher_id AND t.role='teacher'
        WHERE o.name=$1 AND o.status='active' AND o.parent_homework_upload_approved=true
          AND g.name=$2 AND c.name=$3 AND s.display_name=$4 AND s.student_number::text=$5
          AND (s.status='active' OR (s.status='disabled' AND s.account_id IS NULL AND s.password_hash='unprovisioned'))
          AND t.display_name=$6 AND t.status='active' LIMIT 2`,
        [schoolName,gradeName,className,studentName,studentNumber,homeroomTeacherName])).rows;
      record=matches.length===1?matches[0]:null;
      if(!record)error('资料未匹配，请核对学校、班级、学生及班主任全名',404);
      await client.query(`INSERT INTO parent_devices(token_hash,organization_id,student_id,login_ip,verified_at,guardian_consent_at,binding_method,guardian_relation)
        VALUES($1,$2,$3,$4,now(),now(),'roster_homeroom_match',$5)`,[hash(token),record.organization_id,record.id,clientIp(req),guardianRelation]);
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.json({token,guardianRelation,student:{name:record.display_name,number:record.student_number,classId:record.class_id}});
  }));
  app.post('/api/v1/parent/manage/classes/:classId/students/:studentId/bind-code',safe(async(_req,res)=>
    res.status(410).json({error:'已停用绑定码，请家长直接填写学校和学生资料'})));
  app.get('/api/v1/parent/session',safe(async(req,res)=>{
    const user=await parent(req);
    res.json({guardianRelation:user.guardian_relation,student:{name:user.display_name,number:user.student_number,classId:user.class_id,className:user.class_name,gradeName:user.grade_name,schoolName:user.school_name}});
  }));
  app.patch('/api/v1/parent/session/relation',safe(async(req,res)=>{
    if(!requestOrigin(req))error('请求来源无效',403);
    const user=await parent(req),guardianRelation=relationFrom(req.body?.guardianRelation);
    await query('UPDATE parent_devices SET guardian_relation=$2 WHERE token_hash=$1 AND revoked_at IS NULL',
      [user.token_hash,guardianRelation]);
    res.json({guardianRelation});
  }));
  app.post('/api/v1/parent/logout',safe(async(req,res)=>{const user=await parent(req);await query('UPDATE parent_devices SET revoked_at=now() WHERE token_hash=$1',[user.token_hash]);res.json({ok:true});}));
  app.get('/api/v1/parent/homeworks',safe(async(req,res)=>{
    const user=await parent(req);
    const day=req.query.day===undefined?null:String(req.query.day);
    if(day!==null&&(!/^\d{4}-\d{2}-\d{2}$/.test(day)||Number.isNaN(Date.parse(day))||
      new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day))error('作业日期无效');
    const page=Number(req.query.page||1);
    if(!Number.isInteger(page)||page<1||page>1000)error('页码无效');
    const status=String(req.query.status||'all');
    if(!['all','pending'].includes(status))error('筛选状态无效');
    const pageSize=20;
    const loaded=await query(`SELECT h.id,h.title,h.instructions,h.mode,h.subject_code,ps.name AS subject_name,
      author.display_name AS teacher_name,h.status,h.status AS homework_status,h.due_at,h.created_at,
      h.assigned_on,(h.parent_upload_enabled AND o.parent_homework_upload_approved) AS parent_upload_enabled,
      t.exempt_at,r.paper_received_at,r.effective_source,r.conflict,
      r.effective_submitted_at,
      s.id AS submission_id,s.status AS submission_status,s.submitted_at,
      (SELECT count(*)::int FROM parent_homework_photos p WHERE p.submission_id=s.id) AS photo_count,
      CASE WHEN s.status='draft' THEN 1 ELSE 0 END AS draft_count
      FROM parent_homeworks h JOIN organizations o ON o.id=h.organization_id
      JOIN platform_subjects ps ON ps.code=h.subject_code
      JOIN organization_users author ON author.id=h.teacher_id AND author.organization_id=h.organization_id
      JOIN parent_homework_targets t ON t.homework_id=h.id AND t.student_id=$2
      LEFT JOIN parent_homework_receipts r ON r.homework_id=h.id AND r.student_id=t.student_id
      LEFT JOIN parent_homework_submissions s ON s.homework_id=h.id AND s.student_id=t.student_id AND s.device_hash=$4
      WHERE h.organization_id=$1 AND h.class_id=$3 AND h.mode='photo' AND ($5::date IS NULL OR h.assigned_on=$5::date)
        AND ($8::boolean=false OR (t.exempt_at IS NULL AND r.effective_source IS NULL AND r.paper_received_at IS NULL))
      ORDER BY h.assigned_on DESC,h.created_at DESC,h.id DESC LIMIT $6 OFFSET $7`,
      [user.organization_id,user.student_id,user.class_id,user.token_hash,day,pageSize+1,(page-1)*pageSize,status==='pending']);
    const rows=loaded.slice(0,pageSize);
    for(const row of rows)row.collection_status=collectionStatus(row);
    res.json({homeworks:rows,page,hasMore:loaded.length>pageSize});
  }));
  app.get('/api/v1/parent/homeworks/:id',safe(async(req,res)=>{
    const user=await parent(req),item=await homework(req.params.id,user);
    await isTarget(item.id,user.student_id);
    const submission=(await query('SELECT id,status,submitted_at FROM parent_homework_submissions WHERE homework_id=$1 AND student_id=$2 AND device_hash=$3',[item.id,user.student_id,user.token_hash]))[0]||null;
    const photos=submission?await query('SELECT id,position,created_at FROM parent_homework_photos WHERE submission_id=$1 ORDER BY position,created_at',[submission.id]):[];
    const receipt=(await query(`SELECT paper_received_at,effective_source,effective_submitted_at,conflict
      FROM parent_homework_receipts WHERE homework_id=$1 AND student_id=$2`,[item.id,user.student_id]))[0]||null;
    res.json({homework:item,submission,photos,collectionStatus:collectionStatus({...receipt,draft_count:submission?.status==='draft'?1:0,due_at:item.due_at,homework_status:item.status})});
  }));
  app.post('/api/v1/parent/homeworks/:id/photos',safe(async(req,res)=>{
    const user=await parent(req),item=await homework(req.params.id,user);editable(item);
    await isTarget(item.id,user.student_id);
    await parentChannel(item);
    await new Promise((resolve,reject)=>upload(req,res,e=>e?reject(Object.assign(e,{status:422})):resolve()));
    if(!req.file?.buffer)error('请选择照片');
    const bytes=req.file.buffer;
    const metadata=await sharp(bytes,{limitInputPixels:50e6}).metadata().catch(()=>null);
    if(!metadata||!['jpeg','png','webp'].includes(metadata.format)||!metadata.width||!metadata.height)error('请选择 JPEG、PNG 或 WebP 照片');
    const mime={jpeg:'image/jpeg',png:'image/png',webp:'image/webp'}[metadata.format],id=uuid();
    const folder=path.join(root,user.organization_id,user.student_id);await fs.mkdir(folder,{recursive:true,mode:0o700});
    const imagePath=path.join(folder,id);await fs.writeFile(imagePath,bytes,{flag:'wx',mode:0o600});
    const client=await db.connect();
    try{await client.query('BEGIN');
      const submission=(await client.query(`INSERT INTO parent_homework_submissions(id,organization_id,homework_id,student_id,device_hash,revision)
        VALUES($1,$2,$3,$4,$5,1) ON CONFLICT(homework_id,student_id,device_hash) DO UPDATE
        SET status='draft',submitted_at=NULL,revision=parent_homework_submissions.revision+1,updated_at=now()
        WHERE parent_homework_submissions.status='draft' RETURNING id,revision`,
        [uuid(),user.organization_id,item.id,user.student_id,user.token_hash])).rows[0];
      if(!submission)error('请先删除已提交作业，再上传照片',409);
      const count=Number((await client.query('SELECT count(*) AS n FROM parent_homework_photos WHERE submission_id=$1',[submission.id])).rows[0]?.n||0);
      if(count>=100)error('每份作业最多上传 100 张照片');
      await client.query('INSERT INTO parent_homework_photos(id,submission_id,mime_type,byte_size,position,content_sha256) VALUES($1,$2,$3,$4,$5,$6)',[id,submission.id,mime,bytes.length,count+1,hash(bytes)]);
      await recordEvent(client,item.id,user.student_id,null,'parent_photo_added',{photoId:id,revision:submission.revision});
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});await fs.unlink(imagePath).catch(()=>{});throw e;}finally{client.release();}
    res.status(201).json({id,uploaded:true});
  }));
  app.get('/api/v1/parent/photos/:id',safe(async(req,res)=>{
    const user=await parent(req);if(!validUuid(req.params.id))error('照片不存在',404);
    const photo=(await query(`SELECT p.mime_type,p.id FROM parent_homework_photos p
      JOIN parent_homework_submissions s ON s.id=p.submission_id JOIN parent_homeworks h ON h.id=s.homework_id
      WHERE p.id=$1 AND s.student_id=$2 AND s.organization_id=$3 AND h.class_id=$4 AND s.device_hash=$5`,[req.params.id,user.student_id,user.organization_id,user.class_id,user.token_hash]))[0];
    if(!photo)error('照片不存在',404);
    res.type(photo.mime_type).send(await fs.readFile(path.join(root,user.organization_id,user.student_id,photo.id)));
  }));
  app.delete('/api/v1/parent/photos/:id',safe(async(req,res)=>{
    const user=await parent(req);if(!validUuid(req.params.id))error('照片不存在',404);
    const approval=await query('SELECT parent_homework_upload_approved FROM organizations WHERE id=$1',[user.organization_id]);
    if(!approval[0]?.parent_homework_upload_approved)error('学校已关闭家长拍照渠道',403);
    const client=await db.connect();let rows;
    try{await client.query('BEGIN');
    rows=(await client.query(`DELETE FROM parent_homework_photos p USING parent_homework_submissions s,parent_homeworks h
      WHERE p.id=$1 AND p.submission_id=s.id AND s.homework_id=h.id AND s.student_id=$2 AND s.organization_id=$3 AND h.class_id=$4 AND s.device_hash=$5 AND s.status='draft'
        AND h.mode='photo' AND h.parent_upload_enabled=true AND h.status='published' AND (h.due_at IS NULL OR h.due_at>now())
        RETURNING p.id,p.mime_type,p.byte_size,p.content_sha256,s.id AS submission_id,s.homework_id`,
      [req.params.id,user.student_id,user.organization_id,user.class_id,user.token_hash])).rows;
    if(!rows.length)error('照片不存在或作业已截止',404);
    await client.query(`INSERT INTO parent_homework_archived_photos
      (id,homework_id,student_id,organization_id,source,mime_type,byte_size,content_sha256)
      VALUES($1,$2,$3,$4,'parent',$5,$6,$7)`,
      [rows[0].id,rows[0].homework_id,user.student_id,user.organization_id,rows[0].mime_type,rows[0].byte_size,rows[0].content_sha256]);
    await client.query(`UPDATE parent_homework_submissions SET status='draft',submitted_at=NULL,revision=revision+1,updated_at=now() WHERE id=$1`,[rows[0].submission_id]);
    await recordEvent(client,rows[0].homework_id,user.student_id,null,'parent_photo_removed',{photoId:req.params.id});
    await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.json({ok:true});
  }));
  app.delete('/api/v1/parent/homeworks/:id/submission',safe(async(req,res)=>{
    const user=await parent(req),item=await homework(req.params.id,user);editable(item);
    await isTarget(item.id,user.student_id);
    await parentChannel(item);
    const client=await db.connect();
    try{await client.query('BEGIN');
      const submission=(await client.query(`SELECT id,revision FROM parent_homework_submissions
        WHERE homework_id=$1 AND student_id=$2 AND device_hash=$3 AND status='submitted' FOR UPDATE`,
        [item.id,user.student_id,user.token_hash])).rows[0];
      if(!submission)error('当前设备没有可删除的已提交作业',409);
      const receipt=(await client.query(`SELECT * FROM parent_homework_receipts
        WHERE homework_id=$1 AND student_id=$2 FOR UPDATE`,[item.id,user.student_id])).rows[0];
      const photos=(await client.query(`DELETE FROM parent_homework_photos WHERE submission_id=$1
        RETURNING id,mime_type,byte_size,content_sha256`,[submission.id])).rows;
      for(const photo of photos){
        await client.query(`INSERT INTO parent_homework_archived_photos
          (id,homework_id,student_id,organization_id,source,mime_type,byte_size,content_sha256)
          VALUES($1,$2,$3,$4,'parent',$5,$6,$7) ON CONFLICT(id) DO NOTHING`,
        [photo.id,item.id,user.student_id,user.organization_id,photo.mime_type,photo.byte_size,photo.content_sha256]);
      }
      await client.query(`UPDATE parent_homework_submissions
        SET status='draft',submitted_at=NULL,revision=revision+1,updated_at=now() WHERE id=$1`,[submission.id]);
      if(receipt){
        const parents=(await client.query(`SELECT s.id,s.revision,s.submitted_at,
          jsonb_agg(p.id ORDER BY p.position,p.created_at) AS photo_ids
          FROM parent_homework_submissions s JOIN parent_homework_photos p ON p.submission_id=s.id
          WHERE s.homework_id=$1 AND s.student_id=$2 AND s.status='submitted'
          GROUP BY s.id ORDER BY s.submitted_at DESC NULLS LAST,s.id`,[item.id,user.student_id])).rows;
        const teacher=(await client.query(`SELECT s.id,s.revision,s.submitted_at,
          jsonb_agg(p.id ORDER BY p.position,p.created_at) AS photo_ids
          FROM parent_homework_teacher_submissions s JOIN parent_homework_teacher_photos p ON p.submission_id=s.id
          WHERE s.homework_id=$1 AND s.student_id=$2 AND s.status='submitted'
          GROUP BY s.id LIMIT 1`,[item.id,user.student_id])).rows[0];
        const preserveEffective=receipt.effective_source&&
          !(receipt.effective_source==='parent'&&receipt.parent_submission_id===submission.id);
        const effective=preserveEffective ? {source:receipt.effective_source,entry:{
          photo_ids:receipt.effective_photo_ids,revision:receipt.effective_revision,
          submitted_at:receipt.effective_submitted_at}}
          : parents.length ? {source:'parent',entry:parents[0]}
          : teacher ? {source:'teacher',entry:teacher} : null;
        await client.query(`UPDATE parent_homework_receipts SET parent_submission_id=$3,
          teacher_submission_id=$4,effective_source=$5,effective_photo_ids=$6::jsonb,
          effective_revision=$7,effective_submitted_at=$8,conflict=$9,updated_at=now()
          WHERE homework_id=$1 AND student_id=$2`,
          [item.id,user.student_id,receipt.parent_submission_id===submission.id
            ? parents[0]?.id||null : receipt.parent_submission_id||parents[0]?.id||null,
            receipt.teacher_submission_id||teacher?.id||null,effective?.source||null,
            JSON.stringify(effective?.entry.photo_ids||[]),effective?.entry.revision||null,
            effective?.entry.submitted_at||null,parents.length+(teacher||receipt.effective_source==='teacher'?1:0)>1]);
      }
      await recordEvent(client,item.id,user.student_id,null,'parent_submission_withdrawn',
        {submissionId:submission.id,revision:submission.revision+1,photoCount:photos.length});
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.json({ok:true});
  }));
  app.post('/api/v1/parent/homeworks/:id/submit',safe(async(req,res)=>{
    const user=await parent(req),item=await homework(req.params.id,user);editable(item);
    await isTarget(item.id,user.student_id);
    await parentChannel(item);
    const client=await db.connect();let submitted,ids;
    try{await client.query('BEGIN');
      submitted=(await client.query(`UPDATE parent_homework_submissions s
        SET status='submitted',submitted_at=COALESCE(s.submitted_at,now()),updated_at=now()
        WHERE s.homework_id=$1 AND s.student_id=$2 AND s.device_hash=$3
          AND EXISTS (SELECT 1 FROM parent_homework_photos p WHERE p.submission_id=s.id)
        RETURNING s.id,s.submitted_at,s.revision`,[item.id,user.student_id,user.token_hash])).rows[0];
      if(!submitted)error('请先上传至少一张照片');
      ids=(await client.query('SELECT id FROM parent_homework_photos WHERE submission_id=$1 ORDER BY position,created_at',[submitted.id])).rows.map(row=>row.id);
      await client.query(`INSERT INTO parent_homework_receipts
        (homework_id,student_id,organization_id,parent_submission_id,effective_source,effective_photo_ids,effective_revision,effective_submitted_at)
        VALUES($1,$2,$3,$4,'parent',$5::jsonb,$6,$7) ON CONFLICT(homework_id,student_id) DO UPDATE SET
        conflict=parent_homework_receipts.conflict OR (parent_homework_receipts.effective_source IS NOT NULL AND
          (parent_homework_receipts.effective_source<>'parent' OR parent_homework_receipts.parent_submission_id IS DISTINCT FROM excluded.parent_submission_id)),
        parent_submission_id=COALESCE(parent_homework_receipts.parent_submission_id,excluded.parent_submission_id),
        effective_source=COALESCE(parent_homework_receipts.effective_source,'parent'),
        effective_photo_ids=CASE WHEN parent_homework_receipts.effective_source IS NULL OR
          (parent_homework_receipts.effective_source='parent' AND parent_homework_receipts.parent_submission_id=excluded.parent_submission_id)
          THEN excluded.effective_photo_ids ELSE parent_homework_receipts.effective_photo_ids END,
        effective_revision=CASE WHEN parent_homework_receipts.effective_source IS NULL OR
          (parent_homework_receipts.effective_source='parent' AND parent_homework_receipts.parent_submission_id=excluded.parent_submission_id)
          THEN excluded.effective_revision ELSE parent_homework_receipts.effective_revision END,
        effective_submitted_at=CASE WHEN parent_homework_receipts.effective_source IS NULL OR
          (parent_homework_receipts.effective_source='parent' AND parent_homework_receipts.parent_submission_id=excluded.parent_submission_id)
          THEN excluded.effective_submitted_at ELSE parent_homework_receipts.effective_submitted_at END,
        updated_at=now()`,
        [item.id,user.student_id,user.organization_id,submitted.id,JSON.stringify(ids),submitted.revision,submitted.submitted_at]);
      await recordEvent(client,item.id,user.student_id,null,'parent_submitted',{submissionId:submitted.id,revision:submitted.revision,photoIds:ids});
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    const gradingStatus=await queueGradingSafely(item,user.student_id,'parent',submitted,ids);
    res.json({ok:true,submittedAt:submitted.submitted_at,gradingStatus});
  }));
  app.post('/api/v1/parent/manage/homeworks',safe(async(req,res)=>{
    const account=await staff(req,['teacher']);
    const classId=String(req.body?.classId||''),subject=String(req.body?.subject||''),title=String(req.body?.title||'').trim(),instructions=String(req.body?.instructions||'').trim();
    if(!validUuid(classId)||!title||title.length>120||instructions.length>3000)error('请填写班级和作业标题');
    const selectedIds=req.body?.targetStudentIds;
    if(selectedIds!==undefined&&(!Array.isArray(selectedIds)||selectedIds.length<1||selectedIds.length>5000
      ||selectedIds.some(id=>typeof id!=='string'||!validUuid(id))||new Set(selectedIds).size!==selectedIds.length))
      error('请选择 1 至 5000 名不同的目标学生');
    if(!account.teacher_subjects?.includes(subject)||subject!=='chinese')error('当前科目尚未开放',403);
    const owns=await query(`SELECT g.name AS grade_name FROM organization_teacher_classes tc
      JOIN organization_classes c ON c.id=tc.class_id AND c.organization_id=tc.organization_id
      JOIN organization_grades g ON g.id=c.grade_id AND g.organization_id=c.organization_id
      WHERE tc.organization_id=$1 AND tc.teacher_id=$2 AND tc.class_id=$3`,[account.organization_id,account.user_id,classId]);
    if(!owns.length)error('只能给本人负责班级布置作业',403);
    const due=req.body?.dueAt?new Date(req.body.dueAt):null;
    if(due&&(!Number.isFinite(due.getTime())||due<=new Date()))error('截止时间须晚于当前时间');
    const assignedOn=String(req.body?.assignedOn||new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()));
    if(!/^\d{4}-\d{2}-\d{2}$/.test(assignedOn)||Number.isNaN(Date.parse(assignedOn)))error('作业日期无效');
    const taskType=String(req.body?.taskType||'written_school');
    if(!['written_school','written_home','practical'].includes(taskType))error('作业类型无效');
    if(taskType==='written_home'&&[1,2].includes(gradeNumberOfName(owns[0].grade_name)))error('一、二年级不能布置书面家庭作业',422);
    const minutes=Number(req.body?.estimatedMinutes??0);
    if(!Number.isInteger(minutes)||minutes<0||minutes>180)error('预计完成时间须为 0—180 分钟');
    const rubric=String(req.body?.rubric||'').trim();
    if(rubric.length>4000)error('评分依据不能超过 4000 字');
    const parentUpload=req.body?.parentUploadEnabled===true;
    if(parentUpload){
      const approved=await query('SELECT parent_homework_upload_approved FROM organizations WHERE id=$1',[account.organization_id]);
      if(!approved[0]?.parent_homework_upload_approved)error('学校当前已关闭家长自愿拍照渠道',403);
    }
    const autoGrade=req.body?.autoGradeEnabled===true;
    const gradingContentType=String(req.body?.gradingContentType||'other');
    if(!['other','composition'].includes(gradingContentType))error('批改内容类型无效');
    const client=await db.connect();let row;
    try{await client.query('BEGIN');
      const stillOwns=await client.query(`SELECT 1 FROM organization_teacher_classes
        WHERE organization_id=$1 AND teacher_id=$2 AND class_id=$3 FOR SHARE`,
        [account.organization_id,account.user_id,classId]);
      if(!stillOwns.rowCount)error('班级任教关系已变化，请刷新后重试',409);
      const roster=(await client.query(`SELECT id FROM organization_users
        WHERE organization_id=$1 AND class_id=$2 AND role='student' FOR SHARE`,
        [account.organization_id,classId])).rows;
      const rosterIds=new Set(roster.map(student=>student.id));
      if(!rosterIds.size)error('班级名册为空，无法发布作业');
      if(selectedIds?.some(id=>!rosterIds.has(id)))error('所选学生已不在当前班级名册中，请刷新后重试',409);
      const targetIds=selectedIds||[...rosterIds];
      row=(await client.query(`INSERT INTO parent_homeworks
        (id,organization_id,class_id,teacher_id,subject_code,title,instructions,mode,due_at,assigned_on,estimated_minutes,task_type,rubric,parent_upload_enabled,auto_grade_enabled,grading_content_type)
        VALUES($1,$2,$3,$4,$5,$6,$7,'photo',$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
        [uuid(),account.organization_id,classId,account.user_id,subject,title,instructions,due,assignedOn,minutes,taskType,rubric,parentUpload,autoGrade,gradingContentType])).rows[0];
      const targets=await client.query(`INSERT INTO parent_homework_targets(homework_id,student_id,organization_id)
        SELECT $1,u.id,$2 FROM organization_users u
        WHERE u.organization_id=$2 AND u.class_id=$3 AND u.role='student'
          AND u.id=ANY($4::uuid[]) RETURNING student_id`,[row.id,account.organization_id,classId,targetIds]);
      if(targets.rowCount!==targetIds.length)error('目标名册已变化，请刷新后重试',409);
      await recordEvent(client,row.id,null,account.user_id,'homework_published',
        {targetCount:targets.rowCount,targetScope:selectedIds?'selected':'class',assignedOn,taskType});
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.status(201).json({homework:row});
  }));
  app.get('/api/v1/parent/manage/classes/:classId/students',safe(async(req,res)=>{
    const account=await staff(req,['teacher']),classId=req.params.classId;
    if(!validUuid(classId))error('班级不存在',404);
    const owns=await query(`SELECT 1 FROM organization_teacher_classes
      WHERE organization_id=$1 AND teacher_id=$2 AND class_id=$3`,[account.organization_id,account.user_id,classId]);
    if(!owns.length)error('只能查看本人负责班级的学生',403);
    const students=await query(`SELECT id,display_name,student_number FROM organization_users
      WHERE organization_id=$1 AND class_id=$2 AND role='student'
      ORDER BY student_number NULLS LAST,display_name`,[account.organization_id,classId]);
    res.json({students});
  }));
  app.post('/api/v1/parent/manage/homeworks/:id/close',safe(async(req,res)=>{
    const account=await staff(req,['teacher']),item=await teacherHomework(req.params.id,account);
    const client=await db.connect();
    try{await client.query('BEGIN');
      const updated=await client.query(`UPDATE parent_homeworks SET status='closed' WHERE id=$1 AND status='published' RETURNING id`,[item.id]);
      if(!updated.rowCount)error('这份作业已关闭',409);
      await recordEvent(client,item.id,null,account.user_id,'homework_closed');
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.json({ok:true});
  }));
  app.get('/api/v1/parent/manage/homeworks',safe(async(req,res)=>{
    const account=await staff(req,['teacher']);
    const rows=await query(`SELECT h.*,c.name AS class_name,g.name AS grade_name,
      count(t.student_id) FILTER (WHERE t.exempt_at IS NULL)::int AS target_count,
      count(t.student_id) FILTER (WHERE t.exempt_at IS NULL AND r.effective_source IS NOT NULL)::int AS submitted_count,
      count(t.student_id) FILTER (WHERE t.exempt_at IS NULL AND r.effective_source IS NULL AND r.paper_received_at IS NOT NULL)::int AS paper_received_count,
      count(t.student_id) FILTER (WHERE t.exempt_at IS NULL AND r.conflict=true)::int AS conflict_count,
      count(t.student_id) FILTER (WHERE t.exempt_at IS NULL AND r.effective_source IS NULL AND r.paper_received_at IS NULL
        AND (h.status='closed' OR h.due_at<now()))::int AS missing_count
      FROM parent_homeworks h JOIN organization_classes c ON c.id=h.class_id JOIN organization_grades g ON g.id=c.grade_id
      JOIN organization_teacher_classes tc ON tc.class_id=h.class_id AND tc.teacher_id=$2 AND tc.organization_id=h.organization_id
      LEFT JOIN parent_homework_targets t ON t.homework_id=h.id
      LEFT JOIN parent_homework_receipts r ON r.homework_id=h.id AND r.student_id=t.student_id
      WHERE h.organization_id=$1 GROUP BY h.id,c.name,g.name ORDER BY h.assigned_on DESC,h.created_at DESC LIMIT 100`,[account.organization_id,account.user_id]);
    res.json({homeworks:rows});
  }));
  app.get('/api/v1/parent/manage/collection-matrix',safe(async(req,res)=>{
    const account=await staff(req,['teacher']);
    const classId=String(req.query.classId||''),from=req.query.from===undefined?null:String(req.query.from),
      to=req.query.to===undefined?null:String(req.query.to);
    const validDay=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))
      &&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
    if(!validUuid(classId))error('班级不存在',404);
    if((from===null)!==(to===null)||from!==null&&(!validDay(from)||!validDay(to)||from>to))error('日期范围无效');
    if(from!==null&&(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000>400)error('日期范围最长 400 天');
    const page=Number(req.query.page||1);
    if(!Number.isInteger(page)||page<1||page>1000)error('页码无效');
    const status=String(req.query.status||'all');
    if(!['all','pending'].includes(status))error('筛选状态无效');
    const owns=await query(`SELECT 1 FROM organization_teacher_classes
      WHERE organization_id=$1 AND teacher_id=$2 AND class_id=$3`,[account.organization_id,account.user_id,classId]);
    if(!owns.length)error('只能查看本人负责班级的收件记录',403);
    const pageSize=20;
    const loaded=await query(`SELECT h.id,h.class_id,h.title,h.subject_code,ps.name AS subject_name,
      author.display_name AS teacher_name,h.assigned_on,h.due_at,h.status,h.created_at,
      c.name AS class_name,g.name AS grade_name
      FROM parent_homeworks h JOIN organization_classes c ON c.id=h.class_id AND c.organization_id=h.organization_id
      JOIN organization_grades g ON g.id=c.grade_id AND g.organization_id=c.organization_id
      JOIN platform_subjects ps ON ps.code=h.subject_code
      JOIN organization_users author ON author.id=h.teacher_id AND author.organization_id=h.organization_id
      WHERE h.organization_id=$1 AND h.class_id=$2
        AND ($3::date IS NULL OR h.assigned_on BETWEEN $3::date AND $4::date)
        AND ($7::boolean=false OR EXISTS (
          SELECT 1 FROM parent_homework_targets pending_target
          LEFT JOIN parent_homework_receipts pending_receipt ON pending_receipt.homework_id=h.id
            AND pending_receipt.student_id=pending_target.student_id
          WHERE pending_target.homework_id=h.id AND pending_target.exempt_at IS NULL
            AND pending_receipt.effective_source IS NULL AND pending_receipt.paper_received_at IS NULL))
      ORDER BY h.assigned_on DESC,h.created_at DESC,h.id DESC LIMIT $5 OFFSET $6`,
      [account.organization_id,classId,from,to,pageSize+1,(page-1)*pageSize,status==='pending']);
    const homeworks=loaded.slice(0,pageSize),ids=homeworks.map(item=>item.id);
    const entries=ids.length?await query(`SELECT t.homework_id,u.id AS student_id,u.display_name,u.student_number,t.exempt_at,
      r.paper_received_at,r.effective_source,r.effective_submitted_at,r.conflict,
      (SELECT count(*)::int FROM parent_homework_submissions s
        WHERE s.homework_id=t.homework_id AND s.student_id=t.student_id AND s.status='draft') AS draft_count,
      gr.status AS grading_status
      FROM parent_homework_targets t
      JOIN organization_users u ON u.id=t.student_id AND u.organization_id=t.organization_id
      LEFT JOIN parent_homework_receipts r ON r.homework_id=t.homework_id AND r.student_id=t.student_id
      LEFT JOIN LATERAL (SELECT run.status FROM parent_homework_grading_runs run
        WHERE run.homework_id=t.homework_id AND run.student_id=t.student_id
          AND run.source=r.effective_source
          AND run.source_submission_id=CASE WHEN r.effective_source='parent'
            THEN r.parent_submission_id ELSE r.teacher_submission_id END
          AND run.source_revision=r.effective_revision
        ORDER BY run.created_at DESC LIMIT 1) gr ON true
      WHERE t.homework_id=ANY($1::uuid[]) AND t.organization_id=$2
      ORDER BY t.homework_id,u.student_number NULLS LAST,u.display_name`,[ids,account.organization_id]):[];
    const byHomework=new Map(homeworks.map(item=>[item.id,[]]));
    const tasks=new Map(homeworks.map(item=>[item.id,item]));
    for(const entry of entries){
      const task=tasks.get(entry.homework_id);
      if(!task)continue;
      byHomework.get(entry.homework_id).push({student_id:entry.student_id,display_name:entry.display_name,
        student_number:entry.student_number,conflict:!!entry.conflict,grading_status:entry.grading_status,
        status:collectionStatus({...entry,due_at:task.due_at,homework_status:task.status})});
    }
    for(const item of homeworks){
      const students=byHomework.get(item.id);
      item.target_count=students.filter(s=>s.status!=='exempt').length;
      item.submitted_count=students.filter(s=>['submitted','late'].includes(s.status)).length;
      item.paper_received_count=students.filter(s=>s.status==='paper_received').length;
      item.missing_count=students.filter(s=>s.status==='missing').length;
      item.conflict_count=students.filter(s=>s.conflict).length;
    }
    res.json({homeworks,details:homeworks.map(item=>({students:byHomework.get(item.id)})),page,
      hasMore:loaded.length>pageSize});
  }));
  app.get('/api/v1/parent/manage/homeworks/:id/submissions',safe(async(req,res)=>{
    const account=await staff(req,['teacher']),item=await teacherHomework(req.params.id,account);
    const rows=await query(`SELECT u.id AS student_id,u.display_name,u.student_number,t.exempt_at,
      r.paper_received_at,r.effective_source,r.conflict,r.parent_submission_id,r.teacher_submission_id,
      r.effective_submitted_at,
      (SELECT count(*)::int FROM parent_homework_submissions s WHERE s.homework_id=$1 AND s.student_id=u.id AND s.status='draft') AS draft_count,
      COALESCE((SELECT json_agg(json_build_object('id',candidate.id,'submittedAt',candidate.submitted_at,
        'photos',COALESCE((SELECT json_agg(json_build_object('id',cp.id,'position',cp.position,'source','parent') ORDER BY cp.position)
          FROM parent_homework_photos cp WHERE cp.submission_id=candidate.id),'[]'::json)) ORDER BY candidate.submitted_at)
        FROM parent_homework_submissions candidate WHERE candidate.homework_id=$1 AND candidate.student_id=u.id AND candidate.status='submitted'),'[]'::json) AS parent_candidates,
      COALESCE((SELECT json_agg(json_build_object('id',candidate.id,'submittedAt',candidate.submitted_at,
        'photos',COALESCE((SELECT json_agg(json_build_object('id',cp.id,'position',cp.position,'source','teacher') ORDER BY cp.position)
          FROM parent_homework_teacher_photos cp WHERE cp.submission_id=candidate.id),'[]'::json)))
        FROM parent_homework_teacher_submissions candidate WHERE candidate.id=r.teacher_submission_id
          AND candidate.homework_id=$1 AND candidate.student_id=u.id AND candidate.status='submitted'),'[]'::json) AS teacher_candidates,
      COALESCE((SELECT json_agg(json_build_object('id',x.value,'position',x.ordinality,'source',r.effective_source)
        ORDER BY x.ordinality) FROM jsonb_array_elements_text(r.effective_photo_ids) WITH ORDINALITY AS x(value,ordinality)),'[]'::json) AS photos,
      COALESCE((SELECT json_agg(json_build_object('id',tp.id,'position',tp.position) ORDER BY tp.position,tp.created_at)
        FROM parent_homework_teacher_submissions ts JOIN parent_homework_teacher_photos tp ON tp.submission_id=ts.id
        WHERE ts.homework_id=$1 AND ts.student_id=u.id AND ts.status='draft'),'[]'::json) AS teacher_draft_photos,
      (SELECT gr.status FROM parent_homework_grading_runs gr WHERE gr.homework_id=$1 AND gr.student_id=u.id
        AND gr.source=r.effective_source AND gr.source_submission_id=CASE WHEN r.effective_source='parent'
          THEN r.parent_submission_id ELSE r.teacher_submission_id END AND gr.source_revision=r.effective_revision
        ORDER BY gr.created_at DESC LIMIT 1) AS grading_status
      FROM parent_homework_targets t JOIN organization_users u ON u.id=t.student_id AND u.organization_id=t.organization_id
      LEFT JOIN parent_homework_receipts r ON r.homework_id=t.homework_id AND r.student_id=t.student_id
      WHERE t.homework_id=$1 ORDER BY u.student_number NULLS LAST,u.display_name`,[item.id]);
    for(const row of rows)row.status=collectionStatus({...row,due_at:item.due_at,homework_status:item.status});
    res.json({homework:item,students:rows,summary:collectionSummary(rows.map(row=>({...row,due_at:item.due_at,homework_status:item.status})))});
  }));
  app.post('/api/v1/parent/manage/homeworks/:id/students/:studentId/paper',safe(async(req,res)=>{
    const account=await staff(req,['teacher']),item=await teacherHomework(req.params.id,account);
    await isTarget(item.id,req.params.studentId);
    if(typeof req.body?.received!=='boolean')error('请选择是否已收到纸本');
    const client=await db.connect();
    try{await client.query('BEGIN');
      await client.query(`INSERT INTO parent_homework_receipts(homework_id,student_id,organization_id,paper_received_at)
        VALUES($1,$2,$3,CASE WHEN $4::boolean THEN now() ELSE NULL END)
        ON CONFLICT(homework_id,student_id) DO UPDATE SET paper_received_at=CASE WHEN $4::boolean THEN
          COALESCE(parent_homework_receipts.paper_received_at,now()) ELSE NULL END,updated_at=now()`,
        [item.id,req.params.studentId,account.organization_id,req.body.received]);
      await recordEvent(client,item.id,req.params.studentId,account.user_id,req.body.received?'paper_received':'paper_receipt_reversed');
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.json({ok:true});
  }));
  app.post('/api/v1/parent/manage/homeworks/:id/students/:studentId/exempt',safe(async(req,res)=>{
    const account=await staff(req,['teacher']),item=await teacherHomework(req.params.id,account);
    if(!validUuid(req.params.studentId))error('学生不存在',404);
    const exempt=req.body?.exempt===true,reason=String(req.body?.reason||'').trim();
    if(exempt&&(!reason||reason.length>200))error('请填写 200 字以内的免交原因');
    const client=await db.connect();let updated;
    try{await client.query('BEGIN');
      updated=(await client.query(`UPDATE parent_homework_targets SET exempt_at=CASE WHEN $3::boolean THEN now() ELSE NULL END,
        exempt_reason=CASE WHEN $3::boolean THEN $4 ELSE NULL END WHERE homework_id=$1 AND student_id=$2 RETURNING student_id`,
        [item.id,req.params.studentId,exempt,reason])).rowCount;
      if(!updated)error('学生不在这份作业的目标名册中',404);
      await recordEvent(client,item.id,req.params.studentId,account.user_id,exempt?'student_exempted':'exemption_removed',{reason:exempt?reason:null});
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.json({ok:true});
  }));
  app.post('/api/v1/parent/manage/homeworks/:id/students/:studentId/photos',safe(async(req,res)=>{
    const account=await staff(req,['teacher']),item=await teacherHomework(req.params.id,account);
    await isTarget(item.id,req.params.studentId);
    if(item.status!=='published'||item.mode!=='photo')error('此作业不可拍照',409);
    if(req.get('x-wswy-transfer')){
      req.teacherId=account.user_id;
      req.ossClass=item.class_id;
      req.ossParent=true;
      if(uploadAdmission&&!uploadAdmission.acquire(req,res,req.teacherId))return;
      if(await directUpload(req,res,db,root))return;
    }
    await new Promise((resolve,reject)=>upload(req,res,e=>e?reject(Object.assign(e,{status:422})):resolve()));
    if(!req.file?.buffer)error('请选择照片');
    const bytes=req.file.buffer,metadata=await sharp(bytes,{limitInputPixels:50e6}).metadata().catch(()=>null);
    if(!metadata||!['jpeg','png','webp'].includes(metadata.format)||!metadata.width||!metadata.height)error('请选择 JPEG、PNG 或 WebP 照片');
    const mime={jpeg:'image/jpeg',png:'image/png',webp:'image/webp'}[metadata.format],id=uuid();
    const folder=path.join(root,account.organization_id,req.params.studentId);await fs.mkdir(folder,{recursive:true,mode:0o700});
    const imagePath=path.join(folder,id);await fs.writeFile(imagePath,bytes,{flag:'wx',mode:0o600});
    const client=await db.connect();
    try{await client.query('BEGIN');
      const submission=(await client.query(`INSERT INTO parent_homework_teacher_submissions
        (id,homework_id,student_id,organization_id,teacher_id,revision)
        VALUES($1,$2,$3,$4,$5,1) ON CONFLICT(homework_id,student_id) DO UPDATE SET
        status='draft',submitted_at=NULL,revision=parent_homework_teacher_submissions.revision+1,updated_at=now()
        RETURNING id,revision`,[uuid(),item.id,req.params.studentId,account.organization_id,account.user_id])).rows[0];
      const count=Number((await client.query('SELECT count(*) AS n FROM parent_homework_teacher_photos WHERE submission_id=$1',[submission.id])).rows[0]?.n||0);
      if(count>=100)error('每份作业最多上传 100 张照片');
      await client.query('INSERT INTO parent_homework_teacher_photos(id,submission_id,mime_type,byte_size,position,content_sha256) VALUES($1,$2,$3,$4,$5,$6)',
        [id,submission.id,mime,bytes.length,count+1,hash(bytes)]);
      await recordEvent(client,item.id,req.params.studentId,account.user_id,'teacher_photo_added',{photoId:id,revision:submission.revision});
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});await fs.unlink(imagePath).catch(()=>{});throw e;}finally{client.release();}
    res.status(201).json({id,uploaded:true});
  }));
  app.post('/api/v1/parent/manage/homeworks/:id/students/:studentId/submit',safe(async(req,res)=>{
    const account=await staff(req,['teacher']),item=await teacherHomework(req.params.id,account);
    await isTarget(item.id,req.params.studentId);
    if(item.status!=='published')error('这份作业已关闭',409);
    const client=await db.connect();let submitted,ids;
    try{await client.query('BEGIN');
      submitted=(await client.query(`UPDATE parent_homework_teacher_submissions s
        SET status='submitted',submitted_at=COALESCE(s.submitted_at,now()),updated_at=now()
        WHERE s.homework_id=$1 AND s.student_id=$2 AND EXISTS
          (SELECT 1 FROM parent_homework_teacher_photos p WHERE p.submission_id=s.id)
        RETURNING s.id,s.submitted_at,s.revision`,[item.id,req.params.studentId])).rows[0];
      if(!submitted)error('请先上传至少一张照片');
      ids=(await client.query('SELECT id FROM parent_homework_teacher_photos WHERE submission_id=$1 ORDER BY position,created_at',[submitted.id])).rows.map(row=>row.id);
      await client.query(`INSERT INTO parent_homework_receipts
        (homework_id,student_id,organization_id,teacher_submission_id,effective_source,paper_received_at,effective_photo_ids,effective_revision,effective_submitted_at)
        VALUES($1,$2,$3,$4,'teacher',now(),$5::jsonb,$6,$7) ON CONFLICT(homework_id,student_id) DO UPDATE SET
        conflict=parent_homework_receipts.conflict OR (parent_homework_receipts.effective_source IS NOT NULL AND
          (parent_homework_receipts.effective_source<>'teacher' OR parent_homework_receipts.teacher_submission_id IS DISTINCT FROM excluded.teacher_submission_id)),
        teacher_submission_id=excluded.teacher_submission_id,
        effective_source=COALESCE(parent_homework_receipts.effective_source,'teacher'),
        effective_photo_ids=CASE WHEN parent_homework_receipts.effective_source IS NULL OR
          (parent_homework_receipts.effective_source='teacher' AND parent_homework_receipts.teacher_submission_id=excluded.teacher_submission_id)
          THEN excluded.effective_photo_ids ELSE parent_homework_receipts.effective_photo_ids END,
        effective_revision=CASE WHEN parent_homework_receipts.effective_source IS NULL OR
          (parent_homework_receipts.effective_source='teacher' AND parent_homework_receipts.teacher_submission_id=excluded.teacher_submission_id)
          THEN excluded.effective_revision ELSE parent_homework_receipts.effective_revision END,
        effective_submitted_at=CASE WHEN parent_homework_receipts.effective_source IS NULL OR
          (parent_homework_receipts.effective_source='teacher' AND parent_homework_receipts.teacher_submission_id=excluded.teacher_submission_id)
          THEN excluded.effective_submitted_at ELSE parent_homework_receipts.effective_submitted_at END,
        paper_received_at=COALESCE(parent_homework_receipts.paper_received_at,now()),updated_at=now()`,
        [item.id,req.params.studentId,account.organization_id,submitted.id,JSON.stringify(ids),submitted.revision,submitted.submitted_at]);
      await recordEvent(client,item.id,req.params.studentId,account.user_id,'teacher_submitted',{submissionId:submitted.id,revision:submitted.revision,photoIds:ids});
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    const gradingStatus=await queueGradingSafely(item,req.params.studentId,'teacher',submitted,ids);
    res.json({ok:true,submittedAt:submitted.submitted_at,gradingStatus});
  }));
  app.post('/api/v1/parent/manage/homeworks/:id/students/:studentId/resolve',safe(async(req,res)=>{
    const account=await staff(req,['teacher']),item=await teacherHomework(req.params.id,account);
    await isTarget(item.id,req.params.studentId);
    const source=String(req.body?.source||'');if(!['parent','teacher'].includes(source))error('请选择保留的提交来源');
    const selectedId=req.body?.sourceSubmissionId?String(req.body.sourceSubmissionId):null;
    if(selectedId&&(source!=='parent'||!validUuid(selectedId)))error('提交版本无效');
    const client=await db.connect();let result;
    try{await client.query('BEGIN');
      const receipt=(await client.query(`SELECT * FROM parent_homework_receipts WHERE homework_id=$1 AND student_id=$2 FOR UPDATE`,
        [item.id,req.params.studentId])).rows[0];
      if(!receipt)error('该学生没有已提交的照片',409);
      const id=source==='parent'?(selectedId||receipt.parent_submission_id):receipt.teacher_submission_id;
      if(!id)error('该来源没有可用的提交',409);
      let photoIds,revision,submittedAt;
      if(!selectedId&&receipt.effective_source===source&&
        id===(source==='parent'?receipt.parent_submission_id:receipt.teacher_submission_id)&&
        receipt.effective_photo_ids?.length){
        photoIds=receipt.effective_photo_ids;revision=receipt.effective_revision;submittedAt=receipt.effective_submitted_at;
      }else{
        const table=source==='parent'?'parent_homework_submissions':'parent_homework_teacher_submissions';
        const photosTable=source==='parent'?'parent_homework_photos':'parent_homework_teacher_photos';
        const candidate=(await client.query(`SELECT id,revision,submitted_at FROM ${table}
          WHERE id=$1 AND homework_id=$2 AND student_id=$3 AND status='submitted' FOR UPDATE`,
          [id,item.id,req.params.studentId])).rows[0];
        if(!candidate)error('该来源没有可用的已提交版本',409);
        photoIds=(await client.query(`SELECT id FROM ${photosTable} WHERE submission_id=$1 ORDER BY position,created_at`,
          [id])).rows.map(row=>row.id);
        if(!photoIds.length)error('该提交没有照片',409);
        revision=candidate.revision;submittedAt=candidate.submitted_at;
      }
      result=(await client.query(`UPDATE parent_homework_receipts SET effective_source=$3,
        parent_submission_id=CASE WHEN $3='parent' THEN $4::uuid ELSE parent_submission_id END,
        effective_photo_ids=$5::jsonb,effective_revision=$6,effective_submitted_at=$7,
        conflict=false,updated_at=now() WHERE homework_id=$1 AND student_id=$2 RETURNING homework_id`,
        [item.id,req.params.studentId,source,id,JSON.stringify(photoIds),revision,submittedAt])).rowCount;
      if(!result)error('有效收件更新失败',409);
      await recordEvent(client,item.id,req.params.studentId,account.user_id,'submission_resolved',
        {source,sourceSubmissionId:id,revision,photoIds});
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.json({ok:true});
  }));
  app.get('/api/v1/parent/manage/homeworks/:id/students/:studentId/grading',safe(async(req,res)=>{
    const account=await staff(req,['teacher']),item=await teacherHomework(req.params.id,account);
    if(!validUuid(req.params.studentId))error('学生不存在',404);
    const receipt=(await query(`SELECT effective_source,parent_submission_id,teacher_submission_id,effective_revision
      FROM parent_homework_receipts WHERE homework_id=$1 AND student_id=$2`,[item.id,req.params.studentId]))[0];
    if(!receipt?.effective_source)error('该学生尚无已提交照片',404);
    const sourceId=receipt.effective_source==='parent'?receipt.parent_submission_id:receipt.teacher_submission_id;
    const run=(await query(`SELECT id,status,error_message,class_homework_id,source_revision,created_at
      FROM parent_homework_grading_runs WHERE homework_id=$1 AND student_id=$2 AND source=$3 AND source_submission_id=$4
        AND source_revision=$5 ORDER BY created_at DESC LIMIT 1`,
      [item.id,req.params.studentId,receipt.effective_source,sourceId,receipt.effective_revision]))[0];
    if(!run)return res.json({run:null,pages:[]});
    const classQuery=classRows(item.class_id);
    const pages=await classQuery(`SELECT p.id,p.status,p.overall_comment,p.error_message,p.reviewed_at,p.created_at,
      COALESCE((SELECT json_agg(json_build_object('id',a.id,'index',a."index",'note',a.note,'quote',a.quote,
        'suggestion',a.suggestion,'category',a.category,'severity',a.severity,'status',a.status,'anchor',a.anchor)
        ORDER BY a."index") FROM workspace.annotations a WHERE a.page_id=p.id AND a.status<>'deleted'),'[]'::json) AS annotations
      FROM workspace.pages p WHERE p.homework_id=$1 ORDER BY p.created_at,p.id`,[run.class_homework_id]);
    res.json({run,pages:pages.map(page=>({...page,
      imageUrl:`/classes/${item.class_id}/pages/${page.id}/image`,
      annotatedUrl:`/parent/manage/homeworks/${item.id}/students/${req.params.studentId}/pages/${page.id}/annotated`}))});
  }));
  app.get('/api/v1/parent/manage/homeworks/:id/students/:studentId/pages/:pageId/annotated',safe(async(req,res)=>{
    const account=await staff(req,['teacher']),item=await teacherHomework(req.params.id,account);
    if(!validUuid(req.params.studentId)||!validUuid(req.params.pageId))error('页面不存在',404);
    const classQuery=classRows(item.class_id);
    const pages=await classQuery(`SELECT p.* FROM workspace.pages p JOIN parent_homework_grading_runs r
      ON r.class_homework_id=p.homework_id WHERE p.id=$1 AND r.homework_id=$2 AND r.student_id=$3`,
      [req.params.pageId,item.id,req.params.studentId]);
    if(!pages.length)error('页面不存在',404);
    const notes=await classQuery(`SELECT * FROM workspace.annotations WHERE page_id=$1 AND status<>'deleted' ORDER BY "index"`,[pages[0].id]);
    const marks=await classQuery(`SELECT * FROM workspace.page_marks WHERE page_id=$1 ORDER BY created_at,id`,[pages[0].id]);
    res.type('png').send(await exportPng(pages[0],notes,marks));
  }));
  app.post('/api/v1/parent/manage/homeworks/:id/students/:studentId/grading/retry',safe(async(req,res)=>{
    const account=await staff(req,['teacher']),item=await teacherHomework(req.params.id,account);
    await isTarget(item.id,req.params.studentId);
    const receipt=(await query(`SELECT effective_source,parent_submission_id,teacher_submission_id,effective_revision,effective_photo_ids FROM parent_homework_receipts
      WHERE homework_id=$1 AND student_id=$2`,[item.id,req.params.studentId]))[0];
    if(!receipt?.effective_source)error('尚无已提交的照片',409);
    const source=receipt.effective_source,submissionId=source==='parent'?receipt.parent_submission_id:receipt.teacher_submission_id;
    const submission={id:submissionId,revision:receipt.effective_revision};
    if(!submission.id||!Number.isInteger(submission.revision)||!receipt.effective_photo_ids?.length)error('有效提交版本没有可用照片',409);
    const run=(await query(`SELECT * FROM parent_homework_grading_runs WHERE homework_id=$1 AND student_id=$2 AND source=$3
      AND source_submission_id=$4 AND source_revision=$5`,[item.id,req.params.studentId,source,submission.id,submission.revision]))[0];
    if(run&&run.status!=='failed')error('当前批改任务不需要重试',409);
    if(run){
      const classQuery=classRows(item.class_id);
      const pages=await classQuery(`SELECT id FROM workspace.pages WHERE homework_id=$1 AND status='failed'`,[run.class_homework_id]);
      if(pages.length){
        const client=await db.connect();try{await client.query('BEGIN');await setClass(client,item.class_id);
          for(const page of pages){
            await client.query(`UPDATE workspace.pages SET status='processing',error_message=NULL WHERE id=$1`,[page.id]);
            await client.query(`INSERT INTO workspace.grading_jobs(id,page_id,status) VALUES($1,$2,'queued')`,[uuid(),page.id]);
          }
          await client.query('UPDATE parent_homework_grading_runs SET status=$2,error_message=NULL WHERE id=$1',[run.id,'queued']);
          await recordEvent(client,item.id,req.params.studentId,account.user_id,'grading_retried',{source,pageCount:pages.length});
          await client.query('COMMIT');
        }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
        return res.json({status:'queued'});
      }
      await query('DELETE FROM parent_homework_grading_runs WHERE id=$1',[run.id]);
    }
    res.json({status:await queueGradingSafely(item,req.params.studentId,source,submission,receipt.effective_photo_ids)});
  }));
  app.delete('/api/v1/parent/manage/teacher-photos/:id',safe(async(req,res)=>{
    const account=await staff(req,['teacher']);if(!validUuid(req.params.id))error('照片不存在',404);
    const client=await db.connect();let removed;
    try{await client.query('BEGIN');
      removed=(await client.query(`DELETE FROM parent_homework_teacher_photos p
        USING parent_homework_teacher_submissions s,parent_homeworks h,organization_teacher_classes tc
        WHERE p.id=$1 AND p.submission_id=s.id AND s.homework_id=h.id
          AND tc.class_id=h.class_id AND tc.organization_id=h.organization_id AND tc.teacher_id=$2
          AND h.organization_id=$3 AND h.status='published'
        RETURNING p.id,p.mime_type,p.byte_size,p.content_sha256,s.id AS submission_id,s.homework_id,s.student_id`,
        [req.params.id,account.user_id,account.organization_id])).rows[0];
      if(!removed)error('照片不存在',404);
      await client.query(`INSERT INTO parent_homework_archived_photos
        (id,homework_id,student_id,organization_id,source,mime_type,byte_size,content_sha256)
        VALUES($1,$2,$3,$4,'teacher',$5,$6,$7)`,
        [removed.id,removed.homework_id,removed.student_id,account.organization_id,removed.mime_type,removed.byte_size,removed.content_sha256]);
      await client.query(`UPDATE parent_homework_teacher_submissions SET status='draft',submitted_at=NULL,
        revision=revision+1,updated_at=now() WHERE id=$1`,[removed.submission_id]);
      await recordEvent(client,removed.homework_id,removed.student_id,account.user_id,'teacher_photo_removed',{photoId:removed.id});
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.json({ok:true});
  }));
  app.get('/api/v1/parent/manage/teacher-photos/:id',safe(async(req,res)=>{
    const account=await staff(req,['teacher']);if(!validUuid(req.params.id))error('照片不存在',404);
    const rows=await query(`SELECT p.id,p.mime_type,s.student_id,h.organization_id FROM parent_homework_teacher_photos p
      JOIN parent_homework_teacher_submissions s ON s.id=p.submission_id
      JOIN parent_homeworks h ON h.id=s.homework_id
      JOIN organization_teacher_classes tc ON tc.organization_id=h.organization_id AND tc.class_id=h.class_id AND tc.teacher_id=$2
      WHERE p.id=$1 AND h.organization_id=$3`,[req.params.id,account.user_id,account.organization_id]);
    if(!rows.length)error('照片不存在',404);
    const file=path.join(root,rows[0].organization_id,rows[0].student_id,rows[0].id);
    req.teacherId=account.user_id;
    req.ossClass=account.organization_id;
    req.ossParent=true;
    if(await offerObject(req,res,file,rows[0].mime_type))return;
    res.type(rows[0].mime_type).send(await fs.readFile(file));
  }));
  app.get('/api/v1/parent/manage/archived-photos/:id',safe(async(req,res)=>{
    const account=await staff(req,['teacher']);if(!validUuid(req.params.id))error('照片不存在',404);
    const rows=await query(`SELECT p.id,p.mime_type,p.student_id,p.organization_id FROM parent_homework_archived_photos p
      JOIN parent_homeworks h ON h.id=p.homework_id
      JOIN organization_teacher_classes tc ON tc.organization_id=h.organization_id AND tc.class_id=h.class_id AND tc.teacher_id=$2
      WHERE p.id=$1 AND p.organization_id=$3`,[req.params.id,account.user_id,account.organization_id]);
    if(!rows.length)error('照片不存在',404);
    const file=path.join(root,rows[0].organization_id,rows[0].student_id,rows[0].id);
    req.teacherId=account.user_id;
    req.ossClass=account.organization_id;
    req.ossParent=true;
    if(await offerObject(req,res,file,rows[0].mime_type))return;
    res.type(rows[0].mime_type).send(await fs.readFile(file));
  }));
  app.get('/api/v1/parent/manage/homeworks/:id/students/:studentId/history',safe(async(req,res)=>{
    const account=await staff(req,['teacher']),item=await teacherHomework(req.params.id,account);
    if(!validUuid(req.params.studentId))error('学生不存在',404);
    const rows=await query(`SELECT action,detail,created_at FROM parent_homework_collection_events
      WHERE homework_id=$1 AND student_id=$2 ORDER BY created_at DESC LIMIT 100`,[item.id,req.params.studentId]);
    res.json({events:rows});
  }));
  app.get('/api/v1/parent/manage/photos/:id',safe(async(req,res)=>{
    const account=await staff(req,['teacher']);if(!validUuid(req.params.id))error('照片不存在',404);
    const rows=await query(`SELECT p.id,p.mime_type,s.student_id,h.organization_id FROM parent_homework_photos p
      JOIN parent_homework_submissions s ON s.id=p.submission_id JOIN parent_homeworks h ON h.id=s.homework_id
      JOIN organization_teacher_classes tc ON tc.organization_id=h.organization_id AND tc.class_id=h.class_id AND tc.teacher_id=$2
      WHERE p.id=$1 AND h.organization_id=$3`,[req.params.id,account.user_id,account.organization_id]);
    if(!rows.length)error('照片不存在',404);
    const file=path.join(root,rows[0].organization_id,rows[0].student_id,rows[0].id);
    req.teacherId=account.user_id;
    req.ossClass=account.organization_id;
    req.ossParent=true;
    if(await offerObject(req,res,file,rows[0].mime_type))return;
    res.type(rows[0].mime_type).send(await fs.readFile(file));
  }));
}
