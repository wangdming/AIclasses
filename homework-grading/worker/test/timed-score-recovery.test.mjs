import test from 'node:test';
import assert from 'node:assert/strict';
import {scoreTimedPages} from '../timed-score-recovery.mjs';

test('整卷评分输出无效后逐页取回对应题目，保留尚未评分的缺口',async()=>{
  const pages=[{sequenceNo:1,questions:[{},{}]},{sequenceNo:2,questions:[{}]}];
  const result=await scoreTimedPages({pages,scorePage:async page=>page.sequenceNo===1?
    {questions:[{sequenceNo:1,questionIndex:0},{sequenceNo:9,questionIndex:1}],issues:[]}:
    {questions:[{sequenceNo:2,questionIndex:0}],issues:[]}});
  assert.deepEqual(result.questions.map(item=>[item.sequenceNo,item.questionIndex]),[[1,0],[2,0]]);
  assert.equal(result.issues.length,1);
});

test('单页格式错误可留下待补分题，鉴权与网络错误不得伪装为评分缺口',async()=>{
  const pages=[{sequenceNo:1,questions:[{}]}];
  const result=await scoreTimedPages({pages,scorePage:async()=>{throw {code:'invalid_output'};}});
  assert.deepEqual(result.questions,[]);
  assert.equal(result.issues.length,1);
  await assert.rejects(scoreTimedPages({pages,scorePage:async()=>{throw {code:'auth'};}}),
    error=>error.code==='auth');
});

import {scoreCoverage,repairLists,scoreChecklist} from '../timed-score-recovery.mjs';
test('一张九题仅收到两项，拆小清单按原索引补齐七个空缺，冲突不进缺项清单',()=>{
  const page={sequenceNo:1,questions:Array.from({length:9},(_,i)=>({questionIndex:i,number:'三、'+i,studentAnswer:'保密'}))};
  const incomplete=page.questions.slice(1).map(q=>({...q,scoreDiagnostic:q.questionIndex>1?{reason:'missing_candidate'}:null}));
  const parts=repairLists(page,incomplete);
  assert.deepEqual(parts.map(p=>p.map(q=>q.questionIndex)),[[2,3,4,5],[6,7,8,1]]);
  assert.match(scoreChecklist(1,parts[1]),/\[1,6,"三、6"\]/);
  assert.ok(!scoreChecklist(1,parts[1]).includes('保密'));
  const coverage=scoreCoverage(page,[{sequenceNo:1,questionIndex:0,questionNumber:'三、0'},
    {sequenceNo:1,questionIndex:1,questionNumber:'三、1'},{sequenceNo:2,questionIndex:2},
    {sequenceNo:1,questionIndex:22},{sequenceNo:1,questionIndex:1,questionNumber:'二'}]);
  assert.deepEqual(coverage,{sequenceNo:1,expected:9,returned:5,wrongSheet:1,badIndex:1,
    wrongNumber:1,duplicates:1,missing:[2,3,4,5,6,7,8]});
});

import {mergeFocusedScores} from '../timed-score-recovery.mjs';
import {normalizeTimedScores} from '../../server/src/timed-score.js';
import {sameTimedQuestion} from '../../server/src/answer-ink.js';
test('补评不能用邻题近似作答替代本题，原本两题相同和明确空白不误拦',()=>{
  function accept(source,incoming){
    const questions=[{number:'一1',studentAnswer:incoming},{number:'一2',studentAnswer:source}];
    const candidate={sequenceNo:1,questionIndex:1,questionNumber:'一2',maxScore:3,
      awardedScore:0,basis:'测试',studentAnswer:incoming,needsReview:false};
    return mergeFocusedScores({pages:[{sequenceNo:1,questions}],previous:[],focused:[candidate],
      sequenceNo:1,targetIndexes:[1],standards:[{number:'一2',maxScore:3}],
      normalize:normalizeTimedScores,same:sameTimedQuestion}).count.accepted;
  }
  assert.equal(accept('样例8','样例0'),0);
  assert.equal(accept('样例0','样例0'),1);
  assert.equal(accept('未作答','未填写'),1);
});

import {retryTransientScore} from '../timed-score-recovery.mjs';
test('评分网络短暂中断只重试当前请求一次，保留原有的单次调用限制',()=>{
  for(const code of ['network','timeout']){
    assert.ok(retryTransientScore('timed_scoring',{code},0,2,false));
    assert.ok(!retryTransientScore('timed_scoring',{code},1,5,true));
    assert.ok(!retryTransientScore('timed_scoring',{code},0,1,false));
    assert.ok(!retryTransientScore('english_scoring',{code},0,5,false));
  }
  for(const code of ['auth','unsupported_model','rate_limit','invalid_output'])
    assert.ok(!retryTransientScore('timed_scoring',{code},0,5,false));
});
test('一张用尽重试不能清空另一张，保留缺项进入补评。全断或鉴权异常必须报错',async()=>{
  const pages=[1,2].map(sequenceNo=>({sequenceNo,questions:[{number:'一-'+sequenceNo}]}));
  for(const code of ['network','timeout']){
    const coverage=[];
    const r=await scoreTimedPages({pages,coverage,concurrency:2,scorePage:async p=>{
      if(p.sequenceNo===1)throw {code};
      return {questions:[{sequenceNo:2,questionIndex:0,questionNumber:'一-2',awardedScore:3}]};
    }});
    assert.equal(r.questions.length,1);assert.equal(r.questions[0].awardedScore,3);
    assert.deepEqual(coverage[0].missing,[0]);assert.equal(coverage[0].interruption,code);
    assert.deepEqual(coverage[1].missing,[]);
    await assert.rejects(scoreTimedPages({pages,scorePage:async()=>{throw {code};}}),e=>e.code===code);
  }
  for(const code of ['auth','rate_limit'])
    await assert.rejects(scoreTimedPages({pages,concurrency:2,scorePage:async p=>{
      if(p.sequenceNo===2)throw {code};
      return {questions:[{sequenceNo:1,questionIndex:0}]};
    }}),e=>e.code===code);
});
