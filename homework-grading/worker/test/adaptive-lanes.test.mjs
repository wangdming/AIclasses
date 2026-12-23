import test from 'node:test';
import assert from 'node:assert/strict';
import {AdaptiveLanes,linuxSampler} from '../adaptive-lanes.mjs';

const settings={initial:8,max:20,reserve:3072};
const sample={available:11000,used:1500,limit:9216,cpu:.35};
function create(){
  const a=new AdaptiveLanes(settings);
  a.configure(20,0);
  return a;
}
function run(a,start,end,jobs,calls,s=sample){
  for(let t=start;t<=end;t+=2000){
    a.configure(20,t);
    a.tick(t,s,jobs??a.target,calls??a.target);
  }
}
test('initial, sustained expansion, hard ceiling, idle reset',()=>{
  const a=create();
  assert.equal(a.allows(0,0,0),false);
  run(a,0,8000);
  assert.equal(a.target,8);
  run(a,10000,10000);
  assert.equal(a.target,9);
  run(a,12000,180000);
  assert.equal(a.target,20);
  a.configure(100,180000);
  assert.equal(a.cap,20);
  run(a,182000,242000,0,0);
  assert.equal(a.target,8);
});
test('no growth on polling, local work, partial load or insufficient margin',()=>{
  for(const [jobs,calls,s] of [[0,0],[8,1],[7,7],[8,8,{...sample,used:8100}],[8,8,{...sample,cpu:.84}]]){
    const a=create();
    run(a,0,80000,jobs,calls,s);
    assert.equal(a.target,8);
  }
});
test('admin limit is immediate, increase is gradual, stale settings fail conservatively',()=>{
  const a=create();
  run(a,0,60000);
  a.tick(90000,sample,20,20);
  assert.equal(a.target,8);
  a.configure(3,91000);
  assert.equal(a.target,3);
  assert.ok(!a.allows(0,4,91000));
  assert.ok(!a.allows(3,1,91000));
  a.configure(null,92000);
  assert.equal(a.cap,3);
  a.configure(20,93000);
  assert.equal(a.target,3);
  assert.ok(a.allows(2,2,93000));
  assert.ok(!a.allows(0,0,98000));
});
test('host and cgroup pressure pause admissions until three good samples',()=>{
  for(const bad of [null,{...sample,cpu:NaN},{...sample,available:3000},{...sample,used:9000},{...sample,throttled:true}]){
    const a=create();
    a.tick(0,sample,8,8);
    a.tick(2000,bad,8,8);
    assert.equal(a.target,4);
    assert.ok(!a.allows(0,0,2000));
    run(a,4000,6000,0,0);
    assert.ok(!a.allows(0,0,6000));
    a.tick(8000,sample,0,0);
    assert.ok(a.allows(0,0,8000));
    assert.ok(!a.allows(0,8,8000));
  }
});
test('CPU needs consecutive samples, memory pressure cuts earlier',()=>{
  const a=create();
  run(a,0,2000,8,8,{...sample,cpu:.99});
  assert.equal(a.target,8);
  a.tick(4000,{...sample,cpu:.94},8,8);
  assert.equal(a.target,4);
  a.tick(16000,{...sample,available:3600},3,3);
  assert.equal(a.target,2);
});
test('429 burst is coalesced, no admission for 5s and no growth for 30s',()=>{
  const a=create();
  a.tick(0,sample,8,8);
  for(let t=0;t<=2000;t+=500)a.rateLimit(t);
  assert.equal(a.target,4);
  run(a,2000,6000);
  assert.ok(!a.allows(0,1,6000));
  assert.ok(a.allows(0,1,7000));
  run(a,8000,40000);
  assert.equal(a.target,4);
  run(a,42000,42000);
  assert.equal(a.target,5);
});
test('invalid scheduler settings rejected',()=>{
  for(const cfg of [{max:7},{initial:0},{max:101},{reserve:0}])
    assert.throws(()=>new AdaptiveLanes({...settings,...cfg}));
});
test('cgroup sampling includes children and host busy time, excludes guest ticks',async()=>{
  let i=0;
  const read=async path=>{
    const values={'/proc/self/cgroup':'0::/system.slice/worker.service',
      '/proc/meminfo':'MemAvailable:   5242880 kB',
      '/proc/stat':i?'cpu  110 0 10 130 0 0 0 0 900 0':'cpu  50 0 10 90 0 0 0 0 0 0',
      'memory.current':'1073741824','memory.max':'11811160064','memory.high':'9663676416',
      'cpu.max':'350000 100000','cpu.stat':'usage_usec 100','memory.events':'high '+i};
    return values[path.replace('/sys/fs/cgroup/system.slice/worker.service/','')];
  };
  const sample=linuxSampler(read);
  assert.equal((await sample()).used,1024);
  i++;
  assert.deepEqual(await sample(),{available:5120,used:1024,limit:9216,cpu:.6,throttled:true});
  await assert.rejects(linuxSampler(async()=>''),/cgroup/);
});
