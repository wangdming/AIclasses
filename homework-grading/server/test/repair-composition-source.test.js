import test from 'node:test';
import assert from 'node:assert/strict';
import {repairCompositionSource} from '../src/repair-composition-source.js';
const fixture=(rows,fail=false)=>{
  const commands=[];
  const client={async query(sql){
    commands.push(sql);
    if(fail&&sql.startsWith('ALTER TABLE'))throw Error('incompatible data');
    return {rows};
  }};
  return {commands,client};
};
const rows=[{ns:'public',compatible:true,present:true},{ns:'teacher_class_'+'a'.repeat(32),compatible:true,present:false}];
test('作文来源只补缺失的约束，两次空闲检查，不改成绩；演练回滚',async()=>{
  for(const rehearse of [true,false]){
    const {commands,client}=fixture(rows);
    assert.deepEqual(await repairCompositionSource(client,'gate',{rehearse}),{tables:2,added:1,rehearse});
    assert.equal(commands.filter(c=>c==='gate').length,2);
    assert.equal(commands.filter(c=>c.startsWith('ALTER TABLE')).length,1);
    assert.equal(commands.at(-1),rehearse?'ROLLBACK':'COMMIT');
    assert.ok(commands.every(c=>!/(UPDATE|DELETE FROM|INSERT INTO|DROP TABLE)/.test(c)));
  }
});
test('不兼容值、非班级命名空间一律回滚，约束齐全不重复写',async()=>{
  for(const [items,fail] of [[rows,true],[[rows[0],{...rows[1],ns:'invalid'}],false]]){
    const {commands,client}=fixture(items,fail);
    await assert.rejects(repairCompositionSource(client,'gate'));
    assert.equal(commands.at(-1),'ROLLBACK');
  }
  const {client}=fixture([rows[0]]);
  assert.equal((await repairCompositionSource(client,'gate')).added,0);
});
