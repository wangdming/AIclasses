import {assertNoClassHistory} from './class-history.js';
import crypto from 'node:crypto';
import multer from 'multer';
import {extractTimedReference} from './timed-reference.js';
import {hashPassword} from './identity.js';
import {generateTemporaryPassword} from './password-policy.js';
import {mountScopedRosters,mountTeacherRosterImport} from './rosters.js';
import {parseTeacherSubjects,grantTeacherSubjectPermissions,loadSubjectCatalog} from './teacher-subjects.js';
import {rosterNumber} from './student-number.js';
import {ensureTeacherTalkRatingDefaults} from './talk-rating-defaults.js';

const id=()=>crypto.randomUUID();
const validId=value=>/^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(String(value||''));
const clean=(value,max)=>String(value??'').trim().slice(0,max);
const fail=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const compositionRubricUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:10*1024*1024,files:1}});

export function mountSchoolManagement(app,{db,need,uploadAdmission}){
  const query=(sql,args=[])=>db.query(sql,args).then(r=>r.rows);
  const school=req=>req.organizationUser.organization_id;
  const isAdmin=req=>req.organizationUser.role==='school_admin';
  const assertAdmin=req=>{if(!isAdmin(req))fail('仅本校管理员可操作',403);};
  const audit=(req,userId,action)=>query('INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind) VALUES($1,$2,$3,$4,$5)',[id(),school(req),userId,action,req.organizationUser.role]);
  async function assertCredentialOwner(client,accountId,organizationId){
    if(!accountId)fail('旧账号须由超级管理员处理',409);
    const account=(await client.query('SELECT is_platform_admin FROM login_accounts WHERE id=$1 FOR UPDATE',[accountId])).rows[0];
    if(!account||account.is_platform_admin)fail('该统一账号登录信息须由超级管理员维护',403);
    const memberships=(await client.query('SELECT organization_id,role FROM organization_users WHERE account_id=$1',[accountId])).rows;
    if(memberships.some(x=>x.organization_id!==organizationId||x.role!=='teacher'))fail('该统一账号含其他学校或角色，登录信息须由超级管理员维护',403);
  }
  async function allowedClass(req,classId){
    if(!validId(classId))fail('班级编号无效');
    const rows=await query(`SELECT c.id FROM organization_classes c WHERE c.organization_id=$1 AND c.id=$2 AND
      ($3::boolean OR EXISTS (SELECT 1 FROM organization_teacher_classes tc WHERE tc.organization_id=$1 AND tc.class_id=c.id AND tc.teacher_id=$4))`,[school(req),classId,isAdmin(req),req.organizationUser.user_id]);
    if(!rows.length)fail('无权访问此班级',403);
  }
  const safe=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){if(e.code==='23505')e=Object.assign(new Error('名称、学号或班主任关联已存在'),{status:409});if(e.code==='23503')e=Object.assign(new Error('记录仍被教学数据引用，不能删除或更改关联'),{status:409});if(!e.status)console.error('school management failed',e);res.status(e.status||500).json({error:e.status?e.message:'操作失败'});}};
  app.get('/api/v1/identity/manage/parent-homework-setting',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);
    const row=(await query('SELECT parent_homework_upload_approved,parent_homework_upload_approved_at FROM organizations WHERE id=$1',[school(req)]))[0];
    res.json({approved:!!row?.parent_homework_upload_approved,approvedAt:row?.parent_homework_upload_approved_at||null});
  })));
  app.patch('/api/v1/identity/manage/parent-homework-setting',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);
    if(typeof req.body?.approved!=='boolean')fail('请选择是否开放家长拍照');
    if(req.body.approved&&req.body.schoolReviewed!==true)fail('请先确认学校已审定使用场景及个人信息保护安排');
    await query(`UPDATE organizations SET parent_homework_upload_approved=$2,
      parent_homework_upload_approved_at=CASE WHEN $2 THEN now() ELSE NULL END,
      parent_homework_upload_approved_by=CASE WHEN $2 THEN $3::uuid ELSE NULL END WHERE id=$1`,
      [school(req),req.body.approved,req.organizationUser.user_id]);
    await audit(req,null,req.body.approved?'parent_homework_upload_enabled':'parent_homework_upload_disabled');
    res.json({approved:req.body.approved});
  })));
  app.get('/api/v1/identity/manage/student-profile-settings',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);
    const rows=await query(`SELECT c.id,c.name,g.name AS grade_name,COALESCE(s.enabled,false) AS enabled,s.updated_at
      FROM organization_classes c JOIN organization_grades g ON g.id=c.grade_id AND g.organization_id=c.organization_id
      LEFT JOIN student_profile_class_settings s ON s.organization_id=c.organization_id AND s.class_id=c.id
      WHERE c.organization_id=$1 ORDER BY g.name,c.name`,[school(req)]);
    res.json({classes:rows});
  })));
  app.patch('/api/v1/identity/manage/student-profile-settings/:classId',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);
    if(typeof req.body?.enabled!=='boolean')fail('请选择是否开放长期学情');
    if(req.body.enabled&&req.body.schoolReviewed!==true)fail('请先确认学校已审定长期学情的使用范围与个人信息保护安排');
    await allowedClass(req,req.params.classId);
    const row=(await query(`INSERT INTO student_profile_class_settings
      (organization_id,class_id,enabled,updated_by) VALUES($1,$2,$3,$4)
      ON CONFLICT (organization_id,class_id) DO UPDATE SET enabled=excluded.enabled,
        updated_by=excluded.updated_by,updated_at=now() RETURNING enabled,updated_at`,
      [school(req),req.params.classId,req.body.enabled,req.organizationUser.user_id]))[0];
    await audit(req,null,req.body.enabled?'student_profile_class_enabled':'student_profile_class_disabled');
    res.json({classId:req.params.classId,enabled:row.enabled,updatedAt:row.updated_at});
  })));
  app.get('/api/v1/identity/manage/student-practice-settings',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);
    const rows=await query(`SELECT c.id,c.name,g.name AS grade_name,COALESCE(s.enabled,false) AS enabled,s.updated_at
      FROM organization_classes c JOIN organization_grades g ON g.id=c.grade_id AND g.organization_id=c.organization_id
      LEFT JOIN student_practice_class_settings s ON s.organization_id=c.organization_id AND s.class_id=c.id
      WHERE c.organization_id=$1 ORDER BY g.name,c.name`,[school(req)]);
    res.json({classes:rows});
  })));
  app.patch('/api/v1/identity/manage/student-practice-settings/:classId',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);
    if(typeof req.body?.enabled!=='boolean')fail('请选择是否开放逐人练习');
    if(req.body.enabled&&req.body.schoolReviewed!==true)fail('请先确认学校已审定逐人练习的使用范围与个人信息保护安排');
    await allowedClass(req,req.params.classId);
    const row=(await query(`INSERT INTO student_practice_class_settings
      (organization_id,class_id,enabled,updated_by) VALUES($1,$2,$3,$4)
      ON CONFLICT (organization_id,class_id) DO UPDATE SET enabled=excluded.enabled,
        updated_by=excluded.updated_by,updated_at=now() RETURNING enabled,updated_at`,
      [school(req),req.params.classId,req.body.enabled,req.organizationUser.user_id]))[0];
    await audit(req,null,req.body.enabled?'student_practice_class_enabled':'student_practice_class_disabled');
    res.json({classId:req.params.classId,enabled:row.enabled,updatedAt:row.updated_at});
  })));
  app.get('/api/v1/identity/manage/composition-rubrics',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);
    const rows=await query(`SELECT g.id AS grade_id,g.name AS grade_name,r.source_name,r.source_sha256,
      r.rubric_text,r.updated_at FROM organization_grades g
      LEFT JOIN public.organization_composition_rubrics r ON r.organization_id=g.organization_id AND r.grade_id=g.id
      WHERE g.organization_id=$1 ORDER BY g.name`,[school(req)]);
    res.json({grades:rows.map(row=>({gradeId:row.grade_id,gradeName:row.grade_name,
      sourceName:row.source_name||null,sourceSha256:row.source_sha256||null,
      text:row.rubric_text||null,updatedAt:row.updated_at||null}))});
  })));
  app.post('/api/v1/identity/manage/composition-rubrics/:gradeId',compositionRubricUpload.single('file'),
    need('school.members.manage',safe(async(req,res)=>{
      assertAdmin(req);
      if(!validId(req.params.gradeId))fail('年级编号无效');
      const grade=(await query('SELECT id,name FROM organization_grades WHERE organization_id=$1 AND id=$2',
        [school(req),req.params.gradeId]))[0];
      if(!grade)fail('年级不属于本校',403);
      if(!req.file)fail('请选择作文评分标准 PDF 或 DOCX');
      const fileName=typeof req.body?.fileName==='string'&&req.body.fileName.length<=180?
        req.body.fileName:req.file.originalname;
      const source=await extractTimedReference(req.file.buffer,fileName);
      const row=(await query(`INSERT INTO public.organization_composition_rubrics
        (organization_id,grade_id,source_name,source_sha256,rubric_text,updated_by)
        VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT (organization_id,grade_id) DO UPDATE SET source_name=EXCLUDED.source_name,
        source_sha256=EXCLUDED.source_sha256,rubric_text=EXCLUDED.rubric_text,
        updated_by=EXCLUDED.updated_by,updated_at=now()
        RETURNING source_name,source_sha256,updated_at`,
        [school(req),grade.id,source.fileName,source.sha256,source.text,req.organizationUser.user_id]))[0];
      await audit(req,null,'composition_rubric_updated');
      res.status(201).json({gradeId:grade.id,gradeName:grade.name,sourceName:row.source_name,
        sourceSha256:row.source_sha256,updatedAt:row.updated_at});
    })));
  app.get('/api/v1/identity/manage/dashboard',need('portal.view',safe(async(req,res)=>{
    assertAdmin(req);
    const [counts,events,classes]=await Promise.all([
      query(`SELECT (SELECT count(*)::int FROM organization_users WHERE organization_id=$1 AND role='teacher' AND status='active') AS teachers,
        (SELECT count(*)::int FROM organization_users WHERE organization_id=$1 AND role='student') AS students,
        (SELECT count(*)::int FROM organization_grades WHERE organization_id=$1) AS grades,
        (SELECT count(*)::int FROM organization_classes WHERE organization_id=$1) AS classes,
        (SELECT count(*)::int FROM organization_teacher_classes WHERE organization_id=$1) AS assignments,
        (SELECT count(*)::int FROM teaching_cycles WHERE organization_id=$1 AND deleted_at IS NULL) AS teaching_notes`,[school(req)]),
      query('SELECT action,actor_kind,created_at FROM organization_account_audit WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 8',[school(req)]),
      query('SELECT id FROM organization_classes WHERE organization_id=$1',[school(req)])]);
    const activity=app.locals.classWorkspaceStats?await app.locals.classWorkspaceStats(classes.map(x=>x.id)):{};
    res.json({school:req.organizationUser.organization_name,counts:{...counts[0],...activity},recent:events,asOf:new Date().toISOString()});
  })));
  app.get('/api/v1/identity/manage/structure',need('school.structure.view',safe(async(req,res)=>{
    assertAdmin(req);
    const [grades,classes]=await Promise.all([
      query(`SELECT g.id,g.name FROM organization_grades g WHERE g.organization_id=$1 AND ($2::boolean OR EXISTS (SELECT 1 FROM organization_classes c JOIN organization_teacher_classes tc ON tc.class_id=c.id WHERE c.grade_id=g.id AND tc.teacher_id=$3)) ORDER BY g.name`,[school(req),isAdmin(req),req.organizationUser.user_id]),
      query(`SELECT c.id,c.grade_id,c.name,tc.is_homeroom FROM organization_classes c
        LEFT JOIN organization_teacher_classes tc ON tc.class_id=c.id AND tc.teacher_id=$2 AND tc.organization_id=$1
        WHERE c.organization_id=$1 AND ($3::boolean OR tc.teacher_id IS NOT NULL) ORDER BY c.name`,[school(req),req.organizationUser.user_id,isAdmin(req)])
    ]);res.json({grades,classes});
  })));
  app.post('/api/v1/identity/manage/grades',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);const name=clean(req.body?.name,50);if(!name)fail('请填写年级');
    const row=(await query('INSERT INTO organization_grades(id,organization_id,name) VALUES($1,$2,$3) RETURNING id,name',[id(),school(req),name]))[0];await audit(req,null,'grade_created');res.status(201).json(row);
  })));
  app.post('/api/v1/identity/manage/classes',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);const gradeId=req.body?.gradeId,name=clean(req.body?.name,50);if(!validId(gradeId)||!name)fail('请选择年级并填写班级');
    const grade=await query('SELECT id FROM organization_grades WHERE organization_id=$1 AND id=$2',[school(req),gradeId]);if(!grade.length)fail('年级不属于本校',403);
    const row=(await query('INSERT INTO organization_classes(id,organization_id,grade_id,name) VALUES($1,$2,$3,$4) RETURNING id,grade_id,name',[id(),school(req),gradeId,name]))[0];await audit(req,null,'class_created');res.status(201).json(row);
  })));
  app.get('/api/v1/identity/manage/members',need('school.roster.manage',safe(async(req,res)=>{
    if(!['school_admin','teacher'].includes(req.organizationUser.role))fail('没有此操作权限',403);
    const classId=req.query.classId||null;
    if(classId)await allowedClass(req,classId);
    const rows=await query(`SELECT u.id,u.class_id,u.phone,u.display_name,u.role,u.student_number,u.teacher_subjects,u.status,a.must_change_password,
      (u.account_id IS NOT NULL) AS login_provisioned,c.name AS class_name,g.name AS grade_name,
      COALESCE((SELECT json_agg(json_build_object('classId',tc.class_id,'isHomeroom',tc.is_homeroom,'className',tc_c.name))
        FROM organization_teacher_classes tc JOIN organization_classes tc_c ON tc_c.id=tc.class_id WHERE tc.teacher_id=u.id),'[]'::json) AS teacher_classes
      FROM organization_users u LEFT JOIN login_accounts a ON a.id=u.account_id LEFT JOIN organization_classes c ON c.id=u.class_id LEFT JOIN organization_grades g ON g.id=c.grade_id
      WHERE u.organization_id=$1 AND u.role IN ('teacher','student') AND
      ($2::uuid IS NULL OR u.class_id=$2 OR EXISTS (SELECT 1 FROM organization_teacher_classes x WHERE x.organization_id=$1 AND x.teacher_id=u.id AND x.class_id=$2))
      ORDER BY u.role,u.student_number NULLS LAST,u.display_name`,[school(req),classId]);
    res.json({members:rows});
  })));
  app.post('/api/v1/identity/manage/students',need('school.roster.manage',safe(async(req,res)=>{
    if(!['school_admin','teacher'].includes(req.organizationUser.role))fail('没有此操作权限',403);
    const classId=req.body?.classId,name=clean(req.body?.displayName,80),number=rosterNumber(req.body?.studentNumber);
    if(!name||number===null)fail('请填写学生姓名，学号须为不带前导零的 1—40 位数字');await allowedClass(req,classId);
    const accountId=id(),login='s'+accountId.replaceAll('-','').slice(0,24);
    const row=(await query(`INSERT INTO organization_users(id,organization_id,class_id,login_name,display_name,role,student_number,password_hash,status)
      VALUES($1,$2,$3,$4,$5,'student',$6,'unprovisioned','disabled') RETURNING id,class_id,display_name,student_number,status`,[accountId,school(req),classId,login,name,number]))[0];await audit(req,row.id,'student_roster_created');res.status(201).json(row);
  })));
  app.post('/api/v1/identity/manage/teachers',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);const name=clean(req.body?.displayName,80),phone=clean(req.body?.phone,20),classIds=[...new Set(req.body?.classIds||[])],homeroomIds=[...new Set(req.body?.homeroomClassIds||[])],newClass=req.body?.newClass||null,teacherSubjects=parseTeacherSubjects(req.body?.teacherSubjects,await loadSubjectCatalog(db));
    if(!/^1[3-9]\d{9}$/.test(phone)||!name||!Array.isArray(req.body?.classIds)||(!classIds.length&&!newClass)||classIds.length>20||classIds.some(x=>!validId(x))||homeroomIds.some(x=>!classIds.includes(x)))fail('请填写教师手机号、姓名并选择或新建负责班级');
    if(!teacherSubjects)fail('请选择已开放的负责科目');
    if(newClass&&(!validId(newClass.gradeId)||!clean(newClass.name,50)))fail('新班级须填写所属年级和班级名称');
    const client=await db.connect();let user,temporary;
    try{await client.query('BEGIN');
      const rows=(await client.query('SELECT id FROM organization_classes WHERE organization_id=$1 AND id=ANY($2::uuid[])',[school(req),classIds])).rows;if(rows.length!==classIds.length)fail('负责班级不属于本校',403);
      if(newClass){const grade=(await client.query('SELECT id FROM organization_grades WHERE organization_id=$1 AND id=$2',[school(req),newClass.gradeId])).rows[0];if(!grade)fail('新班级年级不属于本校',403);const created=(await client.query('INSERT INTO organization_classes(id,organization_id,grade_id,name) VALUES($1,$2,$3,$4) RETURNING id',[id(),school(req),newClass.gradeId,clean(newClass.name,50)])).rows[0];classIds.push(created.id);if(newClass.isHomeroom)homeroomIds.push(created.id);}
      let account=(await client.query('SELECT id FROM login_accounts WHERE phone=$1 FOR UPDATE',[phone])).rows[0];const existingAccount=!!account;
      if(account&&req.body?.confirmedAccountId!==account.id)fail('该手机号已有账号，请先核对并确认关联',409);
      if(!account){temporary=generateTemporaryPassword();account=(await client.query('INSERT INTO login_accounts(id,phone,password_hash) VALUES($1,$2,$3) RETURNING id',[id(),phone,await hashPassword(temporary)])).rows[0];}
      const login='t'+crypto.randomBytes(10).toString('hex');
      user=(await client.query(`INSERT INTO organization_users(id,organization_id,login_name,phone,account_id,display_name,role,password_hash,teacher_subjects)
        VALUES($1,$2,$3,$4,$5,$6,'teacher','account-managed',$7) RETURNING id,organization_id,phone,display_name,role,status,teacher_subjects`,[id(),school(req),login,phone,account.id,name,teacherSubjects])).rows[0];
      await grantTeacherSubjectPermissions(client,user.id,teacherSubjects);
      await ensureTeacherTalkRatingDefaults(client,user.id);
      for(const classId of classIds)await client.query('INSERT INTO organization_teacher_classes(organization_id,teacher_id,class_id,is_homeroom) VALUES($1,$2,$3,$4)',[school(req),user.id,classId,homeroomIds.includes(classId)]);
      await client.query('INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind) VALUES($1,$2,$3,$4,$5)',[id(),school(req),user.id,'teacher_created','school_admin']);
      await client.query('COMMIT');user.existingAccount=existingAccount;
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.status(201).json({...user,temporaryPassword:temporary,classIds,homeroomClassIds:homeroomIds});
  })));
  app.get('/api/v1/identity/manage/accounts/lookup',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);const phone=clean(req.query.phone,20);if(!/^1[3-9]\d{9}$/.test(phone))fail('请填写有效手机号');
    const account=(await query('SELECT id FROM login_accounts WHERE phone=$1',[phone]))[0];res.json(account?{exists:true,accountId:account.id}:{exists:false});
  })));
  app.put('/api/v1/identity/manage/teachers/:id/classes',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);if(!validId(req.params.id))fail('教师编号无效');
    const classIds=[...new Set(req.body?.classIds||[])],homeroomIds=[...new Set(req.body?.homeroomClassIds||[])];
    if(!Array.isArray(req.body?.classIds)||!classIds.length||classIds.length>20||classIds.some(x=>!validId(x))||homeroomIds.some(x=>!classIds.includes(x)))fail('请选择负责班级');
    const client=await db.connect();try{await client.query('BEGIN');
      const teacher=(await client.query("SELECT id FROM organization_users WHERE organization_id=$1 AND id=$2 AND role='teacher' FOR UPDATE",[school(req),req.params.id])).rows[0];if(!teacher)fail('教师不属于本校',404);
      const classes=(await client.query('SELECT id FROM organization_classes WHERE organization_id=$1 AND id=ANY($2::uuid[])',[school(req),classIds])).rows;if(classes.length!==classIds.length)fail('负责班级不属于本校',403);
      await client.query('DELETE FROM organization_teacher_classes WHERE organization_id=$1 AND teacher_id=$2',[school(req),teacher.id]);
      for(const classId of classIds)await client.query('INSERT INTO organization_teacher_classes(organization_id,teacher_id,class_id,is_homeroom) VALUES($1,$2,$3,$4)',[school(req),teacher.id,classId,homeroomIds.includes(classId)]);
      await client.query('INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind) VALUES($1,$2,$3,$4,$5)',[id(),school(req),teacher.id,'teacher_classes_changed','school_admin']);
      await client.query('COMMIT');res.json({ok:true});
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
  })));
  app.patch('/api/v1/identity/manage/teachers/:id/profile',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);if(!validId(req.params.id))fail('教师编号无效');
    const name=clean(req.body?.displayName,80),phone=clean(req.body?.phone,20),status=req.body?.status,teacherSubjects=parseTeacherSubjects(req.body?.teacherSubjects,await loadSubjectCatalog(db));
    const classIds=Array.isArray(req.body?.classIds)?[...new Set(req.body.classIds)]:[],homeroomIds=Array.isArray(req.body?.homeroomClassIds)?[...new Set(req.body.homeroomClassIds)]:[];
    if(!name||!/^1[3-9]\d{9}$/.test(phone)||!['active','disabled'].includes(status)||!classIds.length||classIds.length>20||classIds.some(x=>!validId(x))||homeroomIds.some(x=>!classIds.includes(x)))fail('请填写教师姓名、手机号、状态和负责班级');
    if(!teacherSubjects)fail('请选择已开放的负责科目');
    const client=await db.connect();let result;
    try{await client.query('BEGIN');
      const teacher=(await client.query("SELECT id,account_id,phone FROM organization_users WHERE organization_id=$1 AND id=$2 AND role='teacher' FOR UPDATE",[school(req),req.params.id])).rows[0];if(!teacher)fail('教师不属于本校',404);
      const classes=(await client.query('SELECT id FROM organization_classes WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',[school(req),classIds])).rows;if(classes.length!==classIds.length)fail('负责班级不属于本校',403);
      const occupied=(await client.query('SELECT class_id FROM organization_teacher_classes WHERE organization_id=$1 AND class_id=ANY($2::uuid[]) AND is_homeroom=true AND teacher_id<>$3 LIMIT 1',[school(req),homeroomIds,teacher.id])).rows[0];if(occupied)fail('所选班级已有班主任',409);
      const phoneChanged=phone!==teacher.phone;
      if(phoneChanged){
        if(req.body?.confirmGlobalPhoneChange!==true)fail('修改手机号将改变全部身份的登录号码，请先确认',409);
        await assertCredentialOwner(client,teacher.account_id,school(req));
        if((await client.query('SELECT id FROM login_accounts WHERE phone=$1',[phone])).rowCount)fail('该手机号已有账号',409);
        await client.query('UPDATE login_accounts SET phone=$2,updated_at=now() WHERE id=$1',[teacher.account_id,phone]);
        await client.query('UPDATE organization_users SET phone=$2 WHERE account_id=$1',[teacher.account_id,phone]);
        await client.query('DELETE FROM account_sessions WHERE account_id=$1',[teacher.account_id]);
      }
      result=(await client.query('UPDATE organization_users SET display_name=$3,status=$4,teacher_subjects=$5,updated_at=now() WHERE organization_id=$1 AND id=$2 RETURNING id,phone,display_name,status,teacher_subjects',[school(req),teacher.id,name,status,teacherSubjects])).rows[0];
      await grantTeacherSubjectPermissions(client,teacher.id,teacherSubjects);
      await client.query('DELETE FROM organization_teacher_classes WHERE organization_id=$1 AND teacher_id=$2',[school(req),teacher.id]);
      for(const classId of classIds)await client.query('INSERT INTO organization_teacher_classes(organization_id,teacher_id,class_id,is_homeroom) VALUES($1,$2,$3,$4)',[school(req),teacher.id,classId,homeroomIds.includes(classId)]);
      if(status==='disabled')await client.query('DELETE FROM account_sessions WHERE selected_user_id=$1',[teacher.id]);
      await client.query('INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind) VALUES($1,$2,$3,$4,$5)',[id(),school(req),teacher.id,'teacher_profile_updated','school_admin']);
      await client.query('COMMIT');result.phoneChanged=phoneChanged;
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}res.json(result);
  })));
  app.patch('/api/v1/identity/manage/members/:id',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);if(!validId(req.params.id))fail('成员编号无效');const name=clean(req.body?.displayName,80),status=req.body?.status;
    if(!name||!['active','disabled'].includes(status))fail('姓名或状态无效');
    const current=(await query('SELECT role FROM organization_users WHERE organization_id=$1 AND id=$2',[school(req),req.params.id]))[0];if(!current)fail('成员不属于本校',404);if(current.role!=='teacher')fail('此接口仅用于本校教师',403);
    const row=(await query(`UPDATE organization_users SET display_name=$3,status=$4,updated_at=now()
      WHERE organization_id=$1 AND id=$2 AND role='teacher' RETURNING id,organization_id,role,display_name,status`,[school(req),req.params.id,name,status]))[0];
    if(!row)fail('成员不属于本校',404);
    if(status==='disabled')await query('DELETE FROM account_sessions WHERE selected_user_id=$1',[row.id]);await audit(req,row.id,'member_updated');res.json(row);
  })));
  app.patch('/api/v1/identity/manage/students/:id',need('school.roster.manage',safe(async(req,res)=>{
    assertAdmin(req);if(!validId(req.params.id))fail('学生编号无效');
    const current=(await query("SELECT id,class_id FROM organization_users WHERE organization_id=$1 AND id=$2 AND role='student'",[school(req),req.params.id]))[0];if(!current)fail('学生不属于可访问学校',404);
    await allowedClass(req,current.class_id);const name=clean(req.body?.displayName,80),number=rosterNumber(req.body?.studentNumber),classId=req.body?.classId||current.class_id;
    if(!name||number===null)fail('姓名不能为空，学号须为不带前导零的 1—40 位数字');await allowedClass(req,classId);
    const row=(await query(`UPDATE organization_users SET display_name=$3,student_number=$4,class_id=$5,updated_at=now()
      WHERE organization_id=$1 AND id=$2 AND role='student' RETURNING id,class_id,display_name,student_number,status`,[school(req),current.id,name,number,classId]))[0];await audit(req,row.id,'student_roster_updated');res.json(row);
  })));
  app.post('/api/v1/identity/manage/students/:id/activate',need('school.roster.manage',safe(async(req,res)=>{
    assertAdmin(req);if(!validId(req.params.id))fail('学生编号无效');const phone=clean(req.body?.phone,20);if(!/^1[3-9]\d{9}$/.test(phone))fail('请填写学生本人手机号');
    const client=await db.connect();let temporaryPassword=null,student,existingAccount=false;
    try{await client.query('BEGIN');
      student=(await client.query("SELECT id,account_id FROM organization_users WHERE organization_id=$1 AND id=$2 AND role='student' FOR UPDATE",[school(req),req.params.id])).rows[0];
      if(!student)fail('学生不属于本校',404);if(student.account_id)fail('学生已开通登录',409);
      let account=(await client.query('SELECT id FROM login_accounts WHERE phone=$1 FOR UPDATE',[phone])).rows[0];existingAccount=!!account;
      if(account&&req.body?.confirmedAccountId!==account.id)fail('该手机号已有账号，请先核对并确认关联',409);
      if(!account){temporaryPassword=generateTemporaryPassword();account=(await client.query('INSERT INTO login_accounts(id,phone,password_hash) VALUES($1,$2,$3) RETURNING id',[id(),phone,await hashPassword(temporaryPassword)])).rows[0];}
      await client.query("UPDATE organization_users SET account_id=$3,phone=$4,password_hash='account-managed',status='active',updated_at=now() WHERE organization_id=$1 AND id=$2 AND role='student'",[school(req),student.id,account.id,phone]);
      await client.query('INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind) VALUES($1,$2,$3,$4,$5)',[id(),school(req),student.id,'student_account_activated','school_admin']);
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.json({id:student.id,phone,temporaryPassword,existingAccount});
  })));
  app.post('/api/v1/identity/manage/teachers/:id/reset-password',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);if(!validId(req.params.id))fail('教师编号无效');const client=await db.connect();let result;
    try{await client.query('BEGIN');const user=(await client.query("SELECT id,phone,account_id FROM organization_users WHERE organization_id=$1 AND id=$2 AND role='teacher' FOR UPDATE",[school(req),req.params.id])).rows[0];if(!user)fail('教师不属于本校',404);
      await assertCredentialOwner(client,user.account_id,school(req));const temporaryPassword=generateTemporaryPassword();
      await client.query('UPDATE login_accounts SET password_hash=$2,must_change_password=true,failed_attempts=0,locked_until=NULL,updated_at=now() WHERE id=$1',[user.account_id,await hashPassword(temporaryPassword)]);
      await client.query('DELETE FROM account_sessions WHERE account_id=$1',[user.account_id]);
      await client.query('INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind) VALUES($1,$2,$3,$4,$5)',[id(),school(req),user.id,'password_reset','school_admin']);
      await client.query('COMMIT');result={phone:user.phone,temporaryPassword};
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}res.json(result);
  })));
  app.delete('/api/v1/identity/manage/students/:id',need('school.roster.manage',safe(async(req,res)=>{
    assertAdmin(req);if(!validId(req.params.id))fail('学生编号无效');const client=await db.connect();
    try{await client.query('BEGIN');const student=(await client.query("SELECT id,class_id,account_id FROM organization_users WHERE organization_id=$1 AND id=$2 AND role='student' FOR UPDATE",[school(req),req.params.id])).rows[0];if(!student)fail('学生不属于本校',404);
      await assertNoClassHistory(client,school(req),student.class_id);
      await client.query('DELETE FROM account_sessions WHERE selected_user_id=$1',[student.id]);
      await client.query("DELETE FROM organization_users WHERE organization_id=$1 AND id=$2 AND role='student'",[school(req),student.id]);
      await client.query('INSERT INTO organization_account_audit(id,organization_id,action,actor_kind) VALUES($1,$2,$3,$4)',[id(),school(req),'student_roster_deleted','school_admin']);await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}res.json({ok:true});
  })));
  app.delete('/api/v1/identity/manage/classes/:id/students',need('school.roster.manage',safe(async(req,res)=>{
    assertAdmin(req);if(!validId(req.params.id))fail('班级编号无效');await allowedClass(req,req.params.id);
    const client=await db.connect();let removed=0;
    try{await client.query('BEGIN');
      await assertNoClassHistory(client,school(req),req.params.id);
      const students=(await client.query("SELECT id FROM organization_users WHERE organization_id=$1 AND class_id=$2 AND role='student' ORDER BY id FOR UPDATE",[school(req),req.params.id])).rows;
      if(!students.length)fail('该班级名册已为空',409);
      const ids=students.map(x=>x.id);await client.query('DELETE FROM account_sessions WHERE selected_user_id=ANY($1::uuid[])',[ids]);
      const result=await client.query("DELETE FROM organization_users WHERE organization_id=$1 AND class_id=$2 AND role='student' RETURNING id",[school(req),req.params.id]);removed=result.rowCount;
      await client.query('INSERT INTO organization_account_audit(id,organization_id,action,actor_kind) VALUES($1,$2,$3,$4)',[id(),school(req),'class_roster_cleared','school_admin']);
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.json({ok:true,removed});
  })));
  app.delete('/api/v1/identity/manage/classes/:id',need('school.members.manage',safe(async(req,res)=>{
    assertAdmin(req);if(!validId(req.params.id))fail('班级编号无效');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      await assertNoClassHistory(client,school(req),req.params.id);
      const {rows:[links]}=await client.query(`SELECT EXISTS(SELECT 1 FROM organization_users WHERE organization_id=$1 AND class_id=$2)
        OR EXISTS(SELECT 1 FROM organization_teacher_classes WHERE organization_id=$1 AND class_id=$2) AS occupied`,[school(req),req.params.id]);
      if(links.occupied)fail('班级仍有关联教师、学生，不能删除',409);
      await client.query('DELETE FROM organization_classes WHERE organization_id=$1 AND id=$2',[school(req),req.params.id]);
      await client.query('INSERT INTO organization_account_audit(id,organization_id,action,actor_kind) VALUES($1,$2,$3,$4)',[id(),school(req),'class_deleted',req.organizationUser.role]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
    res.json({ok:true});
  })));
  app.get('/api/v1/identity/manage/audit',need('school.directory.view',safe(async(req,res)=>{
    assertAdmin(req);res.json({events:await query('SELECT action,actor_kind,created_at FROM organization_account_audit WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 100',[school(req)])});
  })));
  mountScopedRosters(app,{db,need,allowedClass});
  mountTeacherRosterImport(app,{db,need,allowedClass,uploadAdmission});
}
