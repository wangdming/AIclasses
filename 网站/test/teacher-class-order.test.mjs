import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const context=vm.createContext({Intl});
context.globalThis=context;
vm.runInContext(fs.readFileSync(new URL('../src/grading/teacher-class-order.js',import.meta.url),'utf8'),context);
const sort=context.WswyClassOrder.sort;

test('负责班级按年级再按班级的数字顺序排列，兼容中文及全角数字',()=>{
  const grades=[{id:'g4',name:'四年级'},{id:'g3',name:'三年级'},{id:'g10',name:'十年级'}];
  const input=[
    {id:'a',grade_id:'g4',name:'10班'},
    {id:'b',grade_id:'g3',name:'二班'},
    {id:'c',grade_id:'g4',name:'４班'},
    {id:'d',grade_id:'g10',name:'一班'},
    {id:'e',grade_id:'g3',name:'1班'}
  ];
  assert.deepEqual(Array.from(sort(input,grades),x=>x.id),['e','b','c','a','d']);
  assert.deepEqual(input.map(x=>x.id),['a','b','c','d','e']);
});
