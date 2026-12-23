import test from 'node:test';
import assert from 'node:assert/strict';
import {forecasts,workerSettings} from '../src/worker-capacity.js';
const live={total:3500,available:1400,reserve:1152,lanes:1,fresh:true};
const stat={total:3500,samples:90,active:1,peak:2200,rss:366};
test('区分实测与外推，跨机器容量、无样本和空闲不当作并发',()=>{
  assert.deepEqual(forecasts([{...stat,total:7000},{...stat,active:0},{...stat,samples:2}],live),[]);
  const [a,b]=forecasts([stat],live);
  assert.equal(a.used,2200);assert.equal(a.risk,false);assert.equal(b.used,2566);assert.equal(b.risk,true);
  assert.equal(b.mode,'extrapolated');
  const v=forecasts([stat,{...stat,active:3,peak:3100}],live);
  assert.equal(v[1].mode,'upper');assert.equal(v[3].used,3550);
});
test('并发保存需版本、风险确认及审计，停采不能调高',async()=>{
  let handler,writes=[];
  const client={query:async sql=>{
    writes.push(sql);
    return {rows:[sql.includes('FOR UPDATE')?{revision:9}:sql.includes('LIMIT 1')?live:stat]};
  },release(){}};
  workerSettings({put:(_,h)=>handler=h},{connect:async()=>client},h=>h);
  const put=body=>handler({body,account:{account_id:'test'}},{json(){}});
  await assert.rejects(put({lanes:1.1,revision:9}),/整数/);
  await assert.rejects(put({lanes:2,revision:8}),/变化/);
  await assert.rejects(put({lanes:2,revision:9}),/余量/);
  assert(!writes.some(v=>v.startsWith('UPDATE')));
  await put({lanes:2,revision:9,acceptRisk:true});assert(writes.some(v=>v.includes('performance_config_events')));
  live.fresh=false;await assert.rejects(put({lanes:2,revision:9,acceptRisk:true}),/采样/);
});
