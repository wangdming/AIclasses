import test from 'node:test';
import assert from 'node:assert/strict';
import {createSchoolWorkerCapacity,defaultSchoolConcurrency} from '../src/school-worker-capacity.js';

const school='11111111-1111-4111-8111-111111111111';
const klass='22222222-2222-4222-8222-222222222222';
const worker='33333333-3333-4333-8333-333333333333';

function capacityDb(limit,globalLimit=null){
  const leases=new Map();let tail=Promise.resolve();
  const db={
    async connect(){
      let unlock=()=>{};
      return {async query(sql,args=[]){
        if(sql==='BEGIN')return {rows:[]};
        if(sql.includes('SELECT worker_lanes'))return {rows:[{worker_lanes:globalLimit}]};
        if(sql.includes('FOR UPDATE OF o')){
          const previous=tail;tail=new Promise(resolve=>{unlock=resolve;});await previous;
          return {rows:[{id:school,max_concurrent:limit}]};
        }
        if(sql.startsWith('DELETE FROM worker_school_leases WHERE organization_id='))return {rows:[]};
        if(sql.startsWith('SELECT count(*)::int AS active'))return {rows:[{active:leases.size}]};
        if(sql.startsWith('INSERT INTO worker_school_leases')){leases.set(args[0],{workerKey:args[3]});return {rows:[]};}
        if(sql==='COMMIT'||sql==='ROLLBACK'){unlock();return {rows:[]};}
        throw new Error('unexpected SQL: '+sql);
      },release(){}};
    },
    async query(sql,args=[]){
      if(sql.startsWith('UPDATE worker_school_leases SET'))return {rowCount:leases.has(args[0])&&leases.get(args[0]).workerKey===args[1]?1:0};
      if(sql.startsWith('DELETE FROM worker_school_leases WHERE id=')){if(leases.get(args[0])?.workerKey===args[1])leases.delete(args[0]);return {rowCount:1};}
      throw new Error('unexpected SQL: '+sql);
    }
  };
  return {db,leases};
}

test('同校并行领取不会超过管理员上限，释放后可继续领取',async()=>{
  assert.equal(defaultSchoolConcurrency,20);
  const {db,leases}=capacityDb(2),capacity=createSchoolWorkerCapacity(db);
  const results=await Promise.all(Array.from({length:12},()=>capacity.acquire(klass,worker)));
  assert.equal(results.filter(Boolean).length,2);
  assert.equal(leases.size,2);
  await capacity.release(results[0].id,worker);
  assert.ok(await capacity.acquire(klass,worker));
  assert.equal(leases.size,2);
});

test('容量租约只允许原工作进程续期或释放',async()=>{
  const {db,leases}=capacityDb(1),capacity=createSchoolWorkerCapacity(db);
  const lease=await capacity.acquire(klass,worker);
  await assert.rejects(capacity.renew(lease.id,school),error=>error.status===409);
  await capacity.release(lease.id,school);
  assert.equal(leases.size,1);
  await capacity.renew(lease.id,worker);
  await capacity.release(lease.id,worker);
  assert.equal(leases.size,0);
});

test('跨学校的已配置通道上限先于校内上限生效',async()=>{
 const c=createSchoolWorkerCapacity(capacityDb(20,1).db);
 const lease=await c.acquire(klass,worker);
 assert(lease);assert.equal(await c.acquire(klass,worker),null);
 await c.release(lease.id,worker);assert(await c.acquire(klass,worker));
});
