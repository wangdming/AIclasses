// Local, synthetic examples. No network, account, database or model.
import test from 'node:test';
import assert from 'node:assert/strict';
import {workingPaper, calculatedTotal} from '../../homework-grading/server/src/timed-working-score.js';
import {collectionStatus, collectionSummary} from '../../homework-grading/server/src/collection-status.js';
import {syncCollectionGrading} from '../../homework-grading/server/src/collection-result.js';

const quiz = () => [4,0,3].map((awardedScore,index)=>({
  sequenceNo:1, questionIndex:index, questionNumber:'一-'+(index+1),
  maxScore:[4,2,4][index], awardedScore, needsReview:index===1
}));
test('01 同一份十分卷，暂计分、更正和空值分开',()=>{
  const questionScores=quiz();
  const g={analysis:{questionScores,scoring:{fullScore:10}}};
  const initial=workingPaper(g);
  assert.equal(initial.total,7);
  g.analysis.manualAudit={tasks:[{...questionScores[1],
    decision:{source:'teacher',score:2,text:'原图上有正确单位，补回 2 分'}}]};
  const corrected=workingPaper(g);
  assert.equal(corrected.total,9);
  assert.equal(corrected.report.scoring.provisionalScore,9);
  assert.equal(corrected.report.scoring.awardedScore,null);
  assert.equal(corrected.report.scoring.needsReview,true);
  assert.equal(questionScores[1].awardedScore,0);
  const missing=quiz(); missing[1].awardedScore=null;
  const duplicate=quiz(); duplicate[2].questionNumber='一-2';
  assert.equal(calculatedTotal(missing,10),null);
  assert.equal(calculatedTotal(duplicate,10),null);
  console.log('初始',initial.total,'教师暂改后',corrected.total,'原记录',questionScores[1].awardedScore,
    '待复核',corrected.report.scoring.needsReview,'缺分',calculatedTotal(missing,10),'重复题号',calculatedTotal(duplicate,10));
});

const time = s=>'2026-12-28T'+s+'+08:00';
const due_at=time('18:00:00');
const received=s=>({effective_source:'parent',effective_submitted_at:time(s)});
test('02 比较截止前后两份名单，按学生记录而非按照片数',()=>{
  const roster=[received('17:55:00'),received('18:00:00'),{draft_count:2},
    {paper_received_at:time('17:40:00')},{exempt_at:time('16:00:00')},{}].map(r=>({due_at,...r}));
  const stamp=new Date(time('18:00:00')), after=new Date(time('18:00:01'));
  const states=now=>roster.map(r=>collectionStatus(r,now));
  assert.deepEqual(states(stamp),['submitted','submitted','draft','paper_received','exempt','pending']);
  const before=states(after);
  assert.deepEqual(before,['submitted','submitted','missing','paper_received','exempt','missing']);
  const first=collectionSummary(roster,after);
  Object.assign(roster[2],received('18:05:00'));
  const now=new Date(time('18:06:00'));
  const second=collectionSummary(roster,now);
  const key=s=>[s.target,s.submitted,s.late,s.paper_received,s.missing];
  assert.deepEqual(key(first),[5,2,0,1,2]);
  assert.deepEqual(key(second),[5,3,1,1,1]);
  assert.deepEqual(states(now),['submitted','submitted','late','paper_received','exempt','missing']);
  assert.equal(second.submitted-second.late,2);
  console.log('应交、电子已交、迟交、纸本、未交',key(first),'→',key(second));
  // Counterexample: the helper expects exactly one current record per student.
  const doubled=collectionSummary([...roster,roster[2]],now);
  assert.deepEqual(key(doubled),[6,4,2,1,1]);
  console.log('错误地重复一行',key(doubled));
});

// Replace database reads and capture the single attempted update. This
// verifies the aggregation branch, not persistence, locking or a live UI.
async function runStatus(statuses){
  const writes=[];
  const client={async query(sql,values){
    if(sql.startsWith('SELECT r.id,')) return {rows:[{id:7,class_homework_id:12}]};
    if(sql.startsWith('SELECT status,')) return {rows:statuses.map(status=>({status}))};
    assert.match(sql,/^UPDATE public\.parent_homework_grading_runs/);
    writes.push(values);
    return {rows:[]};
  }};
  await syncCollectionGrading(client,1);
  assert.equal(writes.length,1);
  return writes[0][1];
}
test('03 同样收到两份，页处理状态不同',async()=>{
  const rows=[received('17:20:00'),received('17:40:00')];
  const {target,submitted}=collectionSummary(rows,new Date(due_at));
  assert.deepEqual([target,submitted],[2,2]);
  for(const [statuses,expected] of [
    [['queued','queued'],'queued'],[['graded','queued'],'processing'],
    [['graded','failed'],'failed'],[['graded','graded'],'ready']
  ]){
    const actual=await runStatus(statuses);
    assert.equal(actual,expected);
    console.log('收件',submitted+'/'+target,'页状态',statuses.join(' + '),'→',actual);
  }
});
