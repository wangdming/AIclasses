import test from 'node:test';
import assert from 'node:assert/strict';
import {validHandwrittenField,resolveHandwrittenIdentity} from '../timed-handwritten-identity.mjs';

const first=(number='014')=>({layout:'handwritten',fillAreaVisible:false,labelVisible:true,
  studentNumber:number,box:{x:.12,y:.07,w:.34,h:.04},uncertainty:''});

test('明确无填涂区且整页与学号局部两次一致时识别手写数字',()=>{
  assert.equal(validHandwrittenField(first()),true);
  assert.deepEqual(resolveHandwrittenIdentity(first(),{studentNumber:'014',labelVisible:true,uncertainty:''}),{
    studentNumber:'14',conflict:false,reason:'无填涂区；两次读取姓名学号填写区的学号一致'});
});

test('存在填涂区、版式不明、坐标越界或数字疑点时不退到手写身份',()=>{
  for(const result of [
    {...first(),layout:'filled',fillAreaVisible:true},
    {...first(),layout:'uncertain'},
    {...first(),fillAreaVisible:true},
    {...first(),labelVisible:false},
    {...first(),uncertainty:'末位不清'},
    {...first(),box:{x:.8,y:.07,w:.34,h:.04}},
    {...first(),studentNumber:'14?'}
  ]){
    assert.equal(validHandwrittenField(result),false);
    assert.equal(resolveHandwrittenIdentity(result,{studentNumber:'014',labelVisible:true,uncertainty:''}).studentNumber,'');
  }
});

test('局部二次读取不一致或标签不可见时保留待核',()=>{
  for(const result of [
    {studentNumber:'015',labelVisible:true,uncertainty:''},
    {studentNumber:'014',labelVisible:false,uncertainty:''},
    {studentNumber:'014',labelVisible:true,uncertainty:'第二位不清'}
  ]){
    const resolved=resolveHandwrittenIdentity(first(),result);
    assert.equal(resolved.studentNumber,'');assert.equal(resolved.conflict,true);
  }
});
