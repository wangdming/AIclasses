import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const context={Intl};
runInNewContext(readFileSync(new URL('../src/grading/teacher-class-order.js',import.meta.url),'utf8'),context);
const {sort,sortGrades}=context.WswyClassOrder;

test('年级按中文数词和阿拉伯数字升序，且不改原数组',()=>{
  const grades=[{id:'g4',name:'四年级'},{id:'g3',name:'三年级'},{id:'g2',name:'二年级'},{id:'g1',name:'一年级'},{id:'g10',name:'十年级'}];
  assert.deepEqual(Array.from(sortGrades(grades),item=>item.id),['g1','g2','g3','g4','g10']);
  assert.equal(grades[0].id,'g4');
  assert.deepEqual(Array.from(sortGrades([{name:'6年级'},{name:'2年级'},{name:'1年级'}]),item=>item.name),['1年级','2年级','6年级']);
});

test('班级先按年级，再按班号升序，支持中文和数字班号',()=>{
  const grades=[{id:'g2',name:'二年级'},{id:'g1',name:'一年级'}];
  const classes=[
    {id:'b',grade_id:'g2',name:'2班'},
    {id:'c',grade_id:'g1',name:'10班'},
    {id:'d',grade_id:'g1',name:'二班'},
    {id:'e',grade_id:'g2',name:'1班'},
    {id:'a',grade_id:'g1',name:'1班'}
  ];
  assert.deepEqual(Array.from(sort(classes,grades),item=>item.id),['a','d','c','e','b']);
  assert.deepEqual(Array.from(sort([{name:'二年级二班',grade_name:'二年级'},{name:'二年级一班',grade_name:'二年级'}]),item=>item.name),['二年级一班','二年级二班']);
});
