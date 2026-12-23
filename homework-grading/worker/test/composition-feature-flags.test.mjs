import test from 'node:test';
import assert from 'node:assert/strict';
import {compositionScoreMarkEnabled} from '../composition-feature-flags.mjs';

const first='11111111-1111-4111-8111-111111111111';
const second='22222222-2222-4222-8222-222222222222';

test('分数标记默认开启，可一键关闭或按班级灰度',()=>{
  assert.equal(compositionScoreMarkEnabled(first,{}),true);
  assert.equal(compositionScoreMarkEnabled(first,{COMPOSITION_SCORE_MARK_ENABLED:'0'}),false);
  const env={COMPOSITION_SCORE_MARK_CLASS_IDS:first};
  assert.equal(compositionScoreMarkEnabled(first,env),true);
  assert.equal(compositionScoreMarkEnabled(second,env),false);
  assert.throws(()=>compositionScoreMarkEnabled(first,{COMPOSITION_SCORE_MARK_CLASS_IDS:'bad-id'}));
});
