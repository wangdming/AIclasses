import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveFilledIdentity} from '../timed-filled-identity.mjs';

const result=(filled,source='填涂',uncertainty='')=>({
  region1:{filled,selectedNumber:filled,selectedSource:source,uncertainty,
    handwritten:'99'},region2:{studentNumber:'99'},overall:{studentNumber:'99'}
});

test('只使用完整填涂学号，忽略手写和另一文字栏',()=>{
  assert.deepEqual(resolveFilledIdentity(result('014'),'14'),{
    studentNumber:'14',conflict:false,reason:'填涂栏学号已清晰识别，等待本班名册唯一匹配'});
});
test('缺填、读取来源错误、存疑和双读数冲突均不产生学号',()=>{
  for(const [data,candidate] of [[result(''),''],[result('14','手写'),'14'],
    [result('14','填涂','第二位不清'),'14'],[result('14'),'15']]){
    const resolved=resolveFilledIdentity(data,candidate);
    assert.equal(resolved.studentNumber,'');
    assert.equal(resolved.conflict,true);
  }
});
