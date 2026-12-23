import test from 'node:test';
import assert from 'node:assert/strict';
import {parseTeacherSubjects,subjectAllowsPermission,teacherFeaturePermissions,chineseTeacherPermissions,grantTeacherSubjectPermissions,assertTeacherSubject,allowedSubjectsForFeature} from '../src/teacher-subjects.js';

test('教师科目必填，未开放科目即使绕过页面也不能提交',()=>{
  assert.equal(parseTeacherSubjects([]),null);
  assert.equal(parseTeacherSubjects(['math']),null);
  assert.deepEqual(parseTeacherSubjects(['english']),['english']);
  assert.equal(parseTeacherSubjects(['chinese','math']),null);
  assert.deepEqual(parseTeacherSubjects(['chinese','chinese']),['chinese']);
});

test('语文科目覆盖当前教师业务能力，未登记科目无法调用这些接口',()=>{
  assert.equal(teacherFeaturePermissions.size,7);
  for(const permission of teacherFeaturePermissions){
    assert.equal(subjectAllowsPermission(['chinese'],permission),permission!=='homework.design.use');
    assert.equal(subjectAllowsPermission([],permission),false);
  }
  assert.equal(subjectAllowsPermission([],'profile.change_password'),true);
});

test('注册语文教师时一次授予全部当前教师权限，其他科目不授予',async()=>{
  const calls=[];
  const client={query:async(...args)=>{calls.push(args);return {rows:[{code:'chinese',name:'语文',available:true,features:[...teacherFeaturePermissions].filter(key=>key!=='homework.design.use')}]};}};
  await grantTeacherSubjectPermissions(client,'teacher-1',['chinese']);
  assert.equal(calls.length,2);
  assert.equal(calls[1][1][0],'teacher-1');
  assert.deepEqual(calls[1][1][1],chineseTeacherPermissions);
  assert.equal(chineseTeacherPermissions.length,10);
  await grantTeacherSubjectPermissions(client,'teacher-2',[]);
  assert.equal(calls.length,4);
  assert.deepEqual(calls[3][1][1],chineseTeacherPermissions.slice(0,4));
});

test('开放状态、教师所属科目和功能支持必须同时满足，作文仅语文',()=>{
  const catalog=[
    {code:'chinese',name:'语文',available:true,features:['teaching.cycle.use','drafts.use','grading.use','homework.design.use']},
    {code:'math',name:'数学',available:false,features:['teaching.cycle.use','homework.design.use']},
    {code:'english',name:'英语',available:true,features:[]}
  ];
  assert.equal(parseTeacherSubjects(['math'],catalog),null);
  assert.deepEqual(parseTeacherSubjects(['english'],catalog),['english']);
  assert.deepEqual(allowedSubjectsForFeature(['chinese','math'],'homework.design.use',catalog).map(x=>x.code),['chinese']);
  assert.equal(subjectAllowsPermission(['english'],'drafts.use',catalog),false);
  assert.doesNotThrow(()=>assertTeacherSubject(['chinese'],'语文','grading.use',catalog));
  assert.throws(()=>assertTeacherSubject(['chinese'],'数学','homework.design.use',catalog),{status:403});
  assert.throws(()=>assertTeacherSubject(['english'],'英语','drafts.use',catalog),{status:403});
});
