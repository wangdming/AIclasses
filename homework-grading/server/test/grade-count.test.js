import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanResult,isCompositionHomework} from '../src/grade.js';

const annotation=index=>({anchor:{x:.05,y:.03+index*.08,w:.03,h:.03},note:`批注${index}`,
  quote:'原文',suggestion:'',category:'错字',severity:'error',confidence:.9});

test('语文作文按明确任务类型识别，其他题型不被误判',()=>{
  assert.equal(isCompositionHomework({subject:'语文',task_type:'作文'}),true);
  assert.equal(isCompositionHomework({subject:'语文',task_type:'习作练习'}),true);
  assert.equal(isCompositionHomework({subject:'语文',task_type:'阅读理解'}),false);
  assert.equal(isCompositionHomework({subject:'数学',task_type:'作文'}),false);
  assert.equal(isCompositionHomework({subject:'语文'}),false);
});

test('非作文旁批保留零、一条与超过五条的真实结果',()=>{
  assert.equal(cleanResult({overallComment:'本页未见可确认错处',annotations:[]}).annotations.length,0);
  assert.equal(cleanResult({annotations:[annotation(0)]}).annotations.length,1);
  assert.equal(cleanResult({annotations:Array.from({length:9},(_,index)=>annotation(index))}).annotations.length,9);
});
