import test from 'node:test';
import assert from 'node:assert/strict';
import {mountSchoolManagement} from '../src/school-management.js';

const school='11111111-1111-4111-8111-111111111111';
const teacher='22222222-2222-4222-8222-222222222222';
const foreignTeacher='33333333-3333-4333-8333-333333333333';
const account='44444444-4444-4444-8444-444444444444';
const klass='55555555-5555-4555-8555-555555555555';
const rows=value=>({rows:value,rowCount:value.length});

function fixture(query){
  const routes=new Map(),app={locals:{},get(p,h){routes.set(`GET ${p}`,h);},post(p,h){routes.set(`POST ${p}`,h);},put(p,h){routes.set(`PUT ${p}`,h);},patch(p,h){routes.set(`PATCH ${p}`,h);},delete(p,h){routes.set(`DELETE ${p}`,h);}};
  const db={query:async(sql,args)=>query(sql,args,false),connect:async()=>({query:async(sql,args)=>query(sql,args,true),release(){}})};
  mountSchoolManagement(app,{db,need:(_key,handler)=>handler});
  async function call(method,path,{id,body}={}){const response={statusCode:200,status(code){this.statusCode=code;return this;},json(value){this.body=value;return this;}};await routes.get(`${method} ${path}`)({organizationUser:{organization_id:school,user_id:teacher,role:'school_admin'},params:{id},body:body||{},query:{}},response);return response;}
  return {call};
}

test('学校管理员不能编辑另一学校的老师',async()=>{
  let wrote=false;
  const {call}=fixture(async(sql,args)=>{
    if(sql.startsWith('SELECT s.code,s.name,s.available,s.sort_order'))return rows([{code:'chinese',name:'语文',available:true,features:['teaching.cycle.use','grading.use','drafts.use','talks.use','homework.design.use']}]);
    if(['BEGIN','ROLLBACK'].includes(sql))return rows([]);
    if(sql.startsWith("SELECT id,account_id,phone FROM organization_users")){assert.deepEqual(args,[school,foreignTeacher]);return rows([]);}
    wrote=true;throw new Error(`unexpected query: ${sql}`);
  });
  const result=await call('PATCH','/api/v1/identity/manage/teachers/:id/profile',{id:foreignTeacher,body:{displayName:'外校老师',phone:'13900000001',status:'active',classIds:[klass],homeroomClassIds:[],teacherSubjects:['chinese']}});
  assert.equal(result.statusCode,404);assert.equal(wrote,false);
});

test('学校管理员成员列表使用连续的 SQL 参数',async()=>{
  const {call}=fixture(async(sql,args)=>{
    assert.match(sql,/\$2::uuid IS NULL/);
    assert.doesNotMatch(sql,/\$3/);
    assert.deepEqual(args,[school,null]);
    return rows([]);
  });
  const result=await call('GET','/api/v1/identity/manage/members');
  assert.equal(result.statusCode,200);
  assert.deepEqual(result.body,{members:[]});
});

test('学校管理员不能重置具有超级管理员身份的统一账号密码',async()=>{
  let changed=false,rolledBack=false;
  const {call}=fixture(async(sql,args)=>{
    if(sql==='BEGIN')return rows([]);
    if(sql==='ROLLBACK'){rolledBack=true;return rows([]);}
    if(sql.startsWith("SELECT id,phone,account_id FROM organization_users")){assert.deepEqual(args,[school,teacher]);return rows([{id:teacher,phone:'13900000001',account_id:account}]);}
    if(sql.startsWith('SELECT is_platform_admin FROM login_accounts')){assert.deepEqual(args,[account]);return rows([{is_platform_admin:true}]);}
    changed=true;throw new Error(`unexpected query: ${sql}`);
  });
  const result=await call('POST','/api/v1/identity/manage/teachers/:id/reset-password',{id:teacher});
  assert.equal(result.statusCode,403);assert.equal(changed,false);assert.equal(rolledBack,true);
});

test('学校管理员删除已开通学生时只撤销该学生角色和设备会话',async()=>{
  let deleted=false,revoked=false;
  const {call}=fixture(async(sql,args)=>{
    if(['BEGIN','COMMIT'].includes(sql))return rows([]);
    if(sql.startsWith("SELECT id,class_id,account_id FROM organization_users")){assert.deepEqual(args,[school,teacher]);return rows([{id:teacher,class_id:klass,account_id:account}]);}
    if(sql.startsWith('SELECT id FROM organization_classes'))return rows([{id:klass}]);
    if(sql.startsWith('SELECT EXISTS (SELECT 1 FROM public.teaching_cycles'))return rows([{occupied:false}]);
    if(sql.includes("set_config('wswy.classes'")){assert.deepEqual(args,[klass]);return rows([]);}
    if(sql.startsWith('SELECT EXISTS (SELECT 1 FROM workspace.homework_designs'))return rows([{occupied:false}]);
    if(sql.startsWith('DELETE FROM account_sessions')){revoked=true;assert.deepEqual(args,[teacher]);return rows([]);}
    if(sql.startsWith('DELETE FROM organization_users')){deleted=true;assert.deepEqual(args,[school,teacher]);return rows([]);}
    if(sql.startsWith('INSERT INTO organization_account_audit'))return rows([]);
    throw new Error(`unexpected query: ${sql}`);
  });
  const result=await call('DELETE','/api/v1/identity/manage/students/:id',{id:teacher});
  assert.equal(result.statusCode,200);assert.equal(deleted,true);assert.equal(revoked,true);
});

test('学校管理员不能清空有教学记录的班级名册',async()=>{
  let deleted=false;
  const {call}=fixture(async(sql,args)=>{
    if(sql.startsWith('SELECT c.id FROM organization_classes'))return rows([{id:klass}]);
    if(['BEGIN','ROLLBACK'].includes(sql))return rows([]);
    if(sql.startsWith('SELECT id FROM organization_classes'))return rows([{id:klass}]);
    if(sql.startsWith('SELECT EXISTS (SELECT 1 FROM public.teaching_cycles')){assert.deepEqual(args,[school,klass]);return rows([{occupied:true}]);}
    deleted=true;throw new Error(`unexpected query: ${sql}`);
  });
  const result=await call('DELETE','/api/v1/identity/manage/classes/:id/students',{id:klass});
  assert.equal(result.statusCode,409);assert.equal(deleted,false);
});

test('学校管理员不能为另一学校学生开通登录',async()=>{
  let wrote=false;
  const {call}=fixture(async(sql,args)=>{
    if(['BEGIN','ROLLBACK'].includes(sql))return rows([]);
    if(sql.startsWith("SELECT id,account_id FROM organization_users")){assert.deepEqual(args,[school,teacher]);return rows([]);}
    wrote=true;throw new Error(`unexpected query: ${sql}`);
  });
  const result=await call('POST','/api/v1/identity/manage/students/:id/activate',{id:teacher,body:{phone:'13900000002'}});
  assert.equal(result.statusCode,404);assert.equal(wrote,false);
});
