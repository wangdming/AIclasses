import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeTimedPerformance} from '../src/timed-performance-report.js';

test('parallel model duration is not confused with end-to-end wall clock',()=>{
  const at=seconds=>new Date(1730000000000+seconds*1000).toISOString();
  const batch={id:'batch',performance_trace_id:'trace'};
  const events=[
    {stage:'teacher_submit',client_at:at(0),recorded_at:at(1),status:'ok'},
    {stage:'file_upload',client_at:at(1),client_finished_at:at(10),duration_ms:9000,recorded_at:at(10),status:'ok'},
    {stage:'marked_image',group_id:'group',recorded_at:at(24),status:'ok'},
    {stage:'completeness_gate',recorded_at:at(25),status:'ok'}
  ];
  const usage=[0,1].map(index=>({status:'completed',task_key:'timed_scoring',attempt_no:1,
    request_started_at:at(12),response_finished_at:at(22),duration_ms:10000,
    input_tokens:100,cached_input_tokens:null,output_tokens:50}));
  const report=summarizeTimedPerformance({batch,events,usage,groups:[{id:'group',status:'ready'}],
    questionCount:1,photoCount:1,missingScoreCount:0});
  assert.equal(report.wallClock.fromTeacherSubmitMs,25000);
  assert.equal(report.model.cumulativeDurationMs,20000);
  assert.equal(report.model.maxConcurrent,2);
  assert.equal(report.model.cachedInputTokens.value,null);
  assert.equal(report.complete,true);
  assert.deepEqual(report.gaps,[]);
});

test('missing final image gate prevents a false success',()=>{
  const report=summarizeTimedPerformance({batch:{id:'batch'},groups:[{id:'group',status:'ready'}],
    events:[{stage:'completeness_gate',status:'ok',recorded_at:new Date().toISOString()}]});
  assert.equal(report.complete,false);
  assert.ok(report.gaps.includes('marked_image_gate_missing'));
});

test('unknown duration is excluded and interrupted model calls remain visible',()=>{
  const now=new Date().toISOString();
  const report=summarizeTimedPerformance({batch:{id:'batch'},
    events:[
      {stage:'question_scoring',phase:'start',duration_ms:null,recorded_at:now},
      {stage:'question_scoring',phase:'end',duration_ms:5000,recorded_at:now},
      {stage:'model_call',phase:'start',call_id:'interrupted',recorded_at:now},
      {stage:'model_call',phase:'end',call_id:'missing-usage',recorded_at:now}
    ],usage:[{id:'other',duration_ms:null,input_tokens:null,output_tokens:null,
      cached_input_tokens:null,created_at:now}]});
  assert.equal(report.stages.question_scoring.durationP50Ms,5000);
  assert.equal(report.model.durationP50Ms,null);
  assert.equal(report.model.cumulativeDurationMs,null);
  assert.equal(report.model.maxConcurrent,null);
  assert.equal(report.model.peakKnownTpm,null);
  assert.equal(report.worker.processRestarts,null);
  assert.equal(report.model.unclosedCalls,1);
  assert.equal(report.model.endedWithoutUsage,1);
  assert.ok(report.gaps.includes('model_call_unclosed'));
  assert.ok(report.gaps.includes('model_usage_missing'));
});
test('首次处理耗时与后续补跑隔离，模型请求按时间区间取并集',()=>{
  const at=s=>new Date(1000*s).toISOString();
  const events=[['teacher_submit',0,'ok'],['completeness_gate',60,'incomplete'],['completeness_gate',600,'ok']]
    .map(([stage,t,status])=>({stage,recorded_at:at(t),status}));
  const usage=[[10,25],[15,30],[95,99]].map(([a,b])=>({task_key:'timed_scoring',
    request_started_at:at(a),response_finished_at:at(b),input_tokens:2,output_tokens:3}));
  const report=summarizeTimedPerformance({batch:{id:'b'},events,usage});
  assert.equal(report.wallClock.fromTeacherSubmitMs,60000);
  assert.equal(report.wallClock.firstPassedAt,at(600));
  assert.equal(report.complete,false);
  assert.equal(report.scope.excludedCalls,1);
  assert.equal(report.model.coveredMs,20000);
  assert.equal(report.model.inputTokens.value,4);
});

test('连续心跳与重新领取不会重置首次处理时间，旁批未通过和未上报分别列出',()=>{
  const at=s=>new Date(1700000000000+s*1000).toISOString();
  const jobs=[{id:'j',created_at:at(0),claimed_at:at(125),completed_at:at(140),status:'done'}];
  const events=[5,80].map(t=>({stage:'worker_start',job_id:'j',phase:'instant',recorded_at:at(t)}));
  events.push({stage:'marked_image',group_id:'g',phase:'end',status:'incomplete',recorded_at:at(139)},
    {stage:'completeness_gate',status:'incomplete',recorded_at:at(141)});
  const input={batch:{id:'b'},events,jobs,groups:[{id:'g',status:'ready'}]};
  const report=summarizeTimedPerformance(input);
  assert.equal(report.queue.waitP50Ms,5000);
  assert.equal(report.queue.processingP50Ms,135000);
  assert.ok(report.gaps.includes('marked_image_incomplete'));
  assert.ok(!report.gaps.includes('marked_image_gate_missing'));
  const missing=summarizeTimedPerformance({...input,events:events.slice(-1)});
  assert.equal(missing.queue.processingP50Ms,null);
  assert.equal(missing.queue.peakDepth,null);
  assert.ok(missing.gaps.includes('worker_start_missing'));
  assert.ok(missing.gaps.includes('marked_image_gate_missing'));
});
