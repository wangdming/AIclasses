import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hint,accumulate,observe,reviewSignals,version,topic,verdict} from '../src/timed-experience.js';
import {manualQueue,submitManual} from '../src/timed-manual-review.js';
test('只有已验证的经验被送入对应阶段',()=>{
  assert.match(hint('read'),/手写照抄/);assert.match(hint('score'),/指定的对象/);
  assert.doesNotMatch(hint('score')+hint('read'),/形似非选项|具体符号定义|学号|题号为/);
  assert.equal(hint('english'),'');assert.equal(topic({prompt:'修改下面的语段'}),'editing');
  assert.equal(verdict(null,0),'missing');assert.equal(verdict(0,0),'match');
});
test('经验表只保存类别与计数，候选不能改分',async()=>{
  const log=[],client={query:async(sql,args)=>{log.push(args);}};
  const report={experienceVersion:version,locationGaps:[{}]},row={prompt:'仿写',awardedScore:1,studentAnswer:'敏感内容'};
  await accumulate(client,report,row,2);await observe(client,report,[row]);
  assert.deepEqual(log,[[version,'imitation','raised'],[version,'location',1]]);
  assert.equal(row.awardedScore,1);
  const r=reviewSignals([{edition:version,topic:'imitation',outcome:'raised',samples:'3'}]);
  assert.equal(r[0].status,'待复核');assert.throws(()=>reviewSignals([{edition:'legacy',topic:'原文'}]));
});
test('教师一次有效审定只计一次，重试和冲突不能重复计',async()=>{
  const g={id:'g',group_no:1,status:'ready',analysis:{experienceVersion:version,
    questionScores:[0,1].map(i=>({sequenceNo:1,questionIndex:i,questionNumber:'一-'+(i+1),needsReview:true,awardedScore:1,maxScore:2}))}};
  const body={...manualQueue([g]).pending[0],score:2,text:'人工处理'},events=[];
  const client={release(){},async query(sql,args){
    if(sql.includes('INSERT INTO chinese_grading_experience'))events.push(args);
    return {rows:[g],rowCount:1};
  }};
  const opt={db:{connect:async()=>client},batch:{id:'b',subject_code:'chinese',status:'ready'},body,teacherId:'t'};
  await submitManual(opt);await submitManual(opt);
  await assert.rejects(submitManual({...opt,body:{...body,score:0}}));
  assert.deepEqual(events,[[version,'other','raised']]);
});
