import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveAnswers} from '../timed-answer-evidence.mjs';
import {recoverFinalGaps,confirmObservedAnswer} from '../timed-score-recovery.mjs';
import {normalizeTimedScores as normalize} from '../../server/src/timed-score.js';
import {calculatedTotal} from '../../server/src/timed-working-score.js';
import {verifyAreas,validateLayout} from '../timed-blank-layout.mjs';

test('两次局部转录均完整但相差一个否定字，评分引用首次转录不足以确认原文',async()=>{
  const number='四（二）-5', at={sequenceNo:2,questionIndex:0};
  const q={number,prompt:'提出建议并说明理由',studentAnswer:'无法辨认，有手写字迹',
    printed:{kind:'written',column:3,stem:'提出建议并说明理由'}};
  const report={pages:[{sequenceNo:2,questions:[q]}]};
  const read=text=>({state:'complete',ending:'visible',location:'横线',text});
  const observation=read('这里可以通行，请从东口进入。');
  const repeat=read('这里不可以通行，请从东口进入。');
  resolveAnswers(report,[{...at,number,originalAnswer:q.studentAnswer,observation,repeat,agreed:false}]);
  assert.equal(q.answerEvidence.source,'conflict');
  const candidate={...at,questionNumber:number,studentAnswer:observation.text,
    basis:'根据建议和理由给分',referenceAnswer:'要求建议合理',awardedScore:3,maxScore:5,isComposition:false};
  const rows=[candidate],standards=[{number,maxScore:5}];
  const checks=await recoverFinalGaps({report,rows,standards,normalize,
    ask:async()=>({questions:[structuredClone(candidate)]})});
  await confirmObservedAnswer({report,rows,standards,normalize,checks,read:async()=>({
    state:'readable',transcription:repeat.text,hasInk:true,completeView:true,sameQuestion:true,
    continuesElsewhere:false,confidence:98})});
  const result=normalize(report.pages,rows,{hasReference:true}).items;
  assert.equal(checks[0].status,'unresolved');
  assert.equal(result[0].awardedScore,null);
  assert.ok(result[0].needsReview);
  assert.equal(calculatedTotal(result,5),null);
  assert.equal(candidate.awardedScore,3);
});

test('底稿初查无框，两次复查分别得到一框与两框，禁止按数量多的结果批量定位',async()=>{
  const plan={printedPage:1,questionNumbers:['三-2']};
  const sheet=areas=>({printedPage:1,columns:3,hasEssayBodySpace:false,questions:[{
    number:'三-2',kind:'written',stem:'仿写一句话',example:'',column:2,continuesNextSheet:false,
    crossColumn:true,confidence:98,areas}]});
  const line={column:3,left:710,right:940,top:75,bottom:108};
  let calls=0;
  const out=validateLayout(await verifyAreas(sheet([]),plan,'blank',async()=>{
    return sheet(++calls===1?[line]:[line,{...line,top:115,bottom:150}]);
  }),plan);
  assert.equal(calls,2);
  assert.deepEqual(out.questions[0].areas,[]);
  assert.equal(out.questions[0].areaCheck,'identity_or_count');
});

import {singleScoreProtocol} from '../timed-score-recovery.mjs';
import {contractCache} from '../agent-provider.mjs';
import {withAnswerRegion} from '../timed-answer-region.mjs';

test('单题请求限定原图、题号、索引和行数，不污染其他字段和坐标',()=>{
  const integer={type:'integer'};
  const fields={sequenceNo:integer,questionIndex:integer,questionNumber:{type:'string'},maxScore:integer};
  const item={type:'object',properties:fields,required:Object.keys(fields),additionalProperties:false};
  const root={text:'核实',outputContract:{type:'object',additionalProperties:false,required:['questions'],
    properties:{questions:{type:'array',items:item}}}};
  const base=withAnswerRegion(root);
  const bound=singleScoreProtocol(base,3,{number:'四-2',questionIndex:1});
  const validate=contractCache().compile(bound.outputContract);
  const entry={questionNumber:'四-2',sequenceNo:3,questionIndex:1,maxScore:5,
    answerRegion:{x:.1,y:.2,w:.3,h:.1,confidence:.9}};
  assert.ok(validate({questions:[entry]}));
  for(const questions of [[],[entry,entry],...[{sequenceNo:1},{questionIndex:2},{questionNumber:'四-3'},{answerRegion:undefined}].map(p=>[{...entry,...p}])])
    assert.equal(validate({questions}),false);
  assert.equal(base.outputContract.properties.questions.items.properties.sequenceNo.enum,undefined);
  assert.throws(()=>singleScoreProtocol(root,1,{number:'',questionIndex:0}));
});

test('拒绝错误题号的旧分和坐标，只允许独立核实正确题号、同一作答的新建议分',async()=>{
  for(const variant of ['good','wrong','negated','conflict','unreadable','missing','duplicate','review','network']){
    const number='四-2',q={number,studentAnswer:'路线向东再向北',prompt:'画出路线',printed:{kind:'graphic'}};
    const page={sequenceNo:3,unreadable:variant==='unreadable',missing:variant==='missing',questions:[q]};
    const at={sequenceNo:3,questionIndex:0};
    const report={pages:[page],visualReviewUnresolved:variant==='review'?[at]:[]};
    const prev={...at,questionNumber:'四-3',maxScore:2,awardedScore:2,studentAnswer:'邻题文字',
      basis:'旧依据',answerRegion:{x:.1,y:.2,w:.3,h:.1,confidence:.9}};
    const rows=variant==='duplicate'?[prev,prev]:[prev];
    let calls=0;
    const checks=await recoverFinalGaps({report,rows,standards:[{number,maxScore:3,answer:'路线说明'}],
      normalize,ask:async(p,target)=>{
        calls++;assert.equal(target.number,number);assert.equal(target.studentAnswer,undefined);
        if(variant==='network')throw Error('network');
        return {questions:[{...at,questionNumber:variant==='wrong'?'四-1':number,
          studentAnswer:variant==='negated'?'路线不向东再向北':variant==='conflict'?'东门':'路线向东再向北',
          referenceAnswer:'路线说明',basis:'复核',awardedScore:1,maxScore:3,isComposition:false}]};
      }});
    const result=normalize([page],rows,{hasReference:true}).items[0];
    assert.equal(result.awardedScore,variant==='good'?1:null,variant);
    assert.equal(calls,['unreadable','missing','duplicate','review'].includes(variant)?0:1);
    if(variant==='good'){
      assert.equal(checks[0].previous.questionNumber,'四-3');
      assert.equal(checks[0].reason,'number_mismatch');
      assert.ok(result.needsReview);assert.equal(result.answerRegion,undefined);
    }else assert.equal(rows[0],prev);
  }
});
