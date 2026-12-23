import {confirmObservedAnswer,answerObservation} from '../timed-score-recovery.mjs';
import {normalizeTimedScores as normalize} from '../../server/src/timed-score.js';
import assert from 'node:assert/strict';
import test from 'node:test';
const trial=async (initial,changes={},score=0,prev='未填写',extra={})=>{
  const q={number:'3.3',studentAnswer:initial,printed:{kind:'revision'}};
  const report={pages:[{sequenceNo:1,questions:[q]}],...extra};
  const position={sequenceNo:1,questionIndex:0};
  const checks=[{...position,reason:'answer_mismatch',status:'unresolved'}];
  const rows=[{...position,questionNumber:q.number,maxScore:4,studentAnswer:prev,awardedScore:score,basis:'原依据'}];
  await confirmObservedAnswer({report,rows,checks,standards:[{number:q.number,maxScore:4}],normalize,read:async()=>({
    confidence:95,state:'empty',transcription:'',completeView:true,sameQuestion:true,continuesElsewhere:false,hasInk:false,...changes})});
  return {check:checks[0],item:normalize(report.pages,rows,{hasReference:true}).items[0]};
};
test('不同状态描述只触发复读，独立读数确认后保留待核及原始证据',async()=>{
  for(const s of ['未见可明确辨认的手写修改','未见可清晰识别的修改符号','未辨认到明确修改','未见明确可辨的修改作答','未见到清晰可辨的手写作答/修改符号。']){
    const {check,item}=await trial(s);assert.equal(check.status,'pending');assert.equal(check.previous.read,s);
    assert.equal(item.awardedScore,0);assert.ok(item.needsReview);
  }
});
test('实际文字、改正细节、缺页、错位、置信不足、已有部分分均不按空白覆盖',async()=>{
  const s='未见明确可辨的修改作答';
  assert.equal(answerObservation({printed:{kind:'revision'},studentAnswer:s+'，但画圈删除一处'}),null);
  for(const patch of [{completeView:false},{continuesElsewhere:true},{sameQuestion:false},{confidence:70},{hasInk:true},{state:'uncertain'}])
    assert.equal((await trial(s,patch)).check.status,'unresolved');
  assert.equal((await trial(s,{},2,'有效修改')).check.status,'unresolved');
  assert.equal((await trial(s,{},0,'未填写',{missingPrintedPages:[2]})).check.status,'unresolved');
});
test('先前仅有不清晰描述时须盲读与评分的逐字原文一致，不能以短语重合换分',async()=>{
  const s='无法辨认（有手写痕迹）';
  const r={state:'readable',transcription:'合成示例甲',hasInk:true};
  assert.equal((await trial(s,r,2,'合成示例乙')).check.status,'unresolved');
  const {check,item}=await trial(s,r,2,r.transcription);
  assert.equal(check.status,'pending');assert.equal(item.awardedScore,2);assert.ok(item.needsReview);
});
