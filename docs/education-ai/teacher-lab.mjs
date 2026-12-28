// Fixed, synthetic inputs. No model, student account, network or external modules.
import assert from 'node:assert/strict';
import {workingPaper} from '../../homework-grading/server/src/timed-working-score.js';
import {collectionStatus,collectionSummary} from '../../homework-grading/server/src/collection-status.js';

function grade(changed){
  const questionScores=[3,0,3].map((awardedScore,i)=>({
    sequenceNo:1,questionIndex:i,questionNumber:'一-'+(i+1),
    maxScore:[3,2,5][i],awardedScore,needsReview:i!==0
  }));
  const report={questionScores,scoring:{fullScore:10,awardedScore:null,needsReview:true}};
  const edits=changed.map(i=>({...questionScores[i],
    decision:{source:'teacher',score:questionScores[i].maxScore,
      text:i===1?'原图的单位正确':'另页有完整推导'}}));
  const g={analysis:{...report,manualAudit:{tasks:edits}}};
  const x=workingPaper(g);
  assert.deepEqual(questionScores.map(q=>q.awardedScore),[3,0,3]);
  assert.equal(x.report.scoring.awardedScore,null);
  assert.equal(x.report.scoring.needsReview,true);
  return {scores:x.report.questionScores.map(q=>q.awardedScore),total:x.total,
    review:x.report.questionScores.filter(q=>q.needsReview).map(q=>q.questionIndex+1)};
}
const grading=[[],[1],[2],[1,2]].map(grade);
assert.deepEqual(grading,[
  {scores:[3,0,3],total:6,review:[2,3]},
  {scores:[3,2,3],total:8,review:[3]},
  {scores:[3,0,5],total:8,review:[2]},
  {scores:[3,2,5],total:10,review:[]}
]);

const stamp=t=>'2026-12-28T'+t+':00+08:00';
const electronic=t=>({effective_source:'parent',effective_submitted_at:stamp(t)});
const onTime=electronic('17:40'), paper={paper_received_at:stamp('17:30')};
const draft={draft_count:1};
function snapshot(after){
  const now=new Date(stamp(after?'18:30':'18:15'));
  const math=[onTime,electronic('18:10'),after?electronic('18:20'):draft,paper,{exempt_at:stamp('16:00')},{}];
  const reading=[onTime,onTime,paper,{},onTime,after?electronic('18:25'):draft];
  const tasks=[math,reading].map(rows=>{
    const list=rows.map(r=>({...r,due_at:stamp('18:00')}));
    const c=collectionSummary(list,now);
    const missing=list.flatMap((r,i)=>collectionStatus(r,now)==='missing'?['B'+(i+1)]:[]);
    assert.equal(missing.length,c.missing);
    assert.equal(c.target,c.submitted+c.paper_received+c.missing);
    return {target:c.target,submitted:c.submitted,late:c.late,paper:c.paper_received,missing};
  });
  // Teacher-side comparison of two independent lists, not an automatic notification.
  const anyMissing=[...new Set(tasks.flatMap(t=>t.missing))].sort();
  return {tasks,anyMissing};
}
const statistics=[snapshot(false),snapshot(true)];
assert.deepEqual(statistics[0].tasks.map(t=>t.missing),[['B3','B6'],['B4','B6']]);
assert.deepEqual(statistics[0].anyMissing,['B3','B4','B6']);
assert.deepEqual(statistics[1].tasks.map(t=>t.missing),[['B6'],['B4']]);
assert.deepEqual(statistics[1].anyMissing,['B4','B6']);
assert.deepEqual(statistics.map(s=>s.tasks.map(t=>[t.target,t.submitted,t.late,t.paper])),
  [[[5,2,1,1],[6,3,0,1]],[[5,3,2,1],[6,4,1,1]]]);
console.log(JSON.stringify({grading,statistics},null,2));
