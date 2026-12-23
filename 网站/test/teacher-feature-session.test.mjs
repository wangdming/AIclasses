import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../src/grading/teacher-feature.js',import.meta.url),'utf8');
const teacher={user:{id:'teacher-1',role:'teacher',mustChangePassword:false},permissions:['school.structure.view']};
const base={user:{role:null,mustChangePassword:false},roles:[{role:'teacher',membership_id:'member-1'}]};
const structure={grades:[{id:'grade-1',name:'四年级'}],classes:[{id:'class-1',grade_id:'grade-1',name:'1班'}]};

function load(respond,initialToken){
  const calls=[],values=new Map(initialToken?[['wswy_role_token',initialToken]]:[]);
  const storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
  const window={WswyClassOrder:{sort:classes=>classes}};
  const fetch=async(url,options)=>{
    const path=url.split('/identity')[1];
    calls.push({path,method:options.method,authorization:options.headers.Authorization,body:options.body&&JSON.parse(options.body)});
    const reply=respond(path,options);
    return {ok:reply.status===200,status:reply.status,json:async()=>reply.data};
  };
  runInNewContext(source,{window,sessionStorage:storage,fetch,document:{getElementById:()=>null,querySelector:()=>null},location:{}});
  return {feature:window.WswyTeacherFeature,calls,storage};
}

test('新标签页只有基础 Cookie 时先选择教师身份，再读取班级结构',async()=>{
  const {feature,calls,storage}=load((path,options)=>{
    if(path==='/session'&&!options.headers.Authorization)return {status:200,data:base};
    if(path==='/select-role')return {status:200,data:{roleToken:'teacher-token'}};
    if(path==='/session')return {status:200,data:teacher};
    if(path==='/structure')return {status:200,data:structure};
    throw Error(path);
  });
  const context=await feature.ready;
  assert.equal(context.classId,'class-1');
  assert.equal(storage.getItem('wswy_role_token'),'teacher-token');
  assert.deepEqual(calls.map(call=>call.path),['/session','/select-role','/session','/structure']);
  assert.equal(calls[3].authorization,'Bearer teacher-token');
});

test('已有教师身份直接读取结构，不重复选择角色',async()=>{
  const {feature,calls}=load(path=>({status:200,data:path==='/session'?teacher:structure}),'existing-token');
  await feature.ready;
  assert.deepEqual(calls.map(call=>call.path),['/session','/structure']);
});

test('同账号其他角色的标签页进入教师功能时重新选择教师身份',async()=>{
  const {feature,calls}=load((path,options)=>{
    if(path==='/session'&&options.headers.Authorization==='Bearer school-token')return {status:200,data:{user:{role:'school_admin'}}};
    if(path==='/session'&&!options.headers.Authorization)return {status:200,data:base};
    if(path==='/select-role')return {status:200,data:{roleToken:'teacher-token'}};
    return {status:200,data:path==='/session'?teacher:structure};
  },'school-token');
  await feature.ready;
  assert.deepEqual(calls.map(call=>call.path),['/session','/session','/select-role','/session','/structure']);
  assert.equal(calls[2].body.previousToken,'school-token');
});

test('无教师身份时不请求受保护的结构接口',async()=>{
  const {feature,calls}=load(()=>({status:200,data:{...base,roles:[]}}));
  await assert.rejects(feature.ready,/选择教师身份/);
  assert.deepEqual(calls.map(call=>call.path),['/session']);
});

test('教师权限确实关闭时明确报错且不请求结构接口',async()=>{
  const {feature,calls}=load(()=>({status:200,data:{...teacher,permissions:[]}}),'teacher-token');
  await assert.rejects(feature.ready,/没有班级结构查看权限/);
  assert.deepEqual(calls.map(call=>call.path),['/session']);
});
