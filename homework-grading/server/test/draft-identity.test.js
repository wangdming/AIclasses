import test from 'node:test';
import assert from 'node:assert/strict';
import {matchRosterStudent,resolveRosterIdentity,mergeDraftJobStatuses} from '../src/draft-identity.js';

const roster=[
  {id:'a',display_name:'甲同学',student_number:'4'},
  {id:'b',display_name:'乙同学',student_number:'5'},
  {id:'c',display_name:'同名',student_number:'6'},
  {id:'d',display_name:'同名',student_number:'7'}
];

test('只有姓名或学号时以数字名册为准，照片前导零仍可匹配',()=>{
  assert.equal(matchRosterStudent(roster,{studentName:'甲同学'}).student.student_number,'4');
  assert.equal(matchRosterStudent(roster,{studentNumber:'005'}).student.display_name,'乙同学');
});

test('学号优先于照片误识别的姓名；教师手动同时填写两项仍须一致',()=>{
  assert.equal(matchRosterStudent(roster,{studentName:'甲同学',studentNumber:'005'}).student.id,'b');
  assert.equal(matchRosterStudent(roster,{studentName:'甲同学',studentNumber:'005'},{strictPair:true}).status,'needs_identity');
  assert.equal(matchRosterStudent(roster,{studentName:'甲同学',studentNumber:'999'}).status,'needs_identity');
});

test('缺失、名册不符及同名要求教师核对',()=>{
  for(const input of [{},{studentName:'其他学生'},{studentName:'同名'}]){
    assert.equal(matchRosterStudent(roster,input).status,'needs_identity');
  }
  assert.equal(matchRosterStudent(roster,{studentName:'同名',studentNumber:'007'}).student.id,'d');
});

test('误识别按班级内教师确认纠正；空值、歧义和已移出名册不自动认领',()=>{
  const corrections=[{id:'one',normalized_detected_name:'误字',normalized_detected_number:'',student_id:'b'}];
  assert.equal(resolveRosterIdentity(roster,{studentName:'误字'},corrections).student.id,'b');
  assert.equal(resolveRosterIdentity(roster,{},corrections).status,'needs_identity');
  assert.equal(resolveRosterIdentity(roster,{studentName:'误字'},[...corrections,{id:'two',normalized_detected_name:'误字',normalized_detected_number:'',student_id:'a'}]).status,'needs_identity');
  assert.equal(resolveRosterIdentity(roster.slice(0,1),{studentName:'误字'},corrections).status,'needs_identity');
  assert.equal(resolveRosterIdentity(roster,{studentName:'甲同学',studentNumber:'005'},corrections).student.id,'b');
  const wrongNumber=[{id:'three',normalized_detected_name:'误字',normalized_detected_number:'999',student_id:'b'}];
  assert.equal(resolveRosterIdentity(roster,{studentName:'甲同学',studentNumber:'999'},wrongNumber).student.id,'b');
  assert.equal(resolveRosterIdentity(roster,{studentName:'甲同学',studentNumber:'004'},wrongNumber).student.id,'a');
});

test('批次分组显示每篇最新任务的完成或失败结果',()=>{
  const groups=[{draftId:'a',processingStatus:'queued'},{draftId:'b',processingStatus:'queued'}];
  const actual=mergeDraftJobStatuses(groups,[{draft_id:'a',status:'done',completed_at:'today'},{draft_id:'b',status:'failed',error_message:'超时'}]);
  assert.equal(actual[0].processingStatus,'done');
  assert.equal(actual[1].processingStatus,'failed');
  assert.equal(actual[1].processingError,'超时');
});
