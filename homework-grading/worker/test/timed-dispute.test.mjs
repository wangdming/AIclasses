import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewDisputes} from '../timed-dispute.mjs';
const run=async({answer='云?',score=2,prior=2,repeat=false,num=1,fail=false,patch={}}={})=>{
 const questions=Array.from({length:num},(_,i)=>({number:'三-'+(i+1),studentAnswer:'云？',prompt:'解释含义',
   printed:{kind:'written',stem:'解释含义'},answerEvidence:{confirmed:true}}));
 const rows=questions.map(({number},i)=>({sequenceNo:1,questionIndex:i,questionNumber:number,studentAnswer:'云？',
   needsReview:true,basis:'得分依据',awardedScore:prior,maxScore:3,...patch}));
 const calls=[];
 const log=await reviewDisputes({pages:[{sequenceNo:1,questions}],standards:questions.map(q=>({number:q.number,
   answer:'标准答案',maxScore:3})),imageFor:()=>'/example',rows,runTask:async opts=>{
    calls.push(opts);if(fail)throw Error('timeout');
    const {items}=JSON.parse(opts.suffix);
    const ret=items.map(({id})=>opts.images.length?{id,state:'complete',answer}:{id,score,basis:'评分说明',review:false});
    return {items:repeat?ret.concat(ret):ret};
 }});
 return {log,rows,calls};
};
test('blind read excludes keys, verification excludes photo and old grade',async()=>{
 const {rows,calls}=await run();
 assert.equal(rows[0].needsReview,false);
 assert.equal(calls.length,2);
 assert.doesNotMatch(calls[0].suffix,/标准答案|云|得分依据/);
 assert.equal(calls[1].images.length,0);
 assert.doesNotMatch(calls[1].suffix,/得分依据/);
});
test('missing score gets a proposal but keeps review',async()=>{
 const {rows}=await run({prior:null,score:0});
 assert.equal(rows[0].awardedScore,0);assert.equal(rows[0].needsReview,true);
});
test('different scores do not silently replace prior',async()=>{
 const {rows}=await run({score:1});assert.equal(rows[0].awardedScore,2);assert.equal(rows[0].answerNeedsReview,true);
});
test('no manufactured points on uncertainty, duplicate id, wrong scale, punctuation or network failure',async()=>{
 for(const options of [{answer:'云'},{answer:'不是云？'},{score:4},{fail:true},{repeat:true},{answer:''}]){
  const {rows}=await run({prior:null,...options});assert.equal(rows[0].awardedScore,null);
 }
});
test('bounded and excludes protected rows',async()=>{
 const {calls,log}=await run({num:8});assert.equal(log[0].requested,6);assert.equal(calls.length,2);
 assert.ok(calls.every(c=>c.maxAttempts===1&&!c.retryTruncated));
 for(const patch of [{choiceNeedsReview:true},{crossPageNeedsReview:true},{isComposition:true},{maxScore:0}]){
  assert.equal((await run({patch})).calls.length,0);
 }
});

test('discarded marks are graded anew against the verified transcript and unique scale',async()=>{
 for(const patch of [{studentAnswer:'另一个题目的文字'},{maxScore:4}]){
   const {rows}=await run({patch,score:1});
   assert.equal(rows[0].maxScore,3);assert.equal(rows[0].awardedScore,1);
   assert.ok(rows[0].needsReview);assert.equal(rows[0].studentAnswer,'云？');
 }
});
import {compareProposals} from '../timed-dispute.mjs';
test('仅在同一次任务同一题同作答同分制下对比分差，保留原建议分',()=>{
 const base={questionNumber:'二-2',sequenceNo:1,questionIndex:0,maxScore:4,awardedScore:2,studentAnswer:'难道不是？'};
 for(const edit of [{studentAnswer:'难道是？'},{studentAnswer:'难道不是'},{maxScore:3},{questionIndex:1},{isComposition:true}]){
  assert.equal(compareProposals([base],[{...base,awardedScore:1,...edit}]).length,0);
 }
 const r={...base,studentAnswer:'难道 不 是?',awardedScore:4};
 assert.equal(compareProposals([base],[r]).length,1);
 assert(r.needsReview);assert.equal(r.awardedScore,4);
});
test('有分且复读仍冲突时不反复读同图，缺分仍可补评，批内其他题正常核实',async()=>{
 const questions=['七1','七2','七3','七4'].map(number=>({number,studentAnswer:'山顶',printed:{stem:'解释含义',kind:'written'},
  answerEvidence:{confirmed:number==='七4'}}));
 const standards=questions.map(q=>({number:q.number,maxScore:2,answer:'山顶'}));
 const rows=questions.map((q,i)=>({sequenceNo:1,questionIndex:i,questionNumber:q.number,studentAnswer:'山顶',
  basis:'合理',needsReview:true,answerNeedsReview:i!==3,maxScore:2,awardedScore:i===2?null:2}));
 const calls=[];
 const log=await reviewDisputes({pages:[{sequenceNo:1,questions}],standards,rows,imageFor:()=>true,
  checks:[{sequenceNo:1,questionIndex:0,number:'七-1',reviewReasons:['冲突']}],
  runTask:async opts=>{
   const {items}=JSON.parse(opts.suffix);calls.push(items.map(x=>x.id));
   return {items:items.map(({id})=>opts.images.length?{id,state:'complete',answer:'山顶'}:{id,score:2,basis:'合理',review:false})};
  }});
 assert.deepEqual(calls,[['1-2','1-3'],['1-2','1-3']]);
 assert.deepEqual(log[0].reasons,{protected_column:1,unresolved_ink:1});
 assert.deepEqual(rows.map(x=>x.needsReview),[true,true,true,false]);assert.equal(rows[2].awardedScore,2);
});
test('无额外证据时记录跳过原因，保留分数和待核状态',async()=>{
 const {calls,rows,log}=await run({patch:{studentAnswer:'云!'}});
 assert.equal(calls.length,0);assert.equal(log[0].view,'skipped');
 assert.equal(rows[0].awardedScore,2);assert(rows[0].needsReview);
});

import {inspectShortAnswers} from '../timed-dispute.mjs';
function makeShort(kind='written'){
 const num=kind==='written',number='四（七）-2';
 const answer=num?'456':'C',studentAnswer=num?'485':'B';
 const q={number,studentAnswer,printed:{kind,stem:num?'应付多少元？':'请选择一项'}};
 const standards=[{number:'四(七)2',answer,maxScore:3,criteria:'选C得3分，错选或未选不得分'}];
 const r={sequenceNo:1,questionIndex:0,questionNumber:number,studentAnswer,maxScore:3,awardedScore:0,
   basis:'评分依据',needsReview:false};
 return {q,r,pages:[{sequenceNo:1,questions:[q]}],rows:[r],standards};
}
test('评分一致性只检查同题同分制的确定性冲突，不改建议分',()=>{
 for(const kind of ['written','choice']){
   const {q,r,pages,rows,standards}=makeShort(kind);
   assert.equal(inspectShortAnswers(pages,rows,standards).length,0);
   q.studentAnswer=kind==='written'?'487':'D';
   assert.equal(inspectShortAnswers(pages,rows,standards).length,1);
   assert.equal(r.awardedScore,0);assert(r.needsReview);
 }
 const {r,pages,rows,standards}=makeShort('choice');
 r.awardedScore=3;
 assert.equal(inspectShortAnswers(pages,rows,[...standards,...standards]).length,0);
 assert.equal(inspectShortAnswers(pages,rows,standards).length,1);assert(r.needsReview);
});
test('中间补评曾有分歧，末次与初评相同也保留审核',()=>{
 const {r}=makeShort();const a={...r};
 assert.equal(compareProposals([a],[r],[{rows:[{...r,awardedScore:2}],stage:'补评'}])[0].first,2);
 assert.equal(r.awardedScore,0);assert(r.answerNeedsReview);
});
test('独立核读不给模型原答案或分值，确认相同放行，不同或存疑转核分，接口失败保留原结果',async()=>{
 for(const answer of ['485','４８５','486','uncertain','error']){
  const data=makeShort();
  let calls=0;
  await reviewDisputes({...data,verifyShort:true,imageFor:()=>true,runTask:async opts=>{
   calls++;assert.doesNotMatch(opts.suffix,/485|456|评分依据/);
   if(answer==='error')throw Error('failure');
   return {items:[{id:'1-0',state:answer==='uncertain'?'uncertain':'complete',answer}]};
  }});
  assert.equal(calls,1);assert.equal(data.r.awardedScore,0);assert.equal(data.r.needsReview,['486','uncertain'].includes(answer));
 }
});
test('仅勾形选择题触发盲读，普通选项、修改病句、无参考标准均不额外调用',async()=>{
 for(const [kind,edited,expected] of [['choice',true,1],['choice',false,0],['revision',false,0],['choice',null,0]]){
  const data=makeShort(kind);if(edited)data.q.studentAnswer='B（手写作钩状大写字母）';
  if(edited===null)data.standards=[];
  let calls=0;
  await reviewDisputes({...data,verifyShort:true,imageFor:()=>true,runTask:async()=>{
   calls++;return {items:[{id:'1-0',state:'complete',answer:'D'}]};
  }});
  assert.equal(calls,expected);assert.equal(data.r.needsReview,!!expected);
 }
});
test('整张有模糊项时仍核对独立短答案，不触碰缺页或跨张作答',async()=>{
 for(const [missing,continues,expected] of [[true,false,0],[false,false,1],[false,true,0]]){
  const d=makeShort('choice');
  Object.assign(d.pages[0],{missing,unreadable:true});
  d.q.studentAnswer='B（勾形）';d.q.printed.continuesNextSheet=continues;
  let calls=0;
  await reviewDisputes({...d,verifyShort:true,imageFor:()=>true,runTask:async()=>{
   calls++;return {items:[{id:'1-0',state:'complete',answer:'B'}]};
  }});
  assert.equal(calls,expected);
  inspectShortAnswers(d.pages,d.rows,d.standards);
  assert.equal(d.r.needsReview,continues);assert.equal(d.r.awardedScore,0);
 }
});
