import assert from 'node:assert/strict';
import test from 'node:test';
import {manualQueue,recordDecision,prepareDecisions} from '../../homework-grading/server/src/timed-manual-review.js';

function sheet(){
  const questionScores=[1,2].map(n=>({
    sequenceNo:1,questionIndex:n-1,questionNumber:'阅读-'+n,questionId:'q'+n,
    maxScore:2,awardedScore:n-1,needsReview:true,basis:'待核',studentAnswer:'示例'+n
  }));
  return {id:'sample',group_no:1,student_id:'sample-1',status:'ready',analysis:{questionScores}};
}
const pending=g=>JSON.parse(JSON.stringify(manualQueue([g]).pending));

test('批改作业工具 · 复核两道题，回看未完成的判断',()=>{
  const g=sheet();
  const [first,last]=pending(g);
  assert.equal(pending(g).length,2);
  const answer={...first,score:2,text:'原文中找到了两处依据'};
  g.analysis.manualAudit=recordDecision(g,answer,'demo');
  assert.deepEqual(pending(g).map(x=>x.questionNumber),['阅读-2']);
  assert.throws(()=>prepareDecisions(g),/还有题目未审定/);
  assert.equal(recordDecision(g,answer,'demo'),null);
  assert.throws(()=>recordDecision(g,{...answer,score:0},'demo'),/已审定/);
  g.analysis.manualAudit=recordDecision(g,{...last,score:0,text:'答非所问'},'demo');
  assert.equal(pending(g).length,0);
  const edit=prepareDecisions(g);
  assert.deepEqual(edit.questionScores.map(q=>q.awardedScore),[2,0]);
  assert.deepEqual(g.analysis.questionScores.map(q=>q.awardedScore),[0,1]);
  console.log('待核 2 → 1 → 0，重复相同决定无新增，原建议 [0,1]，复核副本 [2,0]');
});

test('批改作业工具 · 复核期间作答更新，旧判断不能直接沿用',()=>{
  const g=sheet();
  const body={...pending(g)[0],score:2,text:'两处依据'};
  g.analysis.questionScores[0].studentAnswer='更新的示例';
  assert.throws(()=>recordDecision(g,body,'demo'),/题目已变动/);
  assert.equal(pending(g).length,2);
  const fresh={...pending(g)[0],score:1,text:'重新核对后只找到一处依据'};
  g.analysis.manualAudit=recordDecision(g,fresh,'demo');
  assert.equal(pending(g).length,1);
  console.log('作答更新 → 旧决定被拒 → 刷新重新判断后仍有 1 题待核');
});
