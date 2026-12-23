import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../src/grading/timed-homework.js',import.meta.url),'utf8');
const make=new Function('state','manualTarget',source.slice(source.indexOf('  const sameQuestion='),
  source.indexOf('  function setupMultiReview('))+source.slice(source.indexOf('  function advanceManual('),
  source.indexOf('  function setupManual('))+';return {orderTasks,advanceManual}');
test('按题顺序跨学生，保存后跳过已提交项，恢复按学生排序',()=>{
 const queue=['一-1','二-2','一1','二-2'].map((questionNumber,i)=>({
  questionNumber,groupId:String(i>>1),groupNo:(i>>1)+1,sequenceNo:1,questionIndex:i%2
 }));
 const {orderTasks,advanceManual}=make({ink:{timedQuestionKey:v=>v.replace('-','')}},(_,t)=>t);
 const s={order:'question',current:queue[0]};
 s.pending=orderTasks(s,queue);
 assert.deepEqual(s.pending,[queue[0],queue[2],queue[1],queue[3]]);
 assert.equal(advanceManual(s,{pending:queue.slice(1),total:4}),queue[2]);
 s.order='student';assert.deepEqual(orderTasks(s,s.pending),queue.slice(1));
});
