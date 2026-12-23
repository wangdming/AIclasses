export const teacherSubjectOptions=Object.freeze([
  {code:'chinese',name:'语文',available:true,features:['teaching.cycle.use','grading.use','drafts.use','talks.use','homework.assign.use','timed_homework.use']},
  {code:'math',name:'数学',available:false,features:[]},
  {code:'english',name:'英语',available:true,features:['timed_homework.use']}
]);

export const teacherFeaturePermissions=new Set([
  'teaching.cycle.use','grading.use','drafts.use','talks.use','homework.design.use','homework.assign.use','timed_homework.use'
]);

export const chineseTeacherPermissions=Object.freeze([
  'portal.view','profile.change_password','school.structure.view','school.roster.view',
  ...teacherSubjectOptions[0].features
]);

const basicTeacherPermissions=['portal.view','profile.change_password','school.structure.view','school.roster.view'];

export async function loadSubjectCatalog(db){
  const rows=(await db.query(`SELECT s.code,s.name,s.available,s.sort_order,
    COALESCE(array_agg(f.permission_key ORDER BY f.permission_key) FILTER (WHERE f.available),ARRAY[]::text[]) AS features
    FROM platform_subjects s LEFT JOIN platform_subject_features f ON f.subject_code=s.code
    GROUP BY s.code,s.name,s.available,s.sort_order ORDER BY s.sort_order,s.code`)).rows;
  return rows.map(row=>({code:row.code,name:row.name,available:row.available,features:row.features||[]}));
}

export function parseTeacherSubjects(value,catalog=teacherSubjectOptions){
  if(!Array.isArray(value)||value.length===0)return null;
  const subjects=[...new Set(value)];
  if(subjects.some(code=>typeof code!=='string'||!catalog.some(option=>option.code===code&&option.available)))return null;
  return subjects;
}

export function allowedSubjectsForFeature(subjects,key,catalog=teacherSubjectOptions){
  if(!Array.isArray(subjects))return [];
  return catalog.filter(option=>option.available&&subjects.includes(option.code)&&option.features?.includes(key));
}

export function subjectAllowsPermission(subjects,key,catalog=teacherSubjectOptions){
  return !teacherFeaturePermissions.has(key)||allowedSubjectsForFeature(subjects,key,catalog).length>0;
}

export function assertTeacherSubject(subjects,subjectName,key,catalog){
  if(!allowedSubjectsForFeature(subjects,key,catalog).some(option=>option.name===subjectName)){
    throw Object.assign(new Error('未开通该科目的教师功能'),{status:403});
  }
}

export async function grantTeacherSubjectPermissions(client,userId,subjects){
  const catalog=await loadSubjectCatalog(client);
  const features=[...new Set(subjects.flatMap(code=>catalog.find(option=>option.code===code&&option.available)?.features||[]))]
    .filter(key=>teacherFeaturePermissions.has(key));
  const keys=[...basicTeacherPermissions,...features];
  await client.query(`INSERT INTO organization_user_permissions(user_id,permission_key,allowed)
    SELECT $1,p.key,true FROM organization_permissions p
    WHERE p.key=ANY($2::text[]) AND p.implemented=true
    ON CONFLICT (user_id,permission_key) DO UPDATE SET allowed=true`,[userId,keys]);
}
