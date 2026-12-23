import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnoseCompositionNotes} from '../composition-output-diagnostics.mjs';

const note=(category,anchor)=>({page:1,note:'示例',quote:'',category,anchor});
test('作文旁批诊断只记录原因代码，不记录正文',()=>{
  const notes=[note('亮点',{x:.1,y:.1,w:.05,h:.04}),note('建议',{x:.3,y:.4,w:.2,h:.04})];
  assert.deepEqual(diagnoseCompositionNotes(notes,1),[{code:'anchor_size',index:1}]);
  assert.doesNotMatch(JSON.stringify(diagnoseCompositionNotes(notes,1)),/示例/);
});

test('有效的两处不同位置、亮点和建议均无诊断',()=>{
  assert.deepEqual(diagnoseCompositionNotes([
    note('亮点',{x:.1,y:.1,w:.05,h:.04}),note('建议',{x:.3,y:.4,w:.05,h:.04})],1),[]);
});
