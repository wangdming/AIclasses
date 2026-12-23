import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveNegativeChoiceMarks} from '../timed-choice-mark-resolution.mjs';

const prompt='下列词语的书写和对加点字的注音有误的一项是（ ）。';
const studentAnswer='未填写最终选项；A旁画√，B旁画√，C旁画×，D旁画√';

test('有误项由三个勾和唯一叉确定，保留教师确认的 C',()=>{
  assert.equal(resolveNegativeChoiceMarks({prompt,studentAnswer}),'C');
});

test('正确项题干、多个叉或缺少标记时不能推断',()=>{
  assert.equal(resolveNegativeChoiceMarks({prompt:'下列正确的一项是（ ）。',studentAnswer}),null);
  assert.equal(resolveNegativeChoiceMarks({prompt,
    studentAnswer:'未填写最终选项；A旁画√，B旁画×，C旁画×，D旁画√'}),null);
  assert.equal(resolveNegativeChoiceMarks({prompt,
    studentAnswer:'未填写最终选项；A旁画√，B旁画√，C旁画×'}),null);
});

test('题干括号内已有明确选择时保留原答案',()=>{
  assert.equal(resolveNegativeChoiceMarks({prompt,
    studentAnswer:'A；A旁画√，B旁画√，C旁画×，D旁画√'}),null);
});
