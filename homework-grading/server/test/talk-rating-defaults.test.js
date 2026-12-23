import test from 'node:test';
import assert from 'node:assert/strict';
import {ensureTeacherTalkRatingDefaults,defaultTeacherTalkRatingItems} from '../src/talk-rating-defaults.js';
import {mountOrganizationAdmin} from '../src/identity.js';
import {mountSchoolManagement} from '../src/school-management.js';

const school='11111111-1111-4111-8111-111111111111';
const teacher='22222222-2222-4222-8222-222222222222';
const account='33333333-3333-4333-8333-333333333333';
const klass='44444444-4444-4444-8444-444444444444';
const rows=value=>({rows:value,rowCount:value.length});
const catalog=[{code:'chinese',name:'语文',available:true,features:['talks.use']}];

test('默认项按教师身份写入，重复写入不重置教师已删除的项目',async()=>{
  const seen=[];
  const client={query:async(sql,args)=>{seen.push({sql,args});return {rowCount:3};}};
  assert.equal(await ensureTeacherTalkRatingDefaults(client,teacher),3);
  assert.deepEqual(seen[0].args,[teacher,['academic','attitude','discipline','health'],['学习成绩','学习态度','遵守纪律','身心健康']]);
  assert.match(seen[0].sql,/WHERE EXISTS \(SELECT 1 FROM public\.organization_users WHERE id=\$1 AND role='teacher'\)/);
  assert.match(seen[0].sql,/ON CONFLICT\(created_by,key\) DO NOTHING/);
  assert.equal(defaultTeacherTalkRatingItems.length,4);
});

function registrationFixture(kind){
  const routes=new Map(),queries=[];
  const query=async(sql,args=[])=>{
    queries.push({sql,args});
    if(sql.startsWith('SELECT * FROM organizations'))return rows([{id:school,status:'active'}]);
    if(sql.startsWith('SELECT s.code,s.name,s.available,s.sort_order'))return rows(catalog);
    if(sql.startsWith('SELECT id FROM organization_classes'))return rows([{id:klass}]);
    if(sql==='BEGIN'||sql==='COMMIT'||sql==='ROLLBACK')return rows([]);
    if(sql.startsWith('SELECT id FROM login_accounts'))return rows([{id:account}]);
    if(sql.startsWith('INSERT INTO organization_users'))return rows([{id:teacher,organization_id:school,phone:'13900000001',display_name:'教师',role:'teacher',status:'active',teacher_subjects:['chinese']}]);
    if(sql.startsWith('INSERT INTO public.teacher_talk_rating_items'))return rows(defaultTeacherTalkRatingItems.map(([key])=>({key})));
    if(sql.startsWith('INSERT INTO organization_user_permissions')||sql.startsWith('INSERT INTO organization_teacher_classes')||sql.startsWith('INSERT INTO organization_account_audit'))return rows([]);
    throw new Error(`Unexpected SQL: ${sql}`);
  };
  const db={query,connect:async()=>({query,release(){}})};
  const app={locals:{},get(){},post(path,fn){routes.set(path,fn);},put(){},patch(){},delete(){}};
  if(kind==='platform')mountOrganizationAdmin(app,{db});
  else mountSchoolManagement(app,{db,need:(_key,handler)=>handler});
  const path=kind==='platform'?'/api/v1/admin/users':'/api/v1/identity/manage/teachers';
  const body=kind==='platform'?{organizationId:school,role:'teacher',phone:'13900000001',displayName:'教师',classIds:[klass],homeroomClassIds:[],teacherSubjects:['chinese'],confirmedAccountId:account}:
    {phone:'13900000001',displayName:'教师',classIds:[klass],homeroomClassIds:[],teacherSubjects:['chinese'],confirmedAccountId:account};
  return {queries,invoke:()=>new Promise(resolve=>{
    const response={statusCode:200,status(code){this.statusCode=code;return this;},json(value){resolve({status:this.statusCode,value});}};
    routes.get(path)({body,organizationUser:{organization_id:school,user_id:teacher,role:'school_admin'}},response);
  })};
}

for(const kind of ['platform','school'])test(`${kind} 创建教师身份时在提交事务前写入四项`,async()=>{
  const {queries,invoke}=registrationFixture(kind),result=await invoke();
  assert.equal(result.status,201);
  const insert=queries.findIndex(({sql})=>sql.startsWith('INSERT INTO public.teacher_talk_rating_items'));
  const commit=queries.findIndex(({sql})=>sql==='COMMIT');
  assert.ok(insert>0&&commit>insert);
  assert.deepEqual(queries[insert].args[0],teacher);
});
