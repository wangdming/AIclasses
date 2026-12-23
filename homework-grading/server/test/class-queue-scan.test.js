import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';
import {createClassQueueScan} from '../src/class-queue-scan.js';
test('空班级不建表，一次查询覆盖全部班级，英文、首份标准、同负载轮换及公共任务',async t=>{
  const pg=new PGlite(),scan=createClassQueueScan();
  t.after(()=>pg.close());
  const ids=Array.from({length:60},()=>randomUUID());
  const classes=ids.map(id=>({id,active_count:0,max_concurrent:4}));
  const [a,b,c]=ids;
  await pg.exec(`CREATE SCHEMA workspace;
    CREATE TABLE student_profile_jobs(class_id uuid,status text,claimed_at timestamptz);
    CREATE TABLE student_practice_jobs(LIKE student_profile_jobs);
    CREATE TABLE workspace.timed_homework_batches(workspace_id uuid,id int,canonical_rubric jsonb,subject_code text,manifest jsonb);
    CREATE TABLE workspace.timed_homework_groups(workspace_id uuid,id int,group_no int,batch_id int);
    CREATE TABLE workspace.timed_homework_jobs(workspace_id uuid,group_id int,status text,claimed_at timestamptz,created_at timestamptz);
    CREATE TABLE workspace.timed_homework_grouping_jobs(workspace_id uuid,batch_id int,status text,claimed_at timestamptz,created_at timestamptz);`);
  for(const table of ['grading_jobs','essay_import_jobs','composition_import_jobs','composition_grading_jobs',
    'essay_draft_jobs','homework_design_jobs','timed_blank_template_jobs'])
    await pg.exec('CREATE TABLE workspace.'+table+'(workspace_id uuid,status text,claimed_at timestamptz)');
  for(const id of [a,b])await pg.exec(`
    INSERT INTO workspace.timed_homework_batches VALUES ('${id}',1,NULL,'chinese'),('${id}',2,'{}','english');
    INSERT INTO workspace.timed_homework_groups VALUES ('${id}',1,2,1),('${id}',2,1,2);
    INSERT INTO workspace.timed_homework_jobs VALUES ('${id}',1,'queued',NULL,now()),('${id}',2,'queued',NULL,now());
    INSERT INTO workspace.timed_homework_grouping_jobs VALUES ('${id}',2,'queued',NULL,now());`);
  let selects=0;
  const db={connect:async()=>({query(sql,args){
    if(!args)return pg.exec(sql);
    selects++;return pg.query(sql,args);
  },release(){}})};
  assert.equal(await scan(db,classes),null);assert.equal(selects,1);
  await pg.query('UPDATE workspace.timed_homework_groups SET group_no=1 WHERE workspace_id=$1',[b]);
  assert.equal(await scan(db,classes),b);
  await pg.query("UPDATE workspace.timed_homework_batches SET canonical_rubric='{}' WHERE workspace_id=$1",[a]);
  assert.equal(await scan(db,classes),a);
  assert.equal(await scan(db,classes),b);
  await pg.query("INSERT INTO student_practice_jobs VALUES($1,'queued',NULL)",[c]);
  assert.equal(await scan(db,classes),c);
  assert.equal(await scan(db,classes),a);
  assert.equal(await scan(db,[]),null);
  await pg.exec("DELETE FROM workspace.timed_homework_jobs WHERE group_id=1;DELETE FROM student_practice_jobs");
  assert.equal(await scan(db,classes),null);
  await pg.query(`UPDATE workspace.timed_homework_batches SET manifest='[{"englishVersion":"english-sheet-v1"}]' WHERE id=2 AND workspace_id=$1`,[b]);
  assert.equal(await scan(db,classes),b);
  await pg.exec("DELETE FROM workspace.timed_homework_grouping_jobs");
  assert.equal(await scan(db,classes),b);
});
