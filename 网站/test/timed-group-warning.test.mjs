import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

test('后续身份已关联时不显示旧学号警告，其他分组疑点保留',async()=>{
  const source=await fs.readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
  const start=source.indexOf('  function visibleGroupingWarning(group){');
  const end=source.indexOf('  function renderGroup(group){',start);
  assert.ok(start>=0&&end>start);
  const visibleGroupingWarning=new Function(source.slice(start,end)+' return visibleGroupingWarning;')();
  const oldWarning='未在纸面上看到清晰完整可核对的学号。';
  const resolved={grouping:{warning:oldWarning},studentId:'student-25',
    identityDecision:{studentId:'student-25',number:'25',source:'filled_number'}};
  assert.equal(visibleGroupingWarning(resolved),'');
  assert.equal(visibleGroupingWarning({...resolved,identityDecision:null}),oldWarning);
  assert.equal(visibleGroupingWarning({...resolved,studentId:null}),oldWarning);
  assert.equal(visibleGroupingWarning({...resolved,grouping:{warning:'两页笔迹不同，需核对归属。'}}),
    '两页笔迹不同，需核对归属。');
});
