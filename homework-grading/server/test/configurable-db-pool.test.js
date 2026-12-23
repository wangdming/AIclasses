import test from 'node:test';
import assert from 'node:assert/strict';
import {createConfigurableDbPool,DB_POOL_CAPACITY} from '../src/configurable-db-pool.js';

class FakePool{
  constructor(options){this.options=options;this.totalCount=0;this.idleCount=0;this.waitingCount=0;}
  async connect(){
    this.totalCount++;
    return {query:async()=>({rows:[{ok:true}]}),release:()=>{this.totalCount--;}};
  }
  async end(){}
  on(){}
}

test('物理连接池上限是 50，默认取用上限也是 50',()=>{
  const db=createConfigurableDbPool({Pool:FakePool});
  assert.equal(DB_POOL_CAPACITY,50);
  assert.equal(db.maxConnections,50);
  assert.equal(db.totalCount,0);
  assert.throws(()=>db.setMaxConnections(51),RangeError);
});

test('降低上限不打断已取用事务，待其释放后排队者才能获得连接',async()=>{
  const db=createConfigurableDbPool({Pool:FakePool,max:2});
  const first=await db.connect(),second=await db.connect();
  db.setMaxConnections(1);
  let acquired=false;
  const pending=db.connect().then(client=>{acquired=true;return client;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(acquired,false);
  assert.equal(db.waitingCount,1);
  first.release();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(acquired,false);
  second.release();
  const third=await pending;
  assert.equal(db.activeCount,1);
  third.release();
  assert.equal(db.activeCount,0);
  await db.end();
});

test('扩容释放等待请求，查询自动归还连接',async()=>{
  const db=createConfigurableDbPool({Pool:FakePool,max:1});
  const first=await db.connect();
  const pending=db.query('SELECT 1');
  assert.equal(db.waitingCount,1);
  db.setMaxConnections(2);
  assert.deepEqual((await pending).rows,[{ok:true}]);
  assert.equal(db.activeCount,1);
  first.release();
  await db.end();
});
test('超时移除等候名额，不影响持有连接或后续请求',async()=>{
  const db=createConfigurableDbPool({Pool:FakePool,max:1,waitMs:15});
  const held=await db.connect();
  await assert.rejects(db.connect(),{status:503});
  assert.equal(db.waitingCount,0);
  assert.equal(db.activeCount,1);
  held.release();
  assert.equal((await db.query('SELECT 1')).rows[0].ok,true);
  assert.equal(db.activeCount,0);
  await db.end();
});
