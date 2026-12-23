import {test} from 'node:test';
import assert from 'node:assert/strict';
import {scoreAmbiguousInk} from '../timed-score-recovery.mjs';
import {normalizeTimedScores} from '../../server/src/timed-score.js';
import {calculatedTotal,workingPaper} from '../../server/src/timed-working-score.js';
function setup(){
 const q={number:'六-2',studentAnswer:'有手写笔迹',uncertainty:'连笔较多，无法可靠转写',prompt:'读句子，完成改写'};
 const r={questionNumber:'六2',sequenceNo:1,questionIndex:0,awardedScore:null,maxScore:3,needsReview:true,
  studentAnswer:q.studentAnswer,basis:'有重写笔迹，无法确认有效作答，暂不给分。'};
 const refs=[{number:'六、2',answer:'例句',maxScore:3}];
 const p={sequenceNo:1,questions:[q]},report={pages:[p]},rows=[r];
 return {r,q,p,report,refs,rows,apply:()=>scoreAmbiguousInk(report,rows,refs)};
}
test('有作答但无法判读：零分进入合分，教师仍可改分，不替代教师审定',()=>{
 const {apply,report,rows,r}=setup();
 assert.equal(apply().length,1);assert.equal(apply().length,0);
 const {items}=normalizeTimedScores(report.pages,rows,{hasReference:true});
 assert.equal(items[0].awardedScore,0);assert(items[0].needsReview);
 assert.equal(calculatedTotal(items,3),0);
 const analysis={questionScores:items,scoring:{fullScore:3},manualAudit:{tasks:[{...items[0],decision:{score:2,source:'teacher',text:'已核'}}]}};
 assert.equal(workingPaper({analysis}).total,2);assert.equal(r.awardedScore,0);
});
test('连笔、跨栏仿写和选择字母含糊可计零，题号不固定',()=>{
 for(const text of ['答题横线上手写较拥挤，不能逐字转写','有续写字迹，多处无法可靠辨认','草写字母无法可靠区分两项']){
  const {q,r,apply}=setup();q.uncertainty=text;r.basis=text;
  assert.equal(apply().length,1);assert.equal(r.awardedScore,0);
 }
});
test('已给部分分、非法分、错位、错满分、空白漏项或执行异常不覆盖',()=>{
 for(const patch of [{awardedScore:1.5},{awardedScore:-1},{awardedScore:undefined},{awardedScore:0},
   {questionNumber:'八'},{maxScore:2},{maxScore:null},{isComposition:true},{scoreDiagnostic:{reason:'invalid_award'}},
   {crossPageNeedsReview:true},{rawAwardedScore:1},{studentAnswer:''},{basis:'接口失败，无法确认笔迹'},
   {basis:'疑似手写，但评分标准缺失，无法判断'},{basis:'未返回有效结果'},{basis:'无法确认，可能可得1分'}]){
   const d=setup();Object.assign(d.r,patch);const before=structuredClone(d.rows);
   assert.equal(d.apply().length,0);assert.deepEqual(d.rows,before);
 }
});
test('缺页、误归邻题、重复记录、缺标准、作文、无手写证据不判零',()=>{
 for(const alter of [d=>d.p.missing=true,d=>d.report.missingPrintedPages=[2],d=>d.refs.length=0,
   d=>d.refs.push({...d.refs[0]}),d=>d.rows.push({...d.r}),d=>d.q.printed={kind:'essay'},
   d=>d.q.printed={continuesNextSheet:true},d=>d.q.answerEvidence={printedMatch:true},
   d=>{d.q.studentAnswer='';d.q.uncertainty='未见答题区'},
   d=>{d.p.questions.push({number:'七',studentAnswer:'其他题作答'});d.r.studentAnswer='其他题作答'}]){
   const d=setup();alter(d);assert.equal(d.apply().length,0);assert.equal(d.r.awardedScore,null);
 }
});
