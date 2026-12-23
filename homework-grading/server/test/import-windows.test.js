import test from 'node:test';
import assert from 'node:assert/strict';
import {importWindows,mergeImportWindows} from '../../worker/import-windows.mjs';
import {validateImportGroups} from '../src/import-groups.js';

const group=(pageIndices,title='同一篇作文')=>({pageIndices,title,confidence:.9,isEssay:true,studentName:'测试学生',studentNumber:'',completion:'complete',failureReason:'',reason:'题目与笔迹一致',warning:''});

test('100 张分段不超过 20 张，相邻段重叠且覆盖全部照片',()=>{
  const windows=importWindows(100);
  assert.equal(windows.length,6);
  assert.ok(windows.every(x=>x.count<=20));
  const covered=new Set(windows.flatMap(w=>Array.from({length:w.count},(_,i)=>w.start+i+1)));
  assert.equal(covered.size,100);
  assert.equal(windows.at(-1).start+windows.at(-1).count,100);
});

test('114 页 PDF 拆成可续传的重叠分段',()=>{
  const windows=importWindows(114);
  assert.equal(windows.length,7);
  assert.ok(windows.every(x=>x.count<=20));
  const covered=new Set(windows.flatMap(w=>Array.from({length:w.count},(_,i)=>w.start+i+1)));
  assert.equal(covered.size,114);
  assert.equal(windows.at(-1).start+windows.at(-1).count,114);
  assert.equal(importWindows(150).length,10);
  assert.throws(()=>importWindows(151),/150/);
  const timed=importWindows(2000,2000);
  assert.equal(timed.length,125);
  assert.equal(timed[0].start,0);
  assert.equal(timed.at(-1).start+timed.at(-1).count,2000);
  assert.throws(()=>importWindows(2001,2000),/2000/);
});

test('100 张独立作文的重叠分段可合并且每张只出现一次',()=>{
  const chunks=importWindows(100).map(window=>({...window,groups:Array.from({length:window.count},(_,i)=>group([i+1],`作文${window.start+i+1}`))}));
  const merged=validateImportGroups(mergeImportWindows(chunks,100),100);
  assert.equal(merged.length,100);
  assert.deepEqual(merged.map(x=>x.pageIndices[0]),Array.from({length:100},(_,i)=>i+1));
});

test('跨段同篇利用重叠照片归并，未完整观察的篇章暂不润色',()=>{
  const chunks=[
    {start:0,count:20,groups:[...Array.from({length:19},(_,i)=>group([i+1],`作文${i+1}`)),group([20])]},
    {start:16,count:5,groups:[group([1],'作文17'),group([2],'作文18'),group([3],'作文19'),group([4,5])]},
  ];
  const result=validateImportGroups(mergeImportWindows(chunks,21),21);
  assert.equal(result.length,20);
  assert.deepEqual(result.at(-1).pageIndices,[20,21]);
  assert.equal(result.at(-1).completion,'complete');
});

test('跨段分组冲突超过单篇上限时保留每张照片并停止自动润色',()=>{
  const chunks=[{start:0,count:8,groups:[group([1,2,3,4,5,6,7,8])]},{start:4,count:5,groups:[group([1,2,3,4,5])]}];
  const result=validateImportGroups(mergeImportWindows(chunks,9),9);
  assert.equal(result.length,9);
  assert.ok(result.every(x=>x.completion==='uncertain'));
});
