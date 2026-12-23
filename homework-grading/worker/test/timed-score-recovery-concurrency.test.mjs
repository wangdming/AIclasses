import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreTimedPages} from '../timed-score-recovery.mjs';

test('two independent page scores preserve page and issue order',async()=>{
  const pages=[1,2,3].map(sequenceNo=>({sequenceNo,questions:[{number:String(sequenceNo)}]}));
  let active=0,peak=0;
  const result=await scoreTimedPages({pages,concurrency:2,scorePage:async page=>{
    active++;peak=Math.max(peak,active);
    await new Promise(resolve=>setTimeout(resolve,page.sequenceNo===1?20:5));
    active--;
    return {questions:[{sequenceNo:page.sequenceNo,questionIndex:0}],issues:['issue '+page.sequenceNo]};
  }});
  assert.equal(peak,2);
  assert.deepEqual(result.questions.map(row=>row.sequenceNo),[1,2,3]);
  assert.deepEqual(result.issues,['issue 1','issue 2','issue 3']);
});
