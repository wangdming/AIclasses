import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';
import {blankLayout,validateLayout,attachLayout} from '../timed-blank-layout.mjs';
import {projectAnswerZones} from '../timed-answer-zones.mjs';
import {resolveAnswers,isPrinted,scoreEstablished,guardAnswers} from '../timed-answer-evidence.mjs';
import {checkColumns,columnTargets,protectColumnScores} from '../timed-column-check.mjs';
import {recoverAbsentScores} from '../timed-score-recovery.mjs';
import {normalizeTimedScores} from '../../server/src/timed-score.js';
import {sameTimedQuestion} from '../../server/src/answer-ink.js';

const plan={printedPage:1,questionNumbers:['七、7']};
const example='一阵风来，远方的草原像绿海。';
const printed={number:'七7',stem:'仿写句子',example,kind:'written',column:1,
  crossColumn:false,continuesNextSheet:false,areas:[{column:2,left:520,top:40,right:880,bottom:90}],confidence:94};
const raw={printedPage:1,columns:2,questions:[printed],hasEssayBodySpace:false};
const fixture=(answer=example)=>{
  const report={pages:[{sequenceNo:1,printedPage:1,questions:[{number:'七-7',prompt:'仿写句子',studentAnswer:answer}]}]};
  attachLayout(report,{pages:[validateLayout(raw,plan)]});
  return {report,q:report.pages[0].questions[0]};
};
test('新卷只发送空白图、题号，批内并发共建一次，其他批次必须重建',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'layout-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  let calls=0;
  const args={batchId:'one',agentId:'test',images:['blank'],blankSha256:'a'.repeat(64),directory,
    map:{pages:[plan]},runTask:async req=>{calls++;assert.deepEqual(req.images,['blank']);return raw;}};
  const [one,two]=await Promise.all([blankLayout(args),blankLayout(args)]);
  assert.equal(calls,1);assert.deepEqual(one.pages,two.pages);
  const other=await blankLayout({...args,batchId:'two'});
  assert.equal(calls,2);assert.notEqual(one.fingerprint,other.fingerprint);
  assert.equal(other.pages[0].questions[0].crossColumn,true);
});
test('不依赖已知哈希和三栏比例，错误题号、越界和低可信位置不进入定位',()=>{
  const layout={pages:[validateLayout(raw,plan)]};
  const aligned={method:'verified_orb',inliers:90,inlierRatio:.8,coverage:.7,printedPage:1,
    templateSize:[900,1300],sourceScale:1,templateToPhoto:[[1,0,0],[0,1,0],[0,0,1]]};
  const zones=projectAnswerZones(layout,aligned,{width:900,height:1300});
  assert.equal(zones['七7'][0].panel,1);assert.equal(zones['七7'][0].x,.52);
  assert.throws(()=>validateLayout(raw,{...plan,questionNumbers:['六1']}));
  for(const bad of [{confidence:40},{areas:[{...printed.areas[0],right:1060}]}]){
    assert.deepEqual(validateLayout({...raw,questions:[{...printed,...bad}]},plan).questions[0].areas,[]);
  }
});
test('印刷范句与独立空白确认，记零且不评印刷内容；单独文字匹配不能给零',async()=>{
  const {report,q}=fixture();assert.ok(isPrinted(q,example));
  const c={sequenceNo:1,questionIndex:0,number:q.number,originalAnswer:example,observation:{state:'blank',text:'',ending:'none'}};
  resolveAnswers(report,[c]);assert.equal(q.studentAnswer,'未填写');
  const {fixed}=await scoreEstablished({sequenceNo:1,questions:[{...q,questionIndex:0}]},
    [{number:q.number,maxScore:3,answer:'示例'}],4,()=>assert.fail('unexpected request'));
  assert.equal(fixed[0].awardedScore,0);assert.equal(fixed[0].needsReview,false);
  const ambiguous=fixture();resolveAnswers(ambiguous.report,[]);
  assert.equal(ambiguous.q.answerEvidence.confirmed,false);
  const rr={sequenceNo:1,questionIndex:0,questionNumber:q.number,studentAnswer:example,awardedScore:3};
  guardAnswers(ambiguous.report.pages,[rr]);assert.equal(rr.awardedScore,null);assert.equal(rr.needsReview,true);
});
test('有效句末标点独立确认，只发送文字评分，守住原题和固定满分',async()=>{
  const {report,q}=fixture('行尾有涂改，另写文字');const answer='难道不值得称赞吗？';
  const c={sequenceNo:1,questionIndex:0,number:q.number,originalAnswer:q.studentAnswer,agreed:true,
    observation:{state:'complete',text:answer,ending:'visible',location:'另一栏顶部'}};
  resolveAnswers(report,[c]);assert.equal(q.studentAnswer,answer);
  const args=[{sequenceNo:1,questions:[{...q,questionIndex:0}]},[{number:q.number,maxScore:3,answer:'示例'}],4];
  const valid={id:'1-0',basis:'已核对',score:3,review:false};
  const {fixed}=await scoreEstablished(...args,async req=>{
    assert.deepEqual(req.images,[]);assert.ok(req.suffix.includes(answer));return {items:[valid]};
  });
  assert.equal(fixed[0].studentAnswer,answer);assert.equal(fixed[0].maxScore,3);
  for(const items of [[valid,valid],[{...valid,score:4}],[{...valid,id:'1-3'}]]){
    assert.equal((await scoreEstablished(...args,async()=>({items}))).fixed.length,0);
  }
  guardAnswers(report.pages,fixed);assert.equal(fixed[0].awardedScore,3);
  fixed[0].studentAnswer='改成别的句子';guardAnswers(report.pages,fixed);assert.equal(fixed[0].awardedScore,null);
});
test('六道折行题按四加二独立复核、无模板坐标使用整张，评分冲突仍保留',async t=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'col-'));t.after(()=>fs.rm(tmp,{recursive:true,force:true}));
  const photo=path.join(tmp,'p.jpg');await sharp({create:{width:80,height:80,channels:3,background:'white'}}).jpeg().toFile(photo);
  const page={sequenceNo:1,questions:Array.from({length:6},(_,i)=>({...fixture('新答案').q,number:'八'+i}))};
  assert.equal(columnTargets(page,null).length,6);
  const calls=[];
  const checks=await checkColumns({report:{pages:[page]},tmp,photos:[{sequenceNo:1}],originals:[photo],runTask:async req=>{
    const data=JSON.parse(req.suffix.split('<task_metadata>')[1].split('</task_metadata>')[0]);
    calls.push(data.questions.length);
    return {observations:data.questions.map(({number,questionIndex})=>({number,questionIndex,state:'complete',text:'新答案',ending:'visible',topic:'matches',pattern:'present',location:'末尾'}))};
  }});
  assert.deepEqual(calls,[4,2]);assert.equal(checks.length,6);
  const r={sequenceNo:1,questionIndex:5,questionNumber:'八5',studentAnswer:'无关文字'};
  protectColumnScores([r],[page],checks);assert.ok(r.answerNeedsReview);
});
test('最后缺项超过两题仍全覆盖，错序与重复不写入，原有记录保持原值',async()=>{
  const page={sequenceNo:1,questions:Array.from({length:9},(_,i)=>({number:'六'+i,questionIndex:i,studentAnswer:'答'+i}))};
  const make=q=>({questionNumber:q.number,questionIndex:q.questionIndex,sequenceNo:1,studentAnswer:q.studentAnswer,
    basis:'依据',referenceAnswer:'参考',awardedScore:2,maxScore:3,needsReview:false});
  const originals=page.questions.slice(0,2).map(make);
  const out=await recoverAbsentScores({pages:[page],standards:page.questions.map(q=>({number:q.number,maxScore:3})),
    questions:originals,same:sameTimedQuestion,normalize:normalizeTimedScores,
    ask:async(p,q)=>({questions:q.questionIndex===4?[make(q),make(q)]:[make(q)]})});
  assert.equal(out.attempts.length,7);assert.equal(out.rows.length,8);
  assert.deepEqual(out.rows.slice(0,2),originals);assert.equal(out.attempts[2].reason,'count');
});
