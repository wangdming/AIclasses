import test from 'node:test';
import assert from 'node:assert/strict';
import {recoverFinalGaps} from '../timed-score-recovery.mjs';
import {normalizeTimedScores} from '../../server/src/timed-score.js';
import {timedQuestionKey} from '../../server/src/answer-ink.js';
async function local(patch=()=>{},answer='有的像圆球，有的像月牙',score=1){
  const number='三-2',question={number,prompt:'仿写',studentAnswer:'有的像圆球，有的像月牙',
    printed:{kind:'written',crossColumn:true}};
  const page={sequenceNo:1,printedPage:1,unreadable:true,questions:[question]};
  const boxes=[{x:.2,y:.7,w:.2,h:.05,panel:0},{x:.55,y:.12,w:.19,h:.05,panel:1}];
  const a={sequenceNo:1,printedPage:1,method:'verified_orb_sequence',answerZones:{[timedQuestionKey(number)]:boxes}};
  const report={pages:[page],blankLayout:{complete:true},templateAlignment:{pageMode:'whole-v1',pages:[a]}};
  patch(report,page,question,boxes);
  const row={sequenceNo:1,questionIndex:0,questionNumber:number,studentAnswer:'行尾连笔像圆形',maxScore:3,awardedScore:1,isComposition:false,basis:'分项',referenceAnswer:'按要求判断'};
  const rows=[row];
  let calls=0;
  const checks=await recoverFinalGaps({report,rows,standards:[{number,maxScore:3}],normalize:normalizeTimedScores,
    ask:async(_p,_q,_s,regions)=>{calls++;assert.equal(regions,boxes);return {questions:[{...row,studentAnswer:answer,awardedScore:score}]};}});
  return {checks,calls,row:rows[0],page};
}
test('整张警告保留，仅对本题有完整定位证据的跨栏题发起独立补查',async()=>{
  const r=await local();assert.equal(r.calls,1);assert.equal(r.page.unreadable,true);
  assert.equal(r.checks[0].localVerifiedBoxes,2);
  for(const patch of [(_r,p)=>p.missing=true,(r)=>r.blankLayout.complete=false,
    (r)=>r.templateAlignment.disagreements=[{sequenceNo:1}],(_r,_p,q)=>q.printed.continuesNextSheet=true,
    (_r,_p,q)=>q.printed.kind='revision',(_r,_p,_q,b)=>b[0].partial=true]){
    assert.equal((await local(patch)).calls,0);
  }
});
test('局部复读不得把整张质量警告直接换成零分，也不接受分歧分数',async()=>{
  for(const [s,v] of [['未填写',0],['有的像圆球，有的像月牙',3],['无关内容',1]]){
    const r=await local(undefined,s,v);assert.equal(r.checks[0].status,'unresolved');assert.equal(r.row.awardedScore,1);
  }
});
test('整张初读与评分各含不同片段时，局部读数印证两端、同分，方可给教师建议',async()=>{
  const r=await local(undefined,'有的像圆形，有的像月牙，行尾连笔',1);
  assert.equal(r.checks[0].status,'pending');
  assert.equal(r.row.needsReview,true);
  assert.equal(r.row.awardedScore,1);
  assert.equal(r.page.unreadable,true);
});
