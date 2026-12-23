import test from 'node:test';
import assert from 'node:assert/strict';
import {manualQueue,recordDecision,prepareDecisions,submitManual} from '../src/timed-manual-review.js';
import {mountTimedHomework} from '../src/timed-homework.js';

const batch={id:'11111111-1111-4111-8111-111111111111',subject_code:'chinese',status:'ready'};
function group(i){
  return {id:'g'+i,group_no:i,status:'ready',batch_id:batch.id,analysis:{scoring:{sourceType:'uploaded_reference'},
    questionScores:[{sequenceNo:1,questionIndex:0,questionNumber:'三-1',maxScore:3,awardedScore:0,needsReview:true,
      referenceAnswer:'参考',basis:'机器依据',studentAnswer:'示例',isComposition:false},
    {sequenceNo:2,questionIndex:0,questionNumber:'五-1',maxScore:30,awardedScore:30,needsReview:false,isComposition:true}]}};
}
const request=(g,score=2)=>({...manualQueue([g]).pending[0],text:'教师核对',score});
test('先按组再按题，支持额外真值分歧和缺分，不重复已核决定',()=>{
  const a=group(2),b=group(1);b.analysis.questionScores[1].awardedScore=null;
  assert.deepEqual(manualQueue([a,b]).pending.map(r=>r.groupNo),[1,1,2]);
  a.analysis.manualAudit={tasks:[{sequenceNo:2,questionIndex:0,questionNumber:'五-1',maxScore:30,reason:'真值分歧'}]};
  assert.equal(manualQueue([a]).pending[0].reason,'真值分歧');
  const body=request(a,0);
  a.analysis.manualAudit=recordDecision(a,body,'t');
  assert.equal(recordDecision(a,body,'t'),null);
  assert.throws(()=>recordDecision(a,{...body,score:1},'t'));
  assert.equal(manualQueue([a]).pending.length,0);
  assert.equal(prepareDecisions(a).questionScores[1].awardedScore,0);
  assert.equal(a.analysis.questionScores[1].awardedScore,30);
});
test('审核弹窗从序列化待审清单取得真实满分，0 分可提交，缺失时不猜分',()=>{
  const a=group(20);
  const {sequenceNo,questionIndex,questionNumber,maxScore}=a.analysis.questionScores[0];
  a.analysis.manualAudit={tasks:[{sequenceNo,questionIndex,questionNumber,maxScore,page:2}]};
  const [item]=JSON.parse(JSON.stringify(manualQueue([a]))).pending;
  assert.equal(item.maxScore,3);
  const submission={...item,score:0,text:'0分'};
  assert.equal(recordDecision(a,submission,'t').tasks[0].decision.score,0);
  assert.throws(()=>recordDecision(a,{...submission,maxScore:100,score:4},'t'),/满分范围/);
  const b=group(21);
  b.analysis.questionScores[0].maxScore=null;
  assert.equal(manualQueue([b]).pending[0].maxScore,null);
  assert.throws(()=>recordDecision(b,request(b,0),'t'),/满分范围/);
});
test('无效分数、空文字、串题、过期版及跨学科拒绝写入',async()=>{
  const g=group(1),body=request(g);
  for(const change of [{score:null},{score:'2'},{score:NaN},{score:4},{score:-1},{score:0.001},
    {text:' '},{text:'A'.repeat(2001)},{sequenceNo:2},{version:'stale'},{questionNumber:'二-1'}])
    assert.throws(()=>recordDecision(g,{...body,...change},'t'));
  await assert.rejects(()=>submitManual({batch:{...batch,subject_code:'english'}}),/语文/);
  g.analysis.manualAudit=recordDecision(g,body,'t');g.analysis.questionScores[0].awardedScore=1;
  assert.throws(()=>prepareDecisions(g),/已更新/);
});
test('末题提交前仅保存，提交后调用真实逐题汇总，失败可重试，不代替教师审定整份',async()=>{
  const groups=[group(1),group(2)],routes=new Map(),scores=[];
  let fail=true,committed=false;
  const client={release(){},async query(sql,params){
    if(sql.includes('SELECT * FROM timed_homework_groups'))return {rows:groups};
    if(sql.includes('jsonb_to_recordset'))return {rowCount:JSON.parse(params[1]).length};
    if(sql.includes('SET analysis=jsonb_set'))committed=false;
    if(sql==='COMMIT')committed=true;
    if(sql.includes('SET edited_result=')){
      assert.match(sql,/review_source=NULL,status='ready'/);
      const edited=JSON.parse(params[1]);assert.ok(edited.manualAudit.appliedAt);
      groups.find(g=>g.id===params[0]).edited_result=edited;
      scores.push(params[3]);
    }
    return {rowCount:1,rows:[]};
  }};
  const db={connect:async()=>client,query:async(sql,params)=>{
    if(sql.includes('SELECT subject_code')){
      assert.equal(committed,true);
      if(fail){fail=false;throw Error('simulated');}
    }
    return {rows:params?.[1]==='other'?[]:[batch]};
  }};
  mountTimedHomework({get(){},post:(url,handler)=>routes.set(url,handler),patch(){},delete(){}},{db,imageDir:'/tmp'});
  const handler=routes.get('/api/v1/timed-homework/batches/:id/manual-review');
  const send=async(body,teacherId='t')=>{
    const res={code:200,status(n){this.code=n;return this;},json(data){this.data=data;}};
    await handler({params:{id:batch.id},teacherId,body},res);
    return res;
  };
  const first=request(groups[0]),second=request(groups[1],3);
  assert.equal((await send(first,'other')).code,404);
  assert.equal((await send({...first,groupId:'other'})).code,404);
  const progress=(await send(first)).data;
  assert.equal(progress.pending.length,1);
  assert.equal(progress.pending[0].maxScore,3);
  assert.equal(scores.length,0);
  assert.match((await send(second)).data.problem,/已保存/);
  assert.equal((await send({action:'process'})).data.remainingGroups,0);
  assert.deepEqual(scores,[32,33]);
  assert.equal((await send(second)).data.remainingGroups,0);
  assert.deepEqual(scores,[32,33]);
});

test('应用后详情标记新待核题，保存新轮时保留旧轮教师决定',()=>{
  const g=group(33);
  g.analysis.manualAudit=recordDecision(g,request(g),'t');
  g.edited_result={...prepareDecisions(g),manualAudit:{...g.analysis.manualAudit,appliedAt:'first'}};
  assert.equal(manualQueue([g]).pending.length,0);
  g.edited_result.questionScores[1].needsReview=true;
  const p=manualQueue([g]);
  assert.equal(p.pending.length,1);assert.equal(p.pending[0].questionNumber,'五-1');
  g.analysis.manualAudit=recordDecision(g,request(g,25),'t');
  assert.equal(g.analysis.manualAudit.history[0].tasks[0].decision.score,2);
  assert.equal(manualQueue([g]).remainingGroups,1);
  const result=prepareDecisions(g);
  assert.deepEqual(result.questionScores.map(r=>r.awardedScore),[2,25]);
  g.edited_result={...result,manualAudit:{...g.analysis.manualAudit,appliedAt:'second'}};
  assert.equal(manualQueue([g]).remainingGroups,0);
});

test('审定请求不能跨学生、跨轮或跨量表复用',()=>{
  for(const change of [g=>g.student_id='other',g=>g.analysis.questionScores[0].questionId='changed',
      g=>g.analysis.manualAudit={round:3,tasks:[{sequenceNo:1,questionIndex:0,questionNumber:'三-1',maxScore:3}]}]){
    const g=group(1),submission=request(g);change(g);
    assert.throws(()=>recordDecision(g,submission,'teacher'),/题目已变动/);
  }
});

test('定位和审分合成一项，校验照片归属和版本，在一个事务内保存，重试不重复',async()=>{
  const original=group(1),photoId='12345678-1111-4111-8111-111111111111';
  original.analysis.locationGaps=[{questionNumber:'三-1',sequenceNo:1,questionIndex:0}];
  const task=manualQueue([original]);assert.equal(task.total,1);assert.equal(task.pending.length,1);
  assert.equal(task.pending[0].requiresPlacement,true);
  const body={...request(original),placement:{photoId,x:.4,y:.7}};
  let persisted=original,writes=0,rollbacks=0;
  const db={connect:async()=>({release(){},async query(sql,args){
    if(sql==='ROLLBACK')rollbacks++;
    if(sql.includes('SELECT * FROM timed_homework_groups'))return {rows:[structuredClone(persisted)]};
    if(sql.includes('FROM timed_homework_photos'))return {rows:args[1]===photoId?[{sequence_no:1}]:[]};
    if(sql.startsWith('UPDATE timed_homework_groups')){
      persisted=structuredClone(original);writes++;
      persisted.analysis.manualAudit=JSON.parse(args[1]);persisted.analysis.viewerPlacements=JSON.parse(args[3]);
    }
    return {rowCount:1,rows:[]};
  }}),query:async()=>({rows:[persisted]})};
  const run=b=>submitManual({db,batch,body:b,teacherId:'t',save:async()=>{throw Error('stop after commit');}});
  for(const placement of [null,{...body.placement,x:2},{...body.placement,revision:'changed'},
    {...body.placement,panel:3},{...body.placement,photoId:batch.id}])await assert.rejects(run({...body,placement}));
  assert.equal(writes,0);assert.equal(rollbacks,5);
  assert.equal((await run(body)).pending.length,0);
  assert.equal(persisted.analysis.viewerPlacements['1-0'].target,1);
  assert.equal(persisted.analysis.manualAudit.tasks[0].decision.score,2);
  await run(body);assert.equal(writes,1);
});
