import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {withAnswerRegion,takeRegion} from '../timed-answer-region.mjs';
import {normalizeTimedScores} from '../../server/src/timed-score.js';

test('按页追加作答位置，原评分契约和提示词不变',async()=>{
  const outputContract=JSON.parse(await fs.readFile(new URL('../timed-scoring-v6.schema.json',import.meta.url)));
  const prompt={text:'base',outputContract};
  const draft=withAnswerRegion(prompt);
  assert.ok(draft.outputContract.properties.questions.items.required.includes('answerRegion'));
  assert.equal(outputContract.properties.questions.items.properties.answerRegion,undefined);
  assert.match(draft.text,/含满分/);
  assert.equal(withAnswerRegion({outputContract:{}}),null);
});
test('低置信度、过大、跨页、错题号拒绝绘制，原图坐标可还原，评分不受影响',()=>{
  for(const value of [[],[0,0,1,1,1],[.9,.8,.25,.05,.9],[.1,.2,.05,.05,.79]])assert.equal(takeRegion(value),null);
  const answerRegion=takeRegion([.1,.2,.05,.04,.92],90);
  assert.deepEqual(answerRegion,{x:.2,y:.85,w:.04,h:.05,confidence:.92});
  const page={sequenceNo:1,questions:[{number:'二1',studentAnswer:'C'}]};
  const item={sequenceNo:1,questionIndex:0,questionNumber:'二1',studentAnswer:'C',referenceAnswer:'C',
    maxScore:2,awardedScore:2,needsReview:false,basis:'正确'};
  const normalized=extra=>normalizeTimedScores([page],[{...item,...extra}],{hasReference:true}).items[0];
  assert.deepEqual(normalized({answerRegion}),{...normalized({}),answerRegion});
  assert.equal(normalized({answerRegion,questionNumber:'二2'}).answerRegion,undefined);
  assert.equal(normalized({answerRegion,crossPageNeedsReview:true}).answerRegion,undefined);
});
