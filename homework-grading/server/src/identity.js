import crypto from 'node:crypto';
import {promisify} from 'node:util';
import {clientIp} from './client-ip.js';
import {accountTokenHash,accountCookie,accountToken,persistentAccountCookie,clearAccountCookie,loadAccountSession} from './account-session.js';
import {mountTeachingCycles} from './teaching-cycles.js';
import {mountRosters} from './rosters.js';
import {mountSchoolManagement} from './school-management.js';
import {parseTeacherSubjects,subjectAllowsPermission,grantTeacherSubjectPermissions,loadSubjectCatalog} from './teacher-subjects.js';
import {validNewPassword,passwordRuleMessage,generateTemporaryPassword} from './password-policy.js';
import {rosterNumber} from './student-number.js';
import {ensureTeacherTalkRatingDefaults} from './talk-rating-defaults.js';
import {ensureDefaultSchoolStructure} from './school-default-structure.js';

const scrypt=promisify(crypto.scrypt);
const uuid=()=>crypto.randomUUID();
const fail=(message,status=422)=>{throw Object.assign(new Error(message),{status});};
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(error=>{if(!error.status)console.error('identity operation failed',error);res.status(error.status||500).json({error:error.status?error.message:'操作失败，请稍后再试'});});
const safeText=(value,max)=>String(value??'').trim().slice(0,max);
const validUuid=value=>/^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(String(value||''));
const validCode=value=>/^[a-z0-9-]{4,24}$/.test(value);
const validLogin=value=>/^[a-z0-9._-]{3,32}$/.test(value);
const validPhone=value=>/^1[3-9]\d{9}$/.test(String(value||''));
const roles=new Set(['school_admin','leader','teacher','student']);
const roleCanUse=(role,key)=>role==='teacher'?['portal.view','profile.change_password','school.structure.view','school.roster.view','school.roster.import','teaching.cycle.use','grading.use','drafts.use','talks.use','homework.design.use','homework.assign.use','timed_homework.use','student.profile.use','student.practice.use'].includes(key):role==='school_admin'?['portal.view','profile.change_password','school.structure.view','school.directory.view','school.members.manage','school.roster.manage'].includes(key):['leader','student'].includes(role)?['portal.view','profile.change_password'].includes(key):false;
const critical=new Set(['profile.change_password']);
const timingEqual=(a,b)=>{const x=Buffer.from(a,'hex'),y=Buffer.from(b,'hex');return x.length===y.length&&crypto.timingSafeEqual(x,y);};
export async function hashPassword(password){
  if(!validNewPassword(password))fail(passwordRuleMessage);
  const salt=crypto.randomBytes(16).toString('hex');
  const key=await scrypt(password,Buffer.from(salt,'hex'),64,{N:1<<15,r:8,p:3,maxmem:64*1024*1024});
  return `scrypt$32768$8$3$${salt}$${key.toString('hex')}`;
}
export async function verifyPassword(password,encoded){
  const parts=String(encoded||'').split('$');
  if(parts.length!==6||parts[0]!=='scrypt')return false;
  const [N,r,p]=parts.slice(1,4).map(Number);
  if(N!==32768||r!==8||p!==3||!(/^[a-f0-9]{32}$/.test(parts[4]))||!(/^[a-f0-9]{128}$/.test(parts[5])))return false;
  const key=await scrypt(String(password||''),Buffer.from(parts[4],'hex'),64,{N,r,p,maxmem:64*1024*1024});
  return timingEqual(key.toString('hex'),parts[5]);
}
const temporaryPassword=generateTemporaryPassword;
const genericLoginError=()=>fail('登录信息不正确或账号暂不可用',401);

export function mountIdentity(app,{db,origin,adminPassword,uploadAdmission}){
  const query=(sql,args=[])=>db.query(sql,args).then(r=>r.rows);
  const current=req=>loadAccountSession(db,req);
  async function roleOptions(accountId,isPlatformAdmin){
    const memberships=await query(`SELECT u.id AS membership_id,u.role,o.id AS organization_id,o.name AS organization_name,u.display_name
      FROM organization_users u JOIN organizations o ON o.id=u.organization_id
      WHERE u.account_id=$1 AND u.status='active' AND o.status='active' ORDER BY o.name,u.role`,[accountId]);
    return [...(isPlatformAdmin?[{role:'platform_admin',membership_id:null,organization_id:null,organization_name:null,display_name:'超级管理员'}]:[]),...memberships];
  }
  const equalSecret=(a,b)=>{const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));return x.length===y.length&&crypto.timingSafeEqual(x,y);};
  app.get('/api/v1/identity/bootstrap-status',wrap(async(_req,res)=>res.json({needed:!(await query('SELECT id FROM login_accounts WHERE is_platform_admin=true LIMIT 1')).length})));
  app.post('/api/v1/identity/bootstrap',wrap(async(req,res)=>{
    if(req.get('origin')!==origin)fail('请求来源无效',403);
    const phone=safeText(req.body?.phone,20),password=req.body?.password;
    if(!validPhone(phone)||typeof password!=='string')fail('请填写有效手机号和新密码');
    if(!equalSecret(req.body?.adminPassword,adminPassword))fail('现有管理员口令不正确',401);
    const passwordHash=await hashPassword(password),client=await db.connect();
    try{await client.query('BEGIN');await client.query('SELECT pg_advisory_xact_lock(76834311)');
      if((await client.query('SELECT id FROM login_accounts WHERE is_platform_admin=true LIMIT 1')).rowCount)fail('首次设置已完成',409);
      await client.query('INSERT INTO login_accounts(id,phone,password_hash,must_change_password,is_platform_admin) VALUES($1,$2,$3,false,true)',[uuid(),phone,passwordHash]);
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.status(201).json({ok:true});
  }));
  async function permissions(user){const rows=await query(`SELECT p.key,COALESCE(up.allowed,rp.allowed,false) AS allowed FROM organization_permissions p
      LEFT JOIN organization_role_permissions rp ON rp.organization_id=$1 AND rp.role=$2 AND rp.permission_key=p.key
      LEFT JOIN organization_user_permissions up ON up.user_id=$3 AND up.permission_key=p.key WHERE p.implemented=true`,[user.organization_id,user.role,user.user_id]);
    const catalog=user.role==='teacher'?await loadSubjectCatalog(db):[];
    return rows.filter(x=>x.allowed&&roleCanUse(user.role,x.key)&&(user.role!=='teacher'||subjectAllowsPermission(user.teacher_subjects,x.key,catalog))).map(x=>x.key);
  }
  app.post('/api/v1/identity/login',wrap(async(req,res)=>{
    const phone=safeText(req.body?.phone,20),password=req.body?.password;
    const clientType=req.body?.clientType==='mini'?'mini':'web';
    if(clientType==='web'&&req.get('origin')!==origin)fail('请求来源无效',403);
    if(!validPhone(phone)||typeof password!=='string'||password.length>128)genericLoginError();
    const row=(await query('SELECT * FROM login_accounts WHERE phone=$1',[phone]))[0];
    if(!row){await new Promise(resolve=>setTimeout(resolve,350));genericLoginError();}
    if(row.status!=='active'||row.locked_until&&new Date(row.locked_until)>new Date())genericLoginError();
    if(!(await verifyPassword(password,row.password_hash))){
      await query(`UPDATE login_accounts SET failed_attempts=failed_attempts+1,
        locked_until=CASE WHEN failed_attempts+1>=5 THEN now()+interval '15 minutes' ELSE NULL END WHERE id=$1`,[row.id]);
      genericLoginError();
    }
    const roles=await roleOptions(row.id,row.is_platform_admin);if(!roles.length)genericLoginError();
    await query('UPDATE login_accounts SET failed_attempts=0,locked_until=NULL WHERE id=$1',[row.id]);
    const raw=crypto.randomBytes(32).toString('hex'),ip=clientIp(req);
    const client=await db.connect();try{await client.query('BEGIN');await client.query(`INSERT INTO account_sessions(token_hash,account_id,selected_user_id,selected_role,client_type,login_ip) VALUES($1,$2,NULL,NULL,$3,$4)`,[accountTokenHash(raw),row.id,clientType,ip]);await client.query(`INSERT INTO account_login_events(id,account_id,login_ip,client_type) VALUES($1,$2,$3,$4)`,[uuid(),row.id,ip,clientType]);await client.query('COMMIT');}catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
    if(clientType==='web')res.set('Set-Cookie',persistentAccountCookie(raw));
    res.json({ok:true,role:null,roles,mustChangePassword:row.must_change_password,...(clientType==='mini'?{token:raw}:{})});
  }));
  app.use('/api/v1/identity',wrap(async(req,res,next)=>{
    const user=await current(req);if(!user)return res.status(401).json({error:'请先登录组织账号'});
    if(!['GET','HEAD','OPTIONS'].includes(req.method)&&!req.get('authorization')&&req.get('origin')!==origin)return res.status(403).json({error:'请求来源无效'});
    req.account=user;req.organizationUser=user.selected_role==='platform_admin'||!user.selected_role?null:user;req.organizationPermissions=req.organizationUser?await permissions(user):[];
    if(user.client_type==='web'&&accountCookie(req))res.set('Set-Cookie',persistentAccountCookie(accountCookie(req)));
    if(user.must_change_password&&!['/session','/change-password','/logout','/logout-all'].includes(req.path))return res.status(403).json({error:'请先修改临时密码'});
    next();
  }));
  const need=(key,fn)=>wrap(async(req,res)=>{if(!req.organizationPermissions.includes(key))fail('没有此操作权限',403);return fn(req,res);});
  app.get('/api/v1/identity/session',wrap(async(req,res)=>{const u=req.account;res.json({user:{id:u.user_id,displayName:u.display_name||'用户',phone:u.phone,role:u.selected_role,classId:u.class_id,studentNumber:u.student_number,teacherSubjects:u.teacher_subjects||[],organizationId:u.organization_id,organizationName:u.organization_name,mustChangePassword:u.must_change_password},roles:await roleOptions(u.account_id,u.is_platform_admin),permissions:u.must_change_password?['profile.change_password']:req.organizationPermissions,subjectCatalog:await loadSubjectCatalog(db)});}));
  app.post('/api/v1/identity/select-role',wrap(async(req,res)=>{
    const u=req.account,options=await roleOptions(u.account_id,u.is_platform_admin),membershipId=req.body?.membershipId||null;
    if(u.parent_token_hash||u.selected_role)fail('请从账号登录页选择身份',403);
    const selected=options.find(x=>membershipId?x.membership_id===membershipId:x.role==='platform_admin'&&req.body?.role==='platform_admin');
    if(!selected)fail('该角色不可用',403);
    const raw=crypto.randomBytes(32).toString('hex'),ip=clientIp(req),old=req.body?.previousToken;
    const client=await db.connect();try{await client.query('BEGIN');
      await client.query(`INSERT INTO account_sessions(token_hash,account_id,selected_user_id,selected_role,client_type,login_ip,parent_token_hash)
        VALUES($1,$2,$3,$4,$5,$6,$7)`, [accountTokenHash(raw),u.account_id,selected.membership_id,selected.role,u.client_type,ip,u.token_hash]);
      if(typeof old==='string'&&/^[a-f0-9]{64}$/i.test(old))await client.query('DELETE FROM account_sessions WHERE token_hash=$1 AND account_id=$2 AND parent_token_hash=$3',[accountTokenHash(old),u.account_id,u.token_hash]);
      await client.query('INSERT INTO account_role_events(id,account_id,membership_id,role,login_ip) VALUES($1,$2,$3,$4,$5)',[uuid(),u.account_id,selected.membership_id,selected.role,ip]);
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.json({ok:true,role:selected.role,roleToken:raw});
  }));
  app.get('/api/v1/identity/dashboard',need('portal.view',async(req,res)=>{
    const u=req.organizationUser;
    if(u.role!=='teacher')return res.json({role:u.role,school:u.organization_name,available:false});
    const classes=await query(`SELECT c.id,c.name,g.name AS grade_name,tc.is_homeroom,
      (SELECT count(*)::int FROM organization_users s WHERE s.organization_id=$1 AND s.class_id=c.id AND s.role='student' AND s.student_number IS NOT NULL) AS student_count
      FROM organization_teacher_classes tc JOIN organization_classes c ON c.id=tc.class_id AND c.organization_id=tc.organization_id
      JOIN organization_grades g ON g.id=c.grade_id WHERE tc.organization_id=$1 AND tc.teacher_id=$2 ORDER BY g.name,c.name`,[u.organization_id,u.user_id]);
    const cycleCounts=await query(`SELECT status,count(*)::int AS count FROM teaching_cycles t WHERE t.organization_id=$1 AND t.created_by=$2 AND t.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM organization_teacher_classes tc WHERE tc.organization_id=t.organization_id AND tc.teacher_id=$2 AND tc.class_id=t.class_id)
      GROUP BY status`,[u.organization_id,u.user_id]);
    const counts=Object.fromEntries(cycleCounts.map(c=>[c.status,c.count]));
    const activity=app.locals.classWorkspaceStats?await app.locals.classWorkspaceStats(classes.map(c=>c.id)):{homeworkDesigns:0,markingCases:0,markedPages:0,essayDrafts:0,talkNotes:0};
    res.json({role:'teacher',school:u.organization_name,classes,studentCount:classes.reduce((n,c)=>n+c.student_count,0),cycleCounts:counts,
      growth:{teachingNotes:Object.values(counts).reduce((n,v)=>n+v,0),lessonAdjustments:(counts.implemented||0)+(counts.rechecked||0),rechecked:counts.rechecked||0,homeroomClasses:classes.filter(c=>c.is_homeroom).length,
        ...activity,lessonPlans:null,homeworkAssigned:null,examsCreated:null,homeworkSubmitted:null,examsSubmitted:null},asOf:new Date().toISOString()});
  }));
  app.get('/api/v1/identity/student-dashboard',need('portal.view',async(req,res)=>{
    const u=req.organizationUser;if(u.role!=='student')fail('此页面仅供学生使用',403);
    const context=(await query(`SELECT c.name AS class_name,g.name AS grade_name FROM organization_classes c
      JOIN organization_grades g ON g.id=c.grade_id AND g.organization_id=c.organization_id
      WHERE c.organization_id=$1 AND c.id=$2`,[u.organization_id,u.class_id]))[0]||null;
    res.json({role:'student',school:u.organization_name,class:context,
      growth:{homeworkCompleted:null,examsCompleted:null,revisionsCompleted:null,learningDays:null},asOf:new Date().toISOString()});
  }));
  app.get('/api/v1/identity/classes/:classId/students',need('school.roster.view',async(req,res)=>{
    const u=req.organizationUser,classId=req.params.classId;
    if(u.role!=='teacher'||!validUuid(classId))fail('无权查看此班级',403);
    const scope=await query(`SELECT c.id,c.name,g.name AS grade_name FROM organization_teacher_classes tc
      JOIN organization_classes c ON c.id=tc.class_id AND c.organization_id=tc.organization_id JOIN organization_grades g ON g.id=c.grade_id
      WHERE tc.organization_id=$1 AND tc.teacher_id=$2 AND tc.class_id=$3`,[u.organization_id,u.user_id,classId]);
    if(!scope.length)fail('无权查看此班级',403);
    const students=await query(`SELECT id,display_name,student_number FROM organization_users
      WHERE organization_id=$1 AND class_id=$2 AND role='student' AND student_number IS NOT NULL
      ORDER BY student_number NULLS LAST,display_name`,[u.organization_id,classId]);
    res.json({class:scope[0],students});
  }));
  app.post('/api/v1/identity/logout',wrap(async(req,res)=>{await query('DELETE FROM account_sessions WHERE token_hash=$1',[req.account.parent_token_hash||req.account.token_hash]);res.set('Set-Cookie',clearAccountCookie);res.json({ok:true});}));
  app.post('/api/v1/identity/logout-all',wrap(async(req,res)=>{await query('DELETE FROM account_sessions WHERE account_id=$1',[req.account.account_id]);res.set('Set-Cookie',clearAccountCookie);res.json({ok:true});}));
  app.get('/api/v1/identity/devices',wrap(async(req,res)=>{const rows=await query(`SELECT token_hash,client_type,login_ip,created_at,last_seen_at FROM account_sessions
    WHERE account_id=$1 AND parent_token_hash IS NULL AND last_seen_at>now()-interval '15 days' ORDER BY last_seen_at DESC`,[req.account.account_id]);res.json({devices:rows.map(x=>({id:x.token_hash.slice(0,12),clientType:x.client_type,loginIp:x.login_ip,createdAt:x.created_at,lastSeenAt:x.last_seen_at,current:x.token_hash===(req.account.parent_token_hash||req.account.token_hash)}))});}));
  app.post('/api/v1/identity/change-password',wrap(async(req,res)=>{
    const currentPassword=req.body?.currentPassword,newPassword=req.body?.newPassword;
    const user=(await query('SELECT password_hash FROM login_accounts WHERE id=$1',[req.account.account_id]))[0];
    if(!await verifyPassword(currentPassword,user.password_hash))fail('当前密码不正确',401);
    if(newPassword===currentPassword)fail('新密码不能与当前密码相同');
    const nextHash=await hashPassword(newPassword);
    const client=await db.connect();try{await client.query('BEGIN');await client.query('UPDATE login_accounts SET password_hash=$2,must_change_password=false,failed_attempts=0,locked_until=NULL,updated_at=now() WHERE id=$1',[req.account.account_id,nextHash]);await client.query('DELETE FROM account_sessions WHERE account_id=$1',[req.account.account_id]);if(req.organizationUser)await client.query('INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind) VALUES($1,$2,$3,$4,$5)',[uuid(),req.organizationUser.organization_id,req.organizationUser.user_id,'password_changed','user']);await client.query('COMMIT');}catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.set('Set-Cookie',clearAccountCookie);res.json({ok:true,reloginRequired:true});
  }));
  app.get('/api/v1/identity/portal',need('portal.view',async(req,res)=>res.json({message:'组织账号已启用',organization:req.organizationUser.organization_name,role:req.organizationUser.role,permissions:req.organizationPermissions})));
  app.get('/api/v1/identity/structure',need('school.structure.view',async(req,res)=>{
    const [grades,classes]=await Promise.all([query(`SELECT g.id,g.name FROM organization_grades g WHERE g.organization_id=$1 AND ($2<>'teacher' OR EXISTS (SELECT 1 FROM organization_classes c JOIN organization_teacher_classes tc ON tc.class_id=c.id WHERE c.grade_id=g.id AND tc.teacher_id=$3)) ORDER BY g.name`,[req.organizationUser.organization_id,req.organizationUser.role,req.organizationUser.user_id]),query(`SELECT c.id,c.grade_id,c.name FROM organization_classes c WHERE c.organization_id=$1 AND ($2='school_admin' OR $2='leader' OR ($2='teacher' AND EXISTS (SELECT 1 FROM organization_teacher_classes tc WHERE tc.class_id=c.id AND tc.teacher_id=$3))) ORDER BY c.name`,[req.organizationUser.organization_id,req.organizationUser.role,req.organizationUser.user_id])]);res.json({grades,classes});
  }));
  app.get('/api/v1/identity/directory',need('school.directory.view',async(req,res)=>{
    if(req.organizationUser.role==='student')fail('学生账号不能查看成员目录',403);
    const rows=await query(`SELECT u.id,u.display_name,u.role,c.name AS class_name,g.name AS grade_name FROM organization_users u
      LEFT JOIN organization_classes c ON c.id=u.class_id LEFT JOIN organization_grades g ON g.id=c.grade_id
      WHERE u.organization_id=$1 AND u.status='active' AND ($2='school_admin' OR $2='leader' OR ($2='teacher' AND (u.id=$3 OR (u.role='student' AND EXISTS (SELECT 1 FROM organization_teacher_classes tc WHERE tc.teacher_id=$3 AND tc.class_id=u.class_id))))) ORDER BY u.role,u.display_name LIMIT 500`,[req.organizationUser.organization_id,req.organizationUser.role,req.organizationUser.user_id]);res.json({members:rows});
  }));
  mountTeachingCycles(app,{db,need});
  mountSchoolManagement(app,{db,need,uploadAdmission});
  app.use('/api/v1/identity',(_req,res)=>res.status(404).json({error:'功能未开放'}));
}

export function mountOrganizationAdmin(app,{db}){
  const query=(sql,args=[])=>db.query(sql,args).then(r=>r.rows);
  const checkOrg=async id=>{if(!validUuid(id))fail('组织编号无效');const org=(await query('SELECT * FROM organizations WHERE id=$1',[id]))[0];if(!org)fail('组织不存在',404);return org;};
  const audit=(orgId,userId,action)=>query('INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind) VALUES($1,$2,$3,$4,$5)',[uuid(),orgId,userId,action,'platform_admin']);
  const handling=fn=>wrap(async(req,res)=>{try{return await fn(req,res);}catch(e){if(e.code==='23505')fail('该角色、手机号或编号已存在',409);if(e.code==='23503')fail('所选组织、年级或班级不存在',409);throw e;}});
  app.get('/api/v1/admin/organizations',handling(async(_req,res)=>res.json(await query(`SELECT o.id,o.code,o.name,o.kind,o.status,o.created_at,
    (SELECT count(*)::int FROM organization_users u WHERE u.organization_id=o.id) AS user_count,
    COALESCE(s.max_concurrent,20)::int AS ai_concurrency_limit,
    (SELECT count(*)::int FROM worker_school_leases l WHERE l.organization_id=o.id AND l.expires_at>now()) AS ai_active_count
    FROM organizations o LEFT JOIN organization_worker_settings s ON s.organization_id=o.id ORDER BY o.created_at DESC`))));
  app.post('/api/v1/admin/organizations',handling(async(req,res)=>{
    const code='s-'+crypto.randomBytes(8).toString('hex'),name=safeText(req.body?.name,100),kind='school';
    if(!name)fail('请填写学校名称');
    const client=await db.connect();let org;
    try{await client.query('BEGIN');org=(await client.query(`INSERT INTO organizations
      (id,code,name,kind,parent_homework_upload_approved,parent_homework_upload_approved_at)
      VALUES($1,$2,$3,$4,true,now()) RETURNING *`,[uuid(),code,name,kind])).rows[0];
      await ensureDefaultSchoolStructure(client,org.id);
      await client.query(`INSERT INTO organization_role_permissions(organization_id,role,permission_key,allowed)
        SELECT $1,r.role,p.key,CASE WHEN p.key IN ('portal.view','profile.change_password') THEN true
          WHEN p.key='school.structure.view' AND r.role IN ('leader','teacher') THEN true
          WHEN p.key IN ('teaching.cycle.use','grading.use','drafts.use','talks.use','homework.design.use','student.profile.use','student.practice.use') AND r.role='teacher' THEN true ELSE false END
        FROM (VALUES ('school_admin'),('leader'),('teacher'),('student')) AS r(role) CROSS JOIN organization_permissions p`,[org.id]);
      await client.query(`UPDATE organization_role_permissions SET allowed=true WHERE organization_id=$1 AND role='school_admin' AND permission_key IN ('school.structure.view','school.directory.view','school.members.manage','school.roster.manage')`,[org.id]);
      await client.query(`UPDATE organization_role_permissions SET allowed=true WHERE organization_id=$1 AND role='teacher' AND permission_key='school.roster.manage'`,[org.id]);
      await client.query(`UPDATE organization_role_permissions SET allowed=true WHERE organization_id=$1 AND role='teacher' AND permission_key='school.roster.view'`,[org.id]);
      await client.query(`UPDATE organization_role_permissions SET allowed=true WHERE organization_id=$1 AND role='teacher' AND permission_key='school.roster.import'`,[org.id]);
      await client.query('INSERT INTO organization_account_audit(id,organization_id,action,actor_kind) VALUES($1,$2,$3,$4)',[uuid(),org.id,'organization_created','platform_admin']);
      await client.query('INSERT INTO organization_account_audit(id,organization_id,action,actor_kind) VALUES($1,$2,$3,$4)',[uuid(),org.id,'parent_homework_upload_enabled_at_registration','system']);
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.status(201).json(org);
  }));
  app.patch('/api/v1/admin/organizations/:id',handling(async(req,res)=>{await checkOrg(req.params.id);const status=req.body?.status,name=req.body?.name===undefined?null:safeText(req.body.name,100);if(status!==undefined&&!['active','disabled'].includes(status))fail('状态无效');if(name!==null&&!name)fail('学校名称不能为空');if(status===undefined&&name===null)fail('没有可更新的字段');const row=(await query('UPDATE organizations SET status=COALESCE($2,status),name=COALESCE($3,name) WHERE id=$1 RETURNING *',[req.params.id,status??null,name]))[0];if(status==='disabled')await query('DELETE FROM account_sessions WHERE selected_user_id IN (SELECT id FROM organization_users WHERE organization_id=$1)',[row.id]);await audit(row.id,null,'organization_updated');res.json(row);}));
  app.patch('/api/v1/admin/organizations/:id/ai-concurrency',handling(async(req,res)=>{
    const limit=req.body?.maxConcurrent;
    if(!Number.isInteger(limit)||limit<1||limit>100)fail('每校并发数须为 1 至 100 的整数');
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const org=(await client.query('SELECT id FROM organizations WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
      if(!org)fail('学校不存在',404);
      await client.query(`INSERT INTO organization_worker_settings(organization_id,max_concurrent)
        VALUES($1,$2) ON CONFLICT(organization_id) DO UPDATE
        SET max_concurrent=excluded.max_concurrent,updated_at=now()`,[org.id,limit]);
      await client.query(`INSERT INTO organization_account_audit(id,organization_id,action,actor_kind)
        VALUES($1,$2,'ai_concurrency_updated','platform_admin')`,[uuid(),org.id]);
      await client.query('COMMIT');res.json({organizationId:org.id,maxConcurrent:limit});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  }));
  app.get('/api/v1/admin/organizations/:id/structure',handling(async(req,res)=>{await checkOrg(req.params.id);const [grades,classes]=await Promise.all([query('SELECT * FROM organization_grades WHERE organization_id=$1 ORDER BY name',[req.params.id]),query('SELECT * FROM organization_classes WHERE organization_id=$1 ORDER BY name',[req.params.id])]);res.json({grades,classes});}));
  app.post('/api/v1/admin/organizations/:id/grades',handling(async(req,res)=>{await checkOrg(req.params.id);const name=safeText(req.body?.name,50);if(!name)fail('请填写年级名称');const row=(await query('INSERT INTO organization_grades(id,organization_id,name) VALUES($1,$2,$3) RETURNING *',[uuid(),req.params.id,name]))[0];await audit(req.params.id,null,'grade_created');res.status(201).json(row);}));
  app.post('/api/v1/admin/organizations/:id/classes',handling(async(req,res)=>{await checkOrg(req.params.id);const name=safeText(req.body?.name,50),gradeId=req.body?.gradeId;if(!name||!validUuid(gradeId))fail('请选择年级并填写班级');const row=(await query('INSERT INTO organization_classes(id,organization_id,grade_id,name) VALUES($1,$2,$3,$4) RETURNING *',[uuid(),req.params.id,gradeId,name]))[0];await audit(req.params.id,null,'class_created');res.status(201).json(row);}));
  app.get('/api/v1/admin/users',handling(async(req,res)=>{await checkOrg(req.query.organizationId);const classId=req.query.classId||null;if(classId&&(!validUuid(classId)||!(await query('SELECT id FROM organization_classes WHERE organization_id=$1 AND id=$2',[req.query.organizationId,classId])).length))fail('班级不属于当前学校',409);const users=await query(`SELECT u.id,u.organization_id,u.class_id,u.phone,u.display_name,u.role,u.student_number,u.teacher_subjects,u.status,a.must_change_password,u.created_at,(u.account_id IS NOT NULL) AS login_provisioned,c.name AS class_name,g.name AS grade_name,
      COALESCE((SELECT json_agg(json_build_object('classId',tc.class_id,'isHomeroom',tc.is_homeroom,'className',tc_c.name)) FROM organization_teacher_classes tc JOIN organization_classes tc_c ON tc_c.id=tc.class_id WHERE tc.teacher_id=u.id),'[]'::json) AS teacher_classes
      FROM organization_users u LEFT JOIN login_accounts a ON a.id=u.account_id LEFT JOIN organization_classes c ON c.id=u.class_id LEFT JOIN organization_grades g ON g.id=c.grade_id WHERE u.organization_id=$1 AND ($2::uuid IS NULL OR u.class_id=$2 OR EXISTS (SELECT 1 FROM organization_teacher_classes tc WHERE tc.teacher_id=u.id AND tc.class_id=$2)) ORDER BY u.role,u.student_number NULLS LAST,u.created_at DESC`,[req.query.organizationId,classId]);res.json(users);}));
  app.get('/api/v1/admin/accounts/lookup',handling(async(req,res)=>{
    const phone=safeText(req.query.phone,20);if(!validPhone(phone))fail('请填写有效手机号');
    const account=(await query('SELECT id,is_platform_admin FROM login_accounts WHERE phone=$1',[phone]))[0];
    if(!account)return res.json({exists:false});
    const memberships=await query(`SELECT u.display_name,u.role,o.name AS school FROM organization_users u
      JOIN organizations o ON o.id=u.organization_id WHERE u.account_id=$1 ORDER BY o.name,u.role`,[account.id]);
    res.json({exists:true,accountId:account.id,platformAdmin:account.is_platform_admin,memberships});
  }));
  app.post('/api/v1/admin/users',handling(async(req,res)=>{
    const organizationId=req.body?.organizationId,org=await checkOrg(organizationId);if(org.status!=='active')fail('组织已停用',409);
    const phone=safeText(req.body?.phone,20),name=safeText(req.body?.displayName,80),role=req.body?.role,classId=req.body?.classId||null;
    if(!validPhone(phone)||!name||!['teacher','school_admin','leader'].includes(role))fail('请填写有效手机号、姓名和角色');
    if(classId)fail('非学生账号不可使用学生班级字段');
    let classIds=[],homeroomClassIds=[],teacherSubjects=[];
    if(role==='teacher'){
      teacherSubjects=parseTeacherSubjects(req.body?.teacherSubjects,await loadSubjectCatalog(db));if(!teacherSubjects)fail('请选择已开放的负责科目');
      classIds=[...new Set(req.body?.classIds||[])];homeroomClassIds=[...new Set(req.body?.homeroomClassIds||[])];
      if(!Array.isArray(req.body?.classIds)||!classIds.length||classIds.some(x=>!validUuid(x))||homeroomClassIds.some(x=>!classIds.includes(x)))fail('教师必须选择负责班级');
      const found=await query('SELECT id FROM organization_classes WHERE organization_id=$1 AND id=ANY($2::uuid[])',[organizationId,classIds]);if(found.length!==classIds.length)fail('负责班级不属于当前学校',403);
    }
    const client=await db.connect();let user,temporary=null,existingAccount=false;
    try{await client.query('BEGIN');
      let account=(await client.query('SELECT id FROM login_accounts WHERE phone=$1 FOR UPDATE',[phone])).rows[0];
      existingAccount=!!account;
      if(existingAccount&&req.body?.confirmedAccountId!==account.id)fail('该手机号已有账号，请先核对身份并确认关联',409);
      if(!account){temporary=temporaryPassword();account=(await client.query('INSERT INTO login_accounts(id,phone,password_hash) VALUES($1,$2,$3) RETURNING id',[uuid(),phone,await hashPassword(temporary)])).rows[0];}
      user=(await client.query(`INSERT INTO organization_users(id,organization_id,login_name,phone,account_id,display_name,role,password_hash,teacher_subjects)
        VALUES($1,$2,$3,$4,$5,$6,$7,'account-managed',$8) RETURNING id,organization_id,phone,display_name,role,status,teacher_subjects`,[uuid(),organizationId,'u'+crypto.randomBytes(12).toString('hex'),phone,account.id,name,role,teacherSubjects])).rows[0];
      if(role==='teacher'){
        await grantTeacherSubjectPermissions(client,user.id,teacherSubjects);
        await ensureTeacherTalkRatingDefaults(client,user.id);
      }
      for(const cid of classIds)await client.query('INSERT INTO organization_teacher_classes(organization_id,teacher_id,class_id,is_homeroom) VALUES($1,$2,$3,$4)',[organizationId,user.id,cid,homeroomClassIds.includes(cid)]);
      await client.query('INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind) VALUES($1,$2,$3,$4,$5)',[uuid(),organizationId,user.id,'user_created','platform_admin']);
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.status(201).json({...user,temporaryPassword:temporary,existingAccount});
  }));
  app.patch('/api/v1/admin/users/:id/teacher-profile',handling(async(req,res)=>{
    if(!validUuid(req.params.id))fail('教师编号无效');
    const name=safeText(req.body?.displayName,80),phone=safeText(req.body?.phone,20),status=req.body?.status,teacherSubjects=parseTeacherSubjects(req.body?.teacherSubjects,await loadSubjectCatalog(db));
    if(!name||!validPhone(phone)||!['active','disabled'].includes(status))fail('请填写姓名、有效手机号及账号状态');
    if(!teacherSubjects)fail('请选择已开放的负责科目');
    if(!Array.isArray(req.body?.classIds)||!Array.isArray(req.body?.homeroomClassIds))fail('请选择负责班级');
    const classIds=[...new Set(req.body.classIds)],homeroomIds=[...new Set(req.body.homeroomClassIds)];
    if(!classIds.length||classIds.some(x=>!validUuid(x))||homeroomIds.some(x=>!classIds.includes(x)))fail('班主任班级必须包含在负责班级中');
    const client=await db.connect();let updated,phoneChanged=false;
    try{
      await client.query('BEGIN');
      const teacher=(await client.query("SELECT id,organization_id,account_id,phone FROM organization_users WHERE id=$1 AND role='teacher' FOR UPDATE",[req.params.id])).rows[0];
      if(!teacher)fail('教师不存在',404);
      const found=(await client.query('SELECT id FROM organization_classes WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',[teacher.organization_id,classIds])).rows;
      if(found.length!==classIds.length)fail('负责班级不属于教师所在学校',403);
      if(homeroomIds.length){
        const occupied=(await client.query('SELECT class_id FROM organization_teacher_classes WHERE class_id=ANY($1::uuid[]) AND is_homeroom=true AND teacher_id<>$2 LIMIT 1',[homeroomIds,teacher.id])).rows[0];
        if(occupied)fail('所选班级已有其他班主任，请先调整原班主任',409);
      }
      phoneChanged=phone!==teacher.phone;
      if(phoneChanged){
        if(req.body?.confirmGlobalPhoneChange!==true)fail('修改手机号会改变此人的全部身份登录号码，请先确认',409);
        if(!teacher.account_id)fail('旧账号须重新注册',409);
        if((await client.query('SELECT id FROM login_accounts WHERE phone=$1',[phone])).rowCount)fail('该手机号已有账号，请通过添加角色关联',409);
        await client.query('UPDATE login_accounts SET phone=$2,updated_at=now() WHERE id=$1',[teacher.account_id,phone]);
        await client.query('UPDATE organization_users SET phone=$2 WHERE account_id=$1',[teacher.account_id,phone]);
        await client.query('DELETE FROM account_sessions WHERE account_id=$1',[teacher.account_id]);
      }
      updated=(await client.query('UPDATE organization_users SET display_name=$2,status=$3,teacher_subjects=$4,updated_at=now() WHERE id=$1 RETURNING id,organization_id,display_name,phone,role,status,teacher_subjects',[teacher.id,name,status,teacherSubjects])).rows[0];
      await grantTeacherSubjectPermissions(client,teacher.id,teacherSubjects);
      await client.query('DELETE FROM organization_teacher_classes WHERE teacher_id=$1',[teacher.id]);
      for(const classId of classIds)await client.query('INSERT INTO organization_teacher_classes(organization_id,teacher_id,class_id,is_homeroom) VALUES($1,$2,$3,$4)',[teacher.organization_id,teacher.id,classId,homeroomIds.includes(classId)]);
      if(status==='disabled')await client.query('DELETE FROM account_sessions WHERE selected_user_id=$1',[teacher.id]);
      await client.query('INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind) VALUES($1,$2,$3,$4,$5)',[uuid(),teacher.organization_id,teacher.id,'teacher_profile_updated','platform_admin']);
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.json({...updated,phoneChanged});
  }));
  app.patch('/api/v1/admin/users/:id',handling(async(req,res)=>{
    if(!validUuid(req.params.id))fail('账号编号无效');
    const status=req.body?.status,name=req.body?.displayName===undefined?null:safeText(req.body.displayName,80);
    const number=req.body?.studentNumber===undefined?null:rosterNumber(req.body.studentNumber);
    const classId=req.body?.classId===undefined?null:req.body.classId;
    const phone=req.body?.phone===undefined?undefined:safeText(req.body.phone,20);
    if(status!==undefined&&!['active','disabled'].includes(status))fail('状态无效');
    if(name!==null&&!name)fail('姓名不能为空');
    if(req.body?.studentNumber!==undefined&&number===null)fail('学号须为不带前导零的 1—40 位数字');
    if(classId!==null&&!validUuid(classId))fail('班级编号无效');
    if(phone!==undefined&&!validPhone(phone))fail('请填写有效手机号');
    if(status===undefined&&name===null&&number===null&&classId===null&&phone===undefined)fail('没有可更新的字段');
    const current=(await query('SELECT role,organization_id,phone,account_id FROM organization_users WHERE id=$1',[req.params.id]))[0];
    if(!current)fail('账号不存在',404);
    if(current.role==='student'&&status==='active'&&!current.account_id)fail('请先为名册学生关联手机号',409);
    if(current.role==='student'&&phone!==undefined&&!current.account_id)fail('请先开通学生账号');
    if(current.role!=='student'&&(number!==null||classId!==null))fail('学号和学生班级仅适用于学生');
    if(classId&&!(await query('SELECT id FROM organization_classes WHERE organization_id=$1 AND id=$2',[current.organization_id,classId])).length)fail('班级不属于学生所在学校',403);
    const client=await db.connect();let row;
    try{await client.query('BEGIN');
      if(phone!==undefined&&phone!==current.phone){
        if(!current.account_id)fail('旧账号须重新注册',409);
        if((await client.query('SELECT id FROM login_accounts WHERE phone=$1',[phone])).rowCount)fail('该手机号已有账号，请通过添加角色关联',409);
        await client.query('UPDATE login_accounts SET phone=$2,updated_at=now() WHERE id=$1',[current.account_id,phone]);
        await client.query('UPDATE organization_users SET phone=$2 WHERE account_id=$1',[current.account_id,phone]);
        await client.query('DELETE FROM account_sessions WHERE account_id=$1',[current.account_id]);
      }
      row=(await client.query('UPDATE organization_users SET status=COALESCE($2,status),display_name=COALESCE($3,display_name),student_number=COALESCE($4,student_number),class_id=COALESCE($5,class_id),phone=COALESCE($6,phone),updated_at=now() WHERE id=$1 RETURNING id,organization_id,display_name,phone,role,status',[req.params.id,status??null,name,number,classId,phone??null])).rows[0];
      if(status==='disabled')await client.query('DELETE FROM account_sessions WHERE selected_user_id=$1',[row.id]);
      await client.query('INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind) VALUES($1,$2,$3,$4,$5)',[uuid(),row.organization_id,row.id,'user_updated','platform_admin']);
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.json(row);
  }));
  app.put('/api/v1/admin/users/:id/classes',handling(async(req,res)=>{
    if(!validUuid(req.params.id))fail('教师编号无效');const classIds=[...new Set(req.body?.classIds||[])],homeroomIds=[...new Set(req.body?.homeroomClassIds||[])];
    if(!Array.isArray(req.body?.classIds)||!classIds.length||classIds.some(x=>!validUuid(x))||homeroomIds.some(x=>!classIds.includes(x)))fail('请选择负责班级');
    const client=await db.connect();try{await client.query('BEGIN');const teacher=(await client.query("SELECT id,organization_id FROM organization_users WHERE id=$1 AND role='teacher' FOR UPDATE",[req.params.id])).rows[0];if(!teacher)fail('教师不存在',404);
      const found=(await client.query('SELECT id FROM organization_classes WHERE organization_id=$1 AND id=ANY($2::uuid[])',[teacher.organization_id,classIds])).rows;if(found.length!==classIds.length)fail('班级不属于教师所在学校',403);
      await client.query('DELETE FROM organization_teacher_classes WHERE teacher_id=$1',[teacher.id]);for(const cid of classIds)await client.query('INSERT INTO organization_teacher_classes(organization_id,teacher_id,class_id,is_homeroom) VALUES($1,$2,$3,$4)',[teacher.organization_id,teacher.id,cid,homeroomIds.includes(cid)]);
      await client.query('INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind) VALUES($1,$2,$3,$4,$5)',[uuid(),teacher.organization_id,teacher.id,'teacher_classes_changed','platform_admin']);await client.query('COMMIT');res.json({ok:true});
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
  }));
  app.post('/api/v1/admin/users/:id/activate-student',handling(async(req,res)=>{
    if(!validUuid(req.params.id))fail('学生编号无效');
    const phone=safeText(req.body?.phone,20);if(!validPhone(phone))fail('请填写有效手机号');
    const client=await db.connect();let temporary=null,student,existingAccount=false;
    try{await client.query('BEGIN');
      student=(await client.query("SELECT id,organization_id,account_id FROM organization_users WHERE id=$1 AND role='student' FOR UPDATE",[req.params.id])).rows[0];
      if(!student)fail('名册学生不存在',404);
      if(student.account_id)fail('学生账号已经开通',409);
      let account=(await client.query('SELECT id FROM login_accounts WHERE phone=$1 FOR UPDATE',[phone])).rows[0];existingAccount=!!account;
      if(existingAccount&&req.body?.confirmedAccountId!==account.id)fail('该手机号已有账号，请先核对身份并确认关联',409);
      if(!account){temporary=temporaryPassword();account=(await client.query('INSERT INTO login_accounts(id,phone,password_hash) VALUES($1,$2,$3) RETURNING id',[uuid(),phone,await hashPassword(temporary)])).rows[0];}
      await client.query("UPDATE organization_users SET account_id=$2,phone=$3,password_hash='account-managed',status='active',updated_at=now() WHERE id=$1",[student.id,account.id,phone]);
      await client.query('INSERT INTO organization_account_audit(id,organization_id,user_id,action,actor_kind) VALUES($1,$2,$3,$4,$5)',[uuid(),student.organization_id,student.id,'student_account_activated','platform_admin']);
      await client.query('COMMIT');
    }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
    res.json({id:student.id,phone,temporaryPassword:temporary,existingAccount});
  }));
  app.post('/api/v1/admin/users/:id/reset-password',handling(async(req,res)=>{if(!validUuid(req.params.id))fail('账号编号无效');const row=(await query('SELECT id,organization_id,account_id,phone,display_name FROM organization_users WHERE id=$1',[req.params.id]))[0];if(!row)fail('账号不存在',404);if(!row.account_id)fail('名册学生尚未开通登录',409);const temporary=temporaryPassword(),passwordHash=await hashPassword(temporary);await query('UPDATE login_accounts SET password_hash=$2,must_change_password=true,failed_attempts=0,locked_until=NULL,updated_at=now() WHERE id=$1',[row.account_id,passwordHash]);await query('DELETE FROM account_sessions WHERE account_id=$1',[row.account_id]);await audit(row.organization_id,row.id,'password_reset');res.json({...row,temporaryPassword:temporary});}));
  app.get('/api/v1/admin/organizations/:id/permissions',handling(async(req,res)=>{await checkOrg(req.params.id);const [catalog,grants]=await Promise.all([query('SELECT key,title,description,implemented FROM organization_permissions ORDER BY key'),query('SELECT role,permission_key,allowed FROM organization_role_permissions WHERE organization_id=$1',[req.params.id])]);res.json({catalog,grants});}));
  app.put('/api/v1/admin/organizations/:id/permissions/:role/:key',handling(async(req,res)=>{await checkOrg(req.params.id);if(!roles.has(req.params.role)||typeof req.body?.allowed!=='boolean')fail('权限设置无效');const permission=(await query('SELECT * FROM organization_permissions WHERE key=$1',[req.params.key]))[0];if(!permission||!permission.implemented)fail('该功能尚未开放授权',409);if(critical.has(permission.key)&&!req.body.allowed)fail('修改密码权限不能关闭');if(req.body.allowed&&!roleCanUse(req.params.role,permission.key))fail('该角色不能使用此功能',409);const row=(await query(`INSERT INTO organization_role_permissions(organization_id,role,permission_key,allowed) VALUES($1,$2,$3,$4)
      ON CONFLICT(organization_id,role,permission_key) DO UPDATE SET allowed=excluded.allowed RETURNING *`,[req.params.id,req.params.role,permission.key,req.body.allowed]))[0];await audit(req.params.id,null,'role_permission_changed');res.json(row);}));
  app.get('/api/v1/admin/users/:id/permissions',handling(async(req,res)=>{if(!validUuid(req.params.id))fail('账号编号无效');const user=(await query('SELECT id,organization_id,role FROM organization_users WHERE id=$1',[req.params.id]))[0];if(!user)fail('账号不存在',404);const overrides=await query('SELECT permission_key,allowed FROM organization_user_permissions WHERE user_id=$1',[user.id]);res.json({user,overrides});}));
  app.put('/api/v1/admin/users/:id/permissions/:key',handling(async(req,res)=>{if(!validUuid(req.params.id))fail('账号编号无效');const user=(await query('SELECT id,organization_id,role FROM organization_users WHERE id=$1',[req.params.id]))[0];if(!user)fail('账号不存在',404);const permission=(await query('SELECT * FROM organization_permissions WHERE key=$1',[req.params.key]))[0];if(!permission||!permission.implemented)fail('该功能尚未开放授权',409);if(critical.has(permission.key)&&req.body?.allowed===false)fail('修改密码权限不能关闭');if(req.body?.allowed!==null&&typeof req.body?.allowed!=='boolean')fail('权限设置无效');if(req.body.allowed===true&&!roleCanUse(user.role,permission.key))fail('该角色不能使用此功能',409);let result;
    if(req.body.allowed===null){await query('DELETE FROM organization_user_permissions WHERE user_id=$1 AND permission_key=$2',[user.id,permission.key]);result={userId:user.id,permissionKey:permission.key,allowed:null};}
    else result=(await query(`INSERT INTO organization_user_permissions(user_id,permission_key,allowed) VALUES($1,$2,$3)
      ON CONFLICT(user_id,permission_key) DO UPDATE SET allowed=excluded.allowed RETURNING *`,[user.id,permission.key,req.body.allowed]))[0];await audit(user.organization_id,user.id,'user_permission_changed');res.json(result);
  }));
  mountRosters(app,{db});
}
