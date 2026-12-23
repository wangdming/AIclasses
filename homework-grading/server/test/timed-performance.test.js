import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {validateTimedPerformanceEvent,recordTimedPerformanceEvent} from '../src/timed-performance.js';

test('timed telemetry persists only typed metadata and keeps unknown values null',async()=>{
  const event={id:crypto.randomUUID(),traceId:crypto.randomUUID(),stage:'pdf_conversion',
    phase:'end',status:'ok',itemCount:84,byteCount:1200,durationMs:420,
    clientAt:new Date(Date.now()-420).toISOString(),clientFinishedAt:new Date().toISOString()};
  const calls=[];
  const db={query:async(sql,args)=>calls.push({sql,args})};
  await recordTimedPerformanceEvent(db,event,{source:'browser',actorId:crypto.randomUUID()});
  assert.equal(calls.length,1);
  assert.match(calls[0].sql,/ON CONFLICT DO NOTHING/);
  assert.equal(calls[0].args[0],event.id);
  assert.equal(calls[0].args[2],null);
  assert.equal(calls[0].args[11],null);
  assert.equal(calls[0].args[22],null);
  assert.equal(calls[0].args[25],event.clientAt);
  assert.equal(calls[0].args[26],event.clientFinishedAt);
});

test('timed telemetry rejects student text, unknown stages and malformed identifiers',()=>{
  const base={id:crypto.randomUUID(),traceId:crypto.randomUUID(),stage:'model_call',phase:'start'};
  assert.doesNotThrow(()=>validateTimedPerformanceEvent(base));
  assert.throws(()=>validateTimedPerformanceEvent({...base,studentAnswer:'private'}),/格式无效/);
  assert.throws(()=>validateTimedPerformanceEvent({...base,stage:'student_answer'}),/格式无效/);
  assert.throws(()=>validateTimedPerformanceEvent({...base,batchId:'wrong'}),/格式无效/);
  assert.throws(()=>validateTimedPerformanceEvent({...base,inputSha256:'wrong'}),/格式无效/);
});

test('英语逐关节性能事件只保存页号、数量和哈希',()=>{
  const event={id:crypto.randomUUID(),batchId:crypto.randomUUID(),jobId:crypto.randomUUID(),
    stage:'answer_mark_location',phase:'end',status:'ok',pageNo:2,itemCount:5,
    inputSha256:'a'.repeat(64),durationMs:1200};
  assert.equal(validateTimedPerformanceEvent(event),event);
  assert.throws(()=>validateTimedPerformanceEvent({...event,studentAnswer:'private'}),/格式无效/);
  for(const stage of ['reference_prepare','photo_download','rubric_prepare','score_reconciliation'])
    assert.doesNotThrow(()=>validateTimedPerformanceEvent({...event,stage}));
});
