import test from 'node:test';
import assert from 'node:assert/strict';
import {buildCollectionMatrix,collectionMatrixCsv} from '../src/grading/collection-matrix.js';

test('指定学生作业按目标快照计数，纸本、迟交、免交与冲突分别显示',()=>{
  const roster=[
    {id:'a',student_number:'1',display_name:'学生甲'},
    {id:'b',student_number:'2',display_name:'学生乙'},
    {id:'c',student_number:'3',display_name:'学生丙'}
  ];
  const homeworks=[{id:'one'},{id:'two'}];
  const details=[
    {students:[
      {student_id:'a',status:'paper_received',conflict:false},
      {student_id:'b',status:'missing',conflict:false},
      {student_id:'c',status:'exempt',conflict:false}
    ]},
    {students:[
      {student_id:'a',status:'late',conflict:true,grading_status:'ready'}
    ]}
  ];
  const rows=buildCollectionMatrix(roster,homeworks,details);
  assert.deepEqual(rows.map(row=>row.id),['a','b','c']);
  assert.deepEqual({total:rows[0].total,received:rows[0].received,missing:rows[0].missing,conflict:rows[0].conflict},
    {total:2,received:2,missing:0,conflict:1});
  assert.equal(rows[0].cells.get('two').gradingStatus,'ready');
  assert.deepEqual({total:rows[1].total,missing:rows[1].missing},{total:1,missing:1});
  assert.equal(rows[1].cells.has('two'),false);
  assert.equal(rows[2].total,0);
  assert.equal(rows[2].cells.get('one').status,'exempt');
});

test('日期范围 CSV 保留非目标状态并阻止表格公式执行',()=>{
  const homeworks=[{id:'one',assigned_on:'2026-12-08',title:'=HYPERLINK("bad")'}];
  const rows=buildCollectionMatrix([{id:'a',student_number:'1',display_name:'=测试学生'},
    {id:'b',student_number:'2',display_name:'学生乙'}],homeworks,[{students:[{student_id:'a',status:'late'}]}]);
  const csv=collectionMatrixCsv(homeworks,rows,cell=>cell.status);
  assert.match(csv,/"2026-12-08 =HYPERLINK\(""bad""\)"/);
  assert.match(csv,/"'=测试学生"/);
  assert.match(csv,/"late"/);
  assert.match(csv,/"非目标"/);
});
