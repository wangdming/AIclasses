import test from 'node:test';
import assert from 'node:assert/strict';
import {validateImportGroups} from '../src/import-groups.js';

const group=(pageIndices,title='秋天的公园')=>({pageIndices,title,confidence:.87,isEssay:true,studentName:'小明',completion:'complete',failureReason:'',reason:'题目与段落衔接',warning:''});
test('保留跨照片和非相邻上传的页序，且每张照片恰好属于一篇',()=>{
  const result=validateImportGroups([group([3,1]),group([2,4],'我的朋友')],4);
  assert.deepEqual(result.map(x=>x.pageIndices),[[3,1],[2,4]]);
});
test('不接受遗漏、重复、越界或超过单篇上限的分组',()=>{
  assert.throws(()=>validateImportGroups([group([1,2])],3),/未分组/);
  assert.throws(()=>validateImportGroups([group([1,2]),group([2,3])],3),/重复/);
  assert.throws(()=>validateImportGroups([group([1,4])],3),/范围/);
  assert.throws(()=>validateImportGroups([group([1,2,3,4,5,6,7,8,9])],9),/页数/);
});
test('支持一批 150 页，但拒绝第 151 页',()=>{
  const groups=[group([1,2,3,4,5,6,7,8]),group([9,10,11,12,13,14,15,16]),group([17,18,19,20])];
  assert.equal(validateImportGroups(groups,20).length,3);
  const pages=Array.from({length:150},(_,i)=>group([i+1],`作文${i+1}`));
  assert.equal(validateImportGroups(pages.slice(0,114),114).length,114);
  assert.equal(validateImportGroups(pages,150).length,150);
  assert.throws(()=>validateImportGroups(pages,151),/数量/);
});
test('缺页必须明确原因，姓名和学号都缺失会进入核对',()=>{
  assert.throws(()=>validateImportGroups([{...group([1]),completion:'incomplete'}],1),/须给出原因/);
  const [incomplete]=validateImportGroups([{...group([1]),completion:'incomplete',failureReason:'末尾停在半句话，未找到续页'}],1);
  assert.equal(incomplete.failureReason,'末尾停在半句话，未找到续页');
  const [nameless]=validateImportGroups([{...group([1]),studentName:''}],1);
  assert.match(nameless.failureReason,/姓名和学号均未识别/);
  assert.equal(nameless.completionFailureReason,'');
  const [numberOnly]=validateImportGroups([{...group([1]),studentName:'',studentNumber:'004'}],1);
  assert.equal(numberOnly.failureReason,'');
  assert.equal(numberOnly.studentNumber,'004');
});
