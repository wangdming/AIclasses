import test from 'node:test';
import assert from 'node:assert/strict';
import {matchTimedBlankCandidate,validTimedBlankRecovery,
  reconcileTimedVisualPartialCredit,timedBlankRecoveryRejection,
  needsTimedVisualRecovery,timedVisualMarkQuestion,timedUnderlineSentenceQuestion,
  validTimedUnderlineRecovery} from '../timed-blank-recovery.mjs';

const targets=[{questionIndex:3,question:{number:'四-3'}}];
test('单题聚焦输出重编号时按唯一题号恢复原清单索引',()=>{
  assert.equal(matchTimedBlankCandidate({sequenceNo:5,questionIndex:0,
    questionNumber:'四-3'},targets,5)?.questionIndex,3);
  assert.equal(matchTimedBlankCandidate({sequenceNo:5,questionIndex:0,
    questionNumber:'3'},targets,5)?.questionIndex,3);
  assert.equal(matchTimedBlankCandidate({sequenceNo:5,questionIndex:0,
    questionNumber:'四-2'},targets,5),null);
  assert.equal(matchTimedBlankCandidate({sequenceNo:6,questionIndex:3,
    questionNumber:'四-3'},targets,5),null);
});

test('画线题即使识别文字非空但模型给零分，仍须进入有上限的原图复核',()=>{
  const question={prompt:'从文章中找出两处证据，用横线画出来',studentAnswer:'识别了部分文章'};
  assert.equal(needsTimedVisualRecovery(question,{maxScore:2,awardedScore:0}),true);
  assert.equal(needsTimedVisualRecovery(question,{maxScore:2,awardedScore:null,
    needsReview:true}),true);
  assert.equal(needsTimedVisualRecovery(question,{maxScore:2,awardedScore:1,
    needsReview:true}),true);
  assert.equal(needsTimedVisualRecovery(question,{maxScore:2,awardedScore:1}),false);
  assert.equal(needsTimedVisualRecovery({...question,studentAnswer:'无法辨认'},
    {maxScore:2,awardedScore:1,needsReview:false}),true);
  assert.equal(needsTimedVisualRecovery({prompt:'解释词语'},
    {maxScore:2,awardedScore:0}),false);
});

test('阅读题引用印刷画线句不触发寻找学生画线的重复模型调用',()=>{
  assert.equal(timedVisualMarkQuestion({prompt:'画线句运用了一系列数字，这样写有什么好处？'}),false);
  assert.equal(needsTimedVisualRecovery({prompt:'读画线句并解释含义'},
    {maxScore:4,awardedScore:0}),false);
  assert.equal(timedVisualMarkQuestion({prompt:'请在文中用“____”画出两处句子'}),true);
  assert.equal(timedVisualMarkQuestion({prompt:'圈画两个关键词'}),true);
});

test('画线题放大复核只接收明确的非空作答与有效分数',()=>{
  const base={studentAnswer:'两处已画线的阅读证据句子',maxScore:2,awardedScore:2,
    needsReview:false,basis:'原图有两处画线，符合评分标准。'};
  assert.equal(validTimedBlankRecovery(base,{visualMarks:true}),true);
  assert.equal(validTimedBlankRecovery({...base,studentAnswer:'未填写'},{visualMarks:true}),false);
  assert.equal(validTimedBlankRecovery({...base,studentAnswer:'无法辨认'},{visualMarks:true}),false);
  assert.equal(validTimedBlankRecovery({...base,awardedScore:3},{visualMarks:true}),false);
  assert.equal(validTimedBlankRecovery({...base,needsReview:true},{visualMarks:true}),false);
  assert.equal(timedBlankRecoveryRejection({sequenceNo:5,questionNumber:'四-3',...base},
    targets,5,{visualMarks:true}),null);
  assert.equal(timedBlankRecoveryRejection({sequenceNo:5,questionNumber:'四-3',
    ...base,studentAnswer:'未填写'},targets,5,{visualMarks:true}),'blank_answer');
  assert.equal(timedBlankRecoveryRejection({sequenceNo:5,questionNumber:'四-3',
    ...base,needsReview:true},targets,5,{visualMarks:true}),'needs_review');
});

test('可信画线一处与两处满分细则冲突时给部分分，无线段或无细则不猜分',()=>{
  const candidate={studentAnswer:'画到了文章中一处具体而有效的证据句子',maxScore:2,
    awardedScore:0,needsReview:false,basis:'学生仅画出1处有效证据，按未完成要求计0分。'};
  const criteria='至少两处有效证据得2分，只有一处或依据不充分酌情扣分。';
  assert.equal(reconcileTimedVisualPartialCredit(candidate,{criteria,regionCount:1}).awardedScore,1);
  assert.equal(reconcileTimedVisualPartialCredit(candidate,{criteria,regionCount:0}),candidate);
  assert.equal(reconcileTimedVisualPartialCredit(candidate,
    {criteria:'必须两处才给分',regionCount:1}),candidate);
  assert.equal(reconcileTimedVisualPartialCredit({...candidate,basis:'没有确认有效证据'},
    {criteria,regionCount:1}).awardedScore,0);
});

test('两处证据的横线题区分圈画与跨行一句，满分须有两句独立横线',()=>{
  assert.equal(timedUnderlineSentenceQuestion({prompt:'找出至少两处证据，用“____”画出来'}),true);
  assert.equal(timedUnderlineSentenceQuestion({prompt:'圈画两个词语'}),false);
  const base={maxScore:2,needsReview:false,basis:'只有一句确有横线，另一处只是圈画。'};
  assert.equal(validTimedUnderlineRecovery({...base,awardedScore:1,
    studentAnswer:'横线①：它每天都要修补自己的网，一直持续了两个月。'}),true);
  assert.equal(validTimedUnderlineRecovery({...base,awardedScore:2,
    studentAnswer:'画出两个原文片段，其中一个仅被圈出。'}),false);
  assert.equal(validTimedUnderlineRecovery({...base,awardedScore:2,
    studentAnswer:'横线①：同一句跨行的前半部分；横线②：同一句跨行的前半部分'}),false);
  assert.equal(validTimedUnderlineRecovery({...base,awardedScore:2,
    studentAnswer:'横线①：第一句完整证据。；横线②：第二句完整证据。'}),true);
});
