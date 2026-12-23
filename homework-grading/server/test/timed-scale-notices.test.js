import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeTimedRubric} from '../src/timed-rubric.js';
import {paperSwaps,batchScaleNotices} from '../src/timed-scale-notices.js';

const normalize=(text,points=[4,3])=>normalizeTimedRubric({version:1,documents:[{
  sourceFile:'标准',totalScore:100,questions:[['一-1',63],['三-2',points[0]],['三-3',points[1]],['五-1',30]]
    .map(([number,maxScore],i)=>({number,maxScore,answer:'示例',criteria:'示例',category:i===3?'表达类':'语言基础类',isComposition:i===3}))
}]},[{fileName:'标准',text}]).documents[0];
const text='三、练习\n2.3分题目甲\n3.4分题目乙';
test('原始标准一对满分读反仍按采用值计分，不影响总分或触发审核',()=>{
  const doc=normalize(text);
  assert.deepEqual(doc.unresolved,[]);
  assert.equal(doc.normalization.fullScore,100);
  assert.deepEqual(doc.questions.map(q=>q.normalizedMaxScore),[63,4,3,30]);
  assert.equal(doc.scaleNotices.length,1);
  assert.deepEqual(doc.scaleNotices[0].entries.map(e=>[e.number,e.adopted,e.observed]),[['三-3',3,4],['三-2',4,3]]);
  assert.ok(normalize(text+'\n4.1分题目丙').unresolved.some(x=>x.includes('三-4')));
  assert.equal(normalize(text,[3,4]).scaleNotices,undefined);
  assert.equal(normalize(text,[3,2]).questions[2].maxScore,4);
});
test('卷面证据只接受明确分值，跨页可合并，跨份重复提示合一，不改原卷',()=>{
  const rubric={documents:[normalize('')]},q=(number,visiblePoints)=>({number,visiblePoints});
  const analysis={pages:[{questions:[q('三2','（3分）')]},{questions:[q('三-３','4 分')]}]};
  const batch={subject_code:'chinese',canonical_rubric:rubric},before=JSON.stringify(batch);
  const notes=batchScaleNotices(batch,[{analysis},{analysis}]);
  assert.equal(notes.length,1);assert.match(notes[0].message,/三-2 采用 4 分/);
  assert.equal(before,JSON.stringify(batch));
  for(const v of [null,'','4分，每空2分','3分','总分 4 分','(4分']){
    analysis.pages[1].questions=[q('三3',v)];
    assert.deepEqual(paperSwaps(analysis,rubric),[]);
  }
  analysis.pages[1].questions=[q('三3','4分'),q('三-3','4分')];
  assert.deepEqual(paperSwaps(analysis,rubric),[]);
});
