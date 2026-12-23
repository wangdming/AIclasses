import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeDetectedCompositionTitles} from '../composition-import-recovery.mjs';

test('旋正复识别只补空标题，保留原分组与已有正确标题',()=>{
  const original=[
    {pageIndices:[1,2],isEssay:true,title:'已有标题',studentName:'原学生'},
    {pageIndices:[3,4],isEssay:true,title:'',studentName:'原学生'},
    {pageIndices:[5],isEssay:true,title:'',studentName:'另一位'}
  ];
  const retried=[
    {pageIndices:[1,2],isEssay:true,title:'错误覆盖'},
    {pageIndices:[3,4],isEssay:true,title:'可爱的弟弟'},
    {pageIndices:[4,5],isEssay:true,title:'不匹配的分组'}
  ];
  const recovered=mergeDetectedCompositionTitles(original,retried);
  assert.equal(recovered[0].title,'已有标题');
  assert.equal(recovered[1].title,'可爱的弟弟');
  assert.equal(recovered[1].studentName,'原学生');
  assert.equal(recovered[2].title,'');
  assert.deepEqual(recovered.map(item=>item.pageIndices),original.map(item=>item.pageIndices));
});
