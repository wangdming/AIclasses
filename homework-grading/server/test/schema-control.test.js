import test from 'node:test';
import assert from 'node:assert/strict';
import {ensureClassSchema,verifyGlobalSchema,schemaVersions} from '../src/schema-control.js';
import {workspaceDb,aggregateDb} from '../src/workspace-db.js';
const id='11111111-1111-4111-8111-111111111111';
test('启动校验两套版本和强制行隔离，未初始化和绕过隔离的角色被拒绝',async()=>{
  const versions=[],state={safe:true,guarded:42};
  const db={async query(sql){assert.ok(sql.startsWith('SELECT'));return {rows:sql.includes('pg_roles')?[state]:versions};}};
  await assert.rejects(verifyGlobalSchema(db),/显式迁移/);
  for(const scope of ['global','workspace'])versions.push({scope,sha256:schemaVersions[scope]});
  await verifyGlobalSchema(db);
  state.guarded=41;await assert.rejects(verifyGlobalSchema(db),/班级隔离/);
  state.guarded=42;state.safe=false;await assert.rejects(verifyGlobalSchema(db),/班级隔离/);
  versions[1].sha256='old';await assert.rejects(verifyGlobalSchema(db),/显式迁移/);
});
test('新班级不在请求中建表，无效与不存在的班级不能初始化',async()=>{
  const db={query:async(sql,args)=>{assert.match(sql,/^SELECT 1 FROM public.organization_classes/);return {rowCount:args[0]===id?1:0};}};
  assert.equal(await ensureClassSchema(db,id),'workspace');
  await assert.rejects(ensureClassSchema(db,'bad-id'),/班级 ID 无效/);
  await assert.rejects(ensureClassSchema(db,id.replace('1111','2111')),/不存在/);
  assert.throws(()=>aggregateDb(db,[]));assert.throws(()=>workspaceDb(db,id+"';--"));
});
test('连接失败回滚，回滚失败或遗留事务销毁连接',async()=>{
  const log=[],released=[];
  const db={connect:async()=>({async query(sql){
    log.push(sql);if(sql==='bad'||sql==='ROLLBACK')throw Error('failed');return {rows:[]};
  },release(e){released.push(e);}})};
  const scoped=workspaceDb(db,id);
  await assert.rejects(scoped.query('bad'));
  assert.ok(released[0] instanceof Error);
  const c=await scoped.connect();await c.query('BEGIN');c.release();
  assert.ok(released[1] instanceof Error);
  await scoped.query('ok');assert.equal(released[2],undefined);
  assert.equal(log.at(-1),'COMMIT');assert.match(log[0],/SET LOCAL wswy.classes=/);
});
