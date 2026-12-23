import test from 'node:test';
import assert from 'node:assert/strict';
import {sheetLayoutProtocol} from '../timed-blank-layout.mjs';
import {checkHeadingConflict} from '../timed-score-recovery.mjs';
import {pairedMissingReview} from '../../server/src/timed-grouping.js';
import {normalizeTimedScores,timedScoreAnswerMismatch} from '../../server/src/timed-score.js';
import {reconcileTimedScoresWithRubric} from '../../server/src/timed-rubric.js';
import {contractCache} from '../agent-provider.mjs';

test('底稿页号绑定输入图片，末张只有标题时不得生成虚构题号',()=>{
  const page={printedPage:3,columns:2,questions:[],hasEssayBodySpace:false};
  const schema=sheetLayoutProtocol({printedPage:3,questionNumbers:[]}).outputContract;
  const validate=contractCache().compile(schema);
  assert.ok(validate(page));assert.equal(validate({...page,printedPage:6}),false);
  assert.equal(validate({...page,questions:[{}]}),false);
  const fields=sheetLayoutProtocol({printedPage:2,questionNumbers:['二2']}).outputContract.properties.questions.items.properties;
  assert.deepEqual(fields.number.enum,['二2']);
  assert.deepEqual(fields.stem,{type:'string'});
  assert.deepEqual(fields.confidence,{type:'integer'});
  assert.deepEqual(fields.areas.items.properties.top,{type:'integer'});
});
test('空白描述等价限定题型且匹配全文，保留局部实际笔迹',()=>{
  const check=(studentAnswer,kind)=>timedScoreAnswerMismatch({studentAnswer,printed:{kind,headingOnly:true}},
    {awardedScore:0,isComposition:kind==='essay',studentAnswer:'未填写'});
  assert.equal(check('本页未写作答','essay'),false);
  assert.equal(check('未见到清晰可辨的手写作答/修改符号。','revision'),false);
  assert.ok(check('未见到清晰可辨的手写作答/修改符号。另有圈画','revision'));
  assert.ok(check('本页未写作答，但另有手写作文','essay'));
});
test('双页尾部缺页不可在后续评分标准校验中变为自动零分',()=>{
  const items=[{sequenceNo:3,questionIndex:0,questionNumber:'五',isComposition:true,studentAnswer:'未填写',maxScore:30,awardedScore:0}];
  pairedMissingReview({templateAlignment:{layout:'paired_pages'},missingPrintedPages:[4]},items);
  reconcileTimedScoresWithRubric(items,{documents:[{questions:[{number:'五',maxScore:30,isComposition:true,answer:'写作'}]}]},'');
  assert.equal(items[0].awardedScore,null);assert.ok(items[0].needsReview);
});
test('只在完整题签卷经独立复读明确短答归前题后提供零分待核，保留原候选',async()=>{
  const standards=[{number:'五',isComposition:true,maxScore:30,answer:'习作'}];
  for(const variant of ['clear','missing','uncertain','included','writer']){
    const report={blankLayout:{complete:true,pages:[{hasEssayBodySpace:false}]},pages:[{printedPage:1,sequenceNo:1,
      questions:[{number:'五',prompt:'习作',studentAnswer:'前题短句',printed:{kind:'essay',headingOnly:true}}]}],
      missingPrintedPages:variant==='missing'?[2]:[]};
    const rows=[{sequenceNo:1,questionIndex:0,questionNumber:'五',isComposition:true,maxScore:5,awardedScore:1,studentAnswer:'前题短句'}];
    await checkHeadingConflict({report,rows,standards,mode:variant==='included'?'included':'auto',ask:async()=>({
      state:variant==='uncertain'?'uncertain':'heading_only',hasWriting:variant==='writer',hasBodySpace:false,
      hasContinuation:false,earlierAnswer:true,confidence:95})});
    if(variant!=='clear'){assert.equal(rows[0].maxScore,5);continue;}
    assert.equal(report.essayBoundaryCheck.previous.proposal.awardedScore,1);
    const item=normalizeTimedScores(report.pages,rows,{hasReference:true,completePaper:true}).items[0];
    assert.equal(item.awardedScore,0);assert.ok(item.needsReview);assert.ok(!item.essayOmitted);
  }
});
