import test from 'node:test';
import assert from 'node:assert/strict';
import {calculatedTotal,workingPaper} from '../src/timed-working-score.js';
const rows=()=>[40,30,30].map((maxScore,i)=>({sequenceNo:1,questionIndex:i,questionNumber:'一-'+(i+1),maxScore,awardedScore:[10.25,0,22.5][i],needsReview:true,isComposition:i===2}));
test('待核分数可合计，保护零分、非作文满分及未知分',()=>{
  assert.equal(calculatedTotal(rows(),100),32.75);
  assert.equal(calculatedTotal(rows().slice(0,2),70),10.25);
  assert.equal(calculatedTotal(rows().map(r=>({...r,awardedScore:0})),100),0);
  for(const value of [null,NaN,'',undefined,41,-1]){
    const r=rows();r[0].awardedScore=value;assert.equal(calculatedTotal(r,100),null);
  }
  const duplicate=rows();duplicate[1].questionNumber='一、1';
  assert.equal(calculatedTotal(duplicate,100),null);
  assert.equal(calculatedTotal(rows(),70),null);
});
test('教师决定先显示于试卷，不提前审定，不改原始证据或复用上一轮',()=>{
  const g={analysis:{scoring:{fullScore:100},questionScores:rows()}};
  assert.equal(workingPaper(g).total,32.75);
  g.analysis.manualAudit={tasks:[{...rows()[1],decision:{source:'teacher',text:'核实',score:2}}]};
  const w=workingPaper(g);
  assert.equal(w.total,34.75);assert.equal(w.report.questionScores[1].awardedScore,2);
  assert.equal(w.report.scoring.needsReview,true);assert.equal(g.analysis.questionScores[1].awardedScore,0);
  g.edited_result={...g.analysis,manualAudit:{appliedAt:'date'}};
  assert.equal(workingPaper(g).total,32.75);
});
import {manualQueue,submitManual} from '../src/timed-manual-review.js';
function staged(){
 const group={id:'a',group_no:1,status:'ready',analysis:{scoring:{fullScore:100},questionScores:rows()}};
 const items=manualQueue([group]).pending.slice(0,2).map(t=>({...t,text:'核对',score:8}));
 const log=[];
 const client={release(){},async query(sql){log.push(sql.split(' ')[0]);return {rows:[group],rowCount:1};}};
 const request=()=>submitManual({db:{connect:async()=>client},batch:{id:'b',status:'ready',subject_code:'chinese'},
 teacherId:'teacher',body:{action:'sheet',items}});
 return {request,items,log,group};
}
test('同页提交两道，第三题待核时合计立即更新，重复提交幂等',async()=>{
 const {request,log,group}=staged();
 const progress=await request();
 assert.equal(progress.workingScore,38.5);
 assert.equal(group.analysis.manualAudit.workingScore,38.5);
 assert.equal(progress.pending.length,1);
 await request();
 assert.equal(log.filter(q=>q==='UPDATE').length,1);
 assert.equal(log.filter(q=>q==='INSERT').length,2);
});
test('不能跨份、跨张、重复提交或接受过期、超界与空串分',async()=>{
 for(const edit of [a=>a.groupId='b',a=>a.sequenceNo=2,a=>a.questionIndex=0,a=>a.score=88,a=>a.score='',a=>a.version='old']){
  const {request,items,log}=staged();edit(items[1]);await assert.rejects(request);
  assert.ok(!log.includes('COMMIT')&&!log.includes('UPDATE'));
 }
});
