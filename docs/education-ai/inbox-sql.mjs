// Disposable PostgreSQL cluster, private Unix socket only. No app credentials.
import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {collectionStatus,collectionSummary} from '../../homework-grading/server/src/collection-status.js';

const source=file=>readFileSync(new URL('../../homework-grading/server/src/'+file,import.meta.url),'utf8');
const route=source('parent-homework.js').split("app.get('/api/v1/parent/manage/homeworks/:id/submissions',")[1];
const sql=route?.match(/const rows=await query\(`(SELECT [^`]+)`,\[item\.id\]\)/)?.[1];
assert.ok(sql?.includes('AS parent_candidates') && sql.includes('FROM parent_homework_targets t'),
  '收件详情查询已变化，请重新核对取样方式');

function fixture(){
  const root=mkdtempSync('/tmp/ksx-');
  const dir=root+'/db';
  const run=(name,args,input)=>execFileSync(name,args,{input,encoding:'utf8',
    env:{PATH:process.env.PATH,HOME:root,LC_ALL:'C',PGCLIENTENCODING:'UTF8'},
    stdio:['pipe','pipe','pipe']});
  const query=input=>run('psql',['-X','-w','-qAt','-h',root,'-p','5432','-U','lab','-d','postgres',
    '-v','ON_ERROR_STOP=1'],input);
  function close(){
    if(existsSync(dir+'/postmaster.pid'))run('pg_ctl',['-D',dir,'-m','fast','-w','stop']);
    rmSync(root,{recursive:true});
  }
  try{
    run('initdb',['-D',dir,'-U','lab','--no-locale','-E','UTF8','--auth-local=trust','--auth-host=reject']);
    run('pg_ctl',['-D',dir,'-l',root+'/server.log','-o',"-c listen_addresses='' -k "+root,'-w','start']);
    query(source('schema.sql'));
    return {query,close};
  }catch(e){close();throw e}
}

test('统计作业工具 · 同一人两份候选，换一名已交者再核对名单',()=>{
  const {query,close}=fixture();
  try{
    query(`
    CREATE FUNCTION sample(i int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
      'SELECT lpad(i::text,32,''0'')::uuid';
    INSERT INTO organizations(id,code,name,kind) VALUES(sample(81),'demo','合成机构','school');
    INSERT INTO organization_grades(id,organization_id,name) VALUES(sample(82),sample(81),'示例年级');
    INSERT INTO organization_classes(id,organization_id,grade_id,name) VALUES(sample(83),sample(81),sample(82),'演练');
    INSERT INTO organization_users(id,organization_id,class_id,login_name,display_name,role,student_number,password_hash)
      SELECT sample(i),sample(81),sample(83),'stu'||i,'B'||i,'student',i,'unused' FROM generate_series(1,8) i;
    INSERT INTO organization_users(id,organization_id,login_name,display_name,role,password_hash)
      VALUES(sample(84),sample(81),'tutor','虚构','teacher','unused');
    INSERT INTO parent_homeworks(id,organization_id,class_id,teacher_id,subject_code,title,mode,due_at)
      SELECT sample(i),sample(81),sample(83),sample(84),'chinese','练习'||i,'photo','2026-12-28 18:00+08'
      FROM generate_series(90,91) i;
    INSERT INTO parent_homework_targets(homework_id,student_id,organization_id)
      SELECT sample(h),sample(s),sample(81) FROM generate_series(90,91) h,generate_series(1,8) s;
    CREATE TEMP TABLE events AS
      SELECT h,n,CASE WHEN h=91 AND n=2 THEN 7 WHEN n=9 THEN 4 ELSE n END s,
      CASE n WHEN 6 THEN '2026-12-28 18:10+08' WHEN 9 THEN '2026-12-28 17:30+08'
      ELSE '2026-12-28 17:00+08' END::timestamptz stamp
      FROM generate_series(90,91) h,unnest(ARRAY[1,2,3,4,5,6,9]) n;
    INSERT INTO parent_devices(token_hash,organization_id,student_id)
      SELECT (h*100+n)::text,sample(81),sample(s) FROM events;
    INSERT INTO parent_homework_submissions(id,organization_id,homework_id,student_id,device_hash,status,submitted_at)
      SELECT sample(h*100+n),sample(81),sample(h),sample(s),(h*100+n)::text,'submitted',stamp FROM events;
    INSERT INTO parent_homework_receipts(homework_id,student_id,organization_id,parent_submission_id,effective_source,conflict,effective_submitted_at)
      SELECT sample(h),sample(s),sample(81),sample(h*100+n),'parent',s=4,stamp FROM events WHERE n<>4;
    `);
    for(const h of [90,91]){
      const rows=JSON.parse(query(`PREPARE inbox(uuid) AS SELECT json_agg(x) FROM (${sql}) x;
        EXECUTE inbox(sample(${h}));`));
      assert.equal(rows.length,8);
      assert.equal(rows.reduce((s,r)=>s+r.parent_candidates.length,0),7);
      assert.equal(rows.find(r=>r.display_name==='B4').parent_candidates.length,2);
      const now=new Date('2026-12-28T18:30:00+08:00');
      const list=rows.map(row=>({...row,due_at:'2026-12-28T18:00:00+08:00'}));
      const missing=list.filter(r=>collectionStatus(r,now)==='missing').map(r=>r.display_name);
      assert.deepEqual(missing,h===90?['B7','B8']:['B2','B8']);
      const c=collectionSummary(list,now);
      assert.deepEqual([c.target,c.submitted,c.late,c.missing,c.conflict],[8,6,1,2,1]);
      console.log(h===90?'甲组':'乙组','7 条候选，8 人中已交 6 人，含迟交 1 人，冲突 1 人，未交',missing);
    }
  }finally{close()}
});
