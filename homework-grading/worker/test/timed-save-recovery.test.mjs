import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeTimedScores} from '../../server/src/timed-score.js';
import {recoverFinalGaps} from '../timed-score-recovery.mjs';
import {verifyAreas,validateLayout} from '../timed-blank-layout.mjs';
import {takeRegion} from '../timed-answer-region.mjs';
const base={sequenceNo:1,questionIndex:0,questionNumber:'三、2',isComposition:false,studentAnswer:'山峰如画',maxScore:3,awardedScore:2,referenceAnswer:'按要点',basis:'保留原意',needsReview:false};
async function trial({rows=[{...base,studentAnswer:'未填写',awardedScore:0}],candidate=base,
  answer='山峰如画',other={},refs=[{number:'三-2',maxScore:3}],error=false}={}){
  const pages=[{sequenceNo:1,questions:[{number:'三-2',prompt:'概括',studentAnswer:answer}]}];
  let calls=0;
  const checks=await recoverFinalGaps({report:{pages,...other},rows,standards:refs,
    normalize:normalizeTimedScores,ask:async (page,q)=>{
      calls++;assert.equal(q.studentAnswer,undefined);
      if(error)throw Error();return {questions:[candidate]};
    }});
  return {checks,rows,calls,item:normalizeTimedScores(pages,rows,{hasReference:true}).items[0]};
}
test('有评分行仍可能在落库被拒，独立复核与原识别相符才保留可核算建议分',async()=>{
  const {item,checks,calls}=await trial();
  assert.equal(calls,1);assert.equal(item.awardedScore,2);assert.equal(item.needsReview,true);
  assert.equal(checks[0].previous.awardedScore,0);
  const x=await trial({rows:[{...base,awardedScore:null}]});
  assert.equal(x.item.awardedScore,2);assert.equal(x.checks[0].reason,'no_award');
});
test('新读仍错位、空白与实答冲突、越界、缺依据及网络失败均不覆盖',async()=>{
  for(const patch of [{studentAnswer:'未填写',awardedScore:0},{studentAnswer:'江河大海'},{maxScore:4},
    {sequenceNo:2},{questionNumber:'三-3'},{questionIndex:1},{basis:''},{awardedScore:4},{awardedScore:null}]){
    const r=await trial({candidate:{...base,...patch}});
    assert.equal(r.item.awardedScore,null);assert.equal(r.checks[0].status,'unresolved');
  }
  assert.equal((await trial({error:true})).checks[0].status,'failed');
});
test('不重评有效分、重复题、跨页保护项、作文和标准不唯一项',async()=>{
  for(const arg of [{rows:[base]},{rows:[base,base]},{other:{crossPageContinuations:[base]}},
    {refs:[{number:'三-2',maxScore:3,isComposition:true}]},{refs:[{number:'三-2'},{number:'三2'}]}]){
    assert.equal((await trial(arg)).calls,0);
  }
});
test('空框不再跳过复查，独立定位两次相互印证才采用，分歧不猜',async()=>{
  const raw={columns:3,printedPage:1,hasEssayBodySpace:false,questions:[{number:'三-2',column:2,
    stem:'仿写',example:'',kind:'written',confidence:50,continuesNextSheet:false,crossColumn:true,areas:[]}]};
  const plan={printedPage:1,questionNumbers:['三-2']};
  for(const same of [true,false]){
    let count=0;
    const result=await verifyAreas(structuredClone(raw),plan,'blank',async()=>{
      const x=structuredClone(raw);x.questions[0].confidence=92;
      x.questions[0].areas=[{column:3,left:710,right:954,top:count++&&!same?320:60,bottom:100}];return x;
    });
    assert.equal(count,2);assert.equal(validateLayout(result,plan).questions[0].areas.length,same?1:0);
  }
  assert.equal(takeRegion([.3,.2,.2,.04,95]).confidence,.95);
  assert.equal(takeRegion([.3,.2,.2,.04,101]),null);
});
