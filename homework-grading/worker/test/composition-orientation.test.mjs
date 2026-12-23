import test from 'node:test';
import assert from 'node:assert/strict';
import {sidewaysCompositionRotation,restoreSidewaysCompositionResult} from '../composition-orientation.mjs';
import {normalizeCompositionScoreMark} from '../../server/src/composition-score-mark.js';
import {hasRequiredCompositionNotes} from '../../server/src/composition-notes.js';

test('侧放标题的位置决定旋正方向，旋正结果映射回原图后仍满足分数和旁批规则',()=>{
  const upright={
    scoreMark:{page:1,x:.76,y:.11,rotation:0,titleAnchor:{x:.34,y:.085,w:.23,h:.075}},
    annotations:[
      {page:1,category:'亮点',note:'观察具体',anchor:{x:.1,y:.2,w:.05,h:.04}},
      {page:1,category:'亮点',note:'用词生动',anchor:{x:.2,y:.3,w:.05,h:.04}},
      {page:1,category:'建议',note:'补充动作',anchor:{x:.3,y:.4,w:.05,h:.04}},
      {page:1,category:'建议',note:'照应开头',anchor:{x:.4,y:.5,w:.05,h:.04}}
    ]
  };
  const clockwise=restoreSidewaysCompositionResult(upright,90);
  assert.equal(sidewaysCompositionRotation(clockwise.scoreMark),90);
  assert.ok(normalizeCompositionScoreMark(clockwise.scoreMark));
  assert.equal(clockwise.scoreMark.rotation,90);
  assert.equal(clockwise.scoreMark.x,.89);
  assert.equal(clockwise.scoreMark.y,.76);
  assert.equal(hasRequiredCompositionNotes(clockwise.annotations,1),true);
  const anticlockwise=restoreSidewaysCompositionResult(upright,-90);
  assert.equal(sidewaysCompositionRotation(anticlockwise.scoreMark),-90);
  assert.ok(normalizeCompositionScoreMark(anticlockwise.scoreMark));
  assert.equal(anticlockwise.scoreMark.rotation,-90);
  assert.equal(hasRequiredCompositionNotes(anticlockwise.annotations,1),true);
});
