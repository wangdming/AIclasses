import test from 'node:test';
import assert from 'node:assert/strict';
import {mountOrganizationAdmin} from '../src/identity.js';

const org='11111111-1111-4111-8111-111111111111';
const teacher='22222222-2222-4222-8222-222222222222';
const other='33333333-3333-4333-8333-333333333333';
const account='44444444-4444-4444-8444-444444444444';
const ownClass='55555555-5555-4555-8555-555555555555';
const foreignClass='66666666-6666-4666-8666-666666666666';

function fixture({occupied=false}={}){
  const state={accountPhone:'13900000001',memberships:[{id:teacher,phone:'13900000001'},{id:other,phone:'13900000001'}],teacherName:'甲老师',teacherStatus:'active',assignments:[{teacherId:teacher,classId:ownClass,homeroom:false}],sessions:[{accountId:account,userId:teacher}],audit:[]};
  const clone=()=>structuredClone(state);
  let transaction=null;
  const rows=value=>({rows:value,rowCount:value.length});
  const client={async query(sql,args=[]){
    if(sql.startsWith('SELECT s.code,s.name,s.available,s.sort_order'))return rows([{code:'chinese',name:'语文',available:true,features:['teaching.cycle.use','grading.use','drafts.use','talks.use','homework.design.use']}]);
    if(sql.startsWith('INSERT INTO organization_user_permissions'))return rows([]);
    if(sql==='BEGIN'){transaction=clone();return rows([]);}
    if(sql==='ROLLBACK'){transaction=null;return rows([]);}
    if(sql==='COMMIT'){Object.assign(state,transaction);transaction=null;return rows([]);}
    const data=transaction;
    if(sql.startsWith('SELECT id,organization_id,account_id,phone FROM organization_users'))return rows([{id:teacher,organization_id:org,account_id:account,phone:data.memberships[0].phone}]);
    if(sql.startsWith('SELECT id FROM organization_classes'))return rows(args[1].filter(id=>id===ownClass).map(id=>({id})));
    if(sql.startsWith('SELECT class_id FROM organization_teacher_classes'))return rows(occupied?[{class_id:ownClass}]:[]);
    if(sql.startsWith('SELECT id FROM login_accounts'))return rows([]);
    if(sql.startsWith('UPDATE login_accounts')){data.accountPhone=args[1];return rows([]);}
    if(sql.startsWith('UPDATE organization_users SET phone')){data.memberships.forEach(x=>x.phone=args[1]);return rows([]);}
    if(sql.startsWith('DELETE FROM account_sessions WHERE account_id')){data.sessions=[];return rows([]);}
    if(sql.startsWith('UPDATE organization_users SET display_name')){data.teacherName=args[1];data.teacherStatus=args[2];return rows([{id:teacher,organization_id:org,display_name:args[1],phone:data.memberships[0].phone,role:'teacher',status:args[2]}]);}
    if(sql.startsWith('DELETE FROM organization_teacher_classes')){data.assignments=data.assignments.filter(x=>x.teacherId!==args[0]);return rows([]);}
    if(sql.startsWith('INSERT INTO organization_teacher_classes')){data.assignments.push({teacherId:args[1],classId:args[2],homeroom:args[3]});return rows([]);}
    if(sql.startsWith('DELETE FROM account_sessions WHERE selected_user_id')){data.sessions=data.sessions.filter(x=>x.userId!==args[0]);return rows([]);}
    if(sql.startsWith('INSERT INTO organization_account_audit')){data.audit.push(args[3]);return rows([]);}
    throw new Error(`Unexpected SQL: ${sql}`);
  },release(){}};
  const app={routes:new Map(),get(){},post(){},put(){},delete(){},patch(path,fn){this.routes.set(`PATCH ${path}`,fn);}};
  mountOrganizationAdmin(app,{db:{connect:async()=>client,query:async(sql,args)=>client.query(sql,args)}});
  const route=app.routes.get('PATCH /api/v1/admin/users/:id/teacher-profile');
  async function update(body){const response={statusCode:200,status(code){this.statusCode=code;return this;},json(value){this.body=value;return this;}};await route({params:{id:teacher},body},response);return response;}
  return {state,update};
}

test('老师账号一次保存：手机号同步全部身份、撤销会话、变更任教与班主任',async()=>{
  const {state,update}=fixture();
  const result=await update({displayName:'甲老师新名',phone:'13900000002',status:'disabled',classIds:[ownClass],homeroomClassIds:[ownClass],teacherSubjects:['chinese'],confirmGlobalPhoneChange:true});
  assert.equal(result.statusCode,200);
  assert.equal(result.body.phoneChanged,true);
  assert.equal(state.accountPhone,'13900000002');
  assert.deepEqual(state.memberships.map(x=>x.phone),['13900000002','13900000002']);
  assert.deepEqual(state.sessions,[]);
  assert.deepEqual(state.assignments,[{teacherId:teacher,classId:ownClass,homeroom:true}]);
  assert.deepEqual(state.audit,['teacher_profile_updated']);
});

test('拒绝跨校班级和已有班主任，事务回滚且不改老师账号',async()=>{
  for(const [config,classId,expected] of [[{},foreignClass,403],[{occupied:true},ownClass,409]]){
    const {state,update}=fixture(config),before=structuredClone(state);
    const result=await update({displayName:'错误变更',phone:'13900000002',status:'disabled',classIds:[classId],homeroomClassIds:[classId],teacherSubjects:['chinese'],confirmGlobalPhoneChange:true});
    assert.equal(result.statusCode,expected);
    assert.deepEqual(state,before);
  }
});
