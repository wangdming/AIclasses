import test from 'node:test';
import assert from 'node:assert/strict';
import {timedCrossPageTargets,timedFirstQuestionTop,
  acceptTimedCrossPageCandidate,withoutTimedCrossPageRetries,
  restoreTimedCrossPageScores} from '../timed-cross-page.mjs';

const report={pages:[
  {sequenceNo:2,printedPage:2,questions:[{number:'三-1'},{number:'三-2'}]},
  {sequenceNo:3,printedPage:3,questions:[{number:'三-3'}]}
]};
const map={pages:[
  {printedPage:1,questionNumbers:[]},
  {printedPage:2,questionNumbers:['三-1','三-2']},
  {printedPage:3,questionNumbers:['三-3']}
]};

test('只复核前页末题，保留下一页新题边界',()=>{
  const scored={questions:[{sequenceNo:2,questionIndex:1,questionNumber:'三-2',
    maxScore:3,awardedScore:0,needsReview:false,isComposition:false}]};
  assert.deepEqual(timedCrossPageTargets(report,map,scored),[{
    sequenceNo:2,nextSequenceNo:3,questionIndex:1,questionNumber:'三-2',
    nextQuestionNumber:'三-3',nextPrintedPage:3,nextLocal:3,maxScore:3}]);
  scored.questions[0].awardedScore=3;
  assert.deepEqual(timedCrossPageTargets(report,map,scored),[]);
  assert.deepEqual(timedCrossPageTargets(report,{pages:[]},scored),[]);
});

test('评分标准省略题号分隔符时仍能找到跨页续答目标',()=>{
  const plainReport={pages:[
    {sequenceNo:2,printedPage:2,questions:[{number:'三1'},{number:'三2'}]},
    {sequenceNo:3,printedPage:3,questions:[{number:'三3'}]}
  ]};
  const plainMap={pages:[{printedPage:1,questionNumbers:[]},
    {printedPage:2,questionNumbers:['三1','三2']},
    {printedPage:3,questionNumbers:['三3']}]};
  const scored={questions:[{sequenceNo:2,questionIndex:1,questionNumber:'三2',
    maxScore:3,awardedScore:0,needsReview:false,isComposition:false}]};
  assert.deepEqual(timedCrossPageTargets(plainReport,plainMap,scored),[{
    sequenceNo:2,nextSequenceNo:3,questionIndex:1,questionNumber:'三2',
    nextQuestionNumber:'三3',nextPrintedPage:3,nextLocal:3,maxScore:3}]);
});

test('底稿 OCR 只接受左侧第一道新印刷题的位置',()=>{
  const header='level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
  const row=(left,top,text)=>`5\t1\t1\t1\t1\t1\t${left}\t${top}\t20\t20\t90\t${text}`;
  const tsv=[header,row(35,254,'3.'),row(35,1196,'3'),row(500,80,'3.'),row(40,400,'4.')].join('\n');
  assert.equal(timedFirstQuestionTop(tsv,{local:3,width:908,height:1871}),254);
  assert.equal(timedFirstQuestionTop(tsv,{local:2,width:908,height:1871}),null);
});

test('跨页候选须归属原题且明确引用下一页，分数仍待教师核对',()=>{
  const target={sequenceNo:2,nextSequenceNo:3,questionIndex:1,questionNumber:'三-2',maxScore:3};
  const previous={awardedScore:0};
  const candidate={...target,awardedScore:2,needsReview:false,
    studentAnswer:'有的……好像……',basis:'第3页页首有续答',marginalNotes:[{excerpt:'x'}]};
  const accepted=acceptTimedCrossPageCandidate(candidate,target,previous);
  assert.equal(accepted.needsReview,true);
  assert.deepEqual(accepted.marginalNotes,[]);
  assert.equal(acceptTimedCrossPageCandidate({...candidate,basis:'仅第2页可见'},target,previous),null);
  assert.equal(acceptTimedCrossPageCandidate({...candidate,questionNumber:'三-3'},target,previous),null);
  assert.equal(acceptTimedCrossPageCandidate({...candidate,studentAnswer:'未填写'},target,previous),null);
  assert.equal(acceptTimedCrossPageCandidate({...candidate,awardedScore:0},target,previous),null);
});

test('上传标准的单页补评排除已经使用下一页证据的题',()=>{
  const crossPage={sequenceNo:2,questionIndex:1,questionNumber:'三-2',
    awardedScore:2,needsReview:true,crossPageNeedsReview:true};
  const ordinary={sequenceNo:2,questionIndex:0,questionNumber:'三-1',
    awardedScore:null,needsReview:true};
  assert.deepEqual(withoutTimedCrossPageRetries([crossPage,ordinary],[crossPage,ordinary]),
    [ordinary]);
  assert.deepEqual(withoutTimedCrossPageRetries([crossPage,ordinary],[ordinary]),
    [crossPage,ordinary]);
});

test('后续重试改分、原地改对象或漏题时恢复跨页候选及待核标志',()=>{
  const protectedCandidate={sequenceNo:2,questionIndex:1,questionNumber:'三-2',
    maxScore:3,awardedScore:2,studentAnswer:'跨页续答',basis:'第3页页首有续答',
    needsReview:true,crossPageNeedsReview:true};
  const snapshot=structuredClone(protectedCandidate);
  protectedCandidate.awardedScore=3;
  protectedCandidate.needsReview=false;
  const ordinary={sequenceNo:2,questionIndex:0,questionNumber:'三-1',awardedScore:1};
  const restored=restoreTimedCrossPageScores([ordinary,protectedCandidate],[snapshot]);
  assert.equal(restored[1].awardedScore,2);
  assert.equal(restored[1].needsReview,true);
  assert.equal(restored[1].crossPageNeedsReview,true);
  assert.equal(restored[1].studentAnswer,'跨页续答');
  assert.deepEqual(restoreTimedCrossPageScores([ordinary],[snapshot]),[ordinary,snapshot]);
});

test('整页模式不靠栏界拆题，有明确续答线索的非零分末题可联合下一整页复核',()=>{
  const input={pages:[{sequenceNo:1,printedPage:1,questions:[
    {number:'三-1',studentAnswer:'在同一页右栏继续书写'},{number:'三-2',uncertainty:'本页句末被截断，疑似下一页续写'}]},
    {sequenceNo:2,printedPage:2,questions:[{number:'五'}]}]};
  const mapping={pages:[{questionNumbers:['三-1','三-2']},{questionNumbers:['五']}]};
  const scores={questions:[{sequenceNo:1,questionIndex:0,maxScore:3,awardedScore:0},
    {sequenceNo:1,questionIndex:1,maxScore:3,awardedScore:2}]};
  assert.deepEqual(timedCrossPageTargets(input,mapping,scores),[]);
  const targets=timedCrossPageTargets(input,mapping,scores,{whole:true});
  assert.equal(targets.length,1);
  assert.equal(targets[0].questionIndex,1);assert.equal(targets[0].possibleContinuation,true);
  input.pages[1].printedPage=1;
  assert.deepEqual(timedCrossPageTargets(input,mapping,scores,{whole:true}),[]);
});
