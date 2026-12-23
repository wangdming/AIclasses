import pg from 'pg';
import fs from 'node:fs/promises';
import {initializeGlobal,verifyGlobalSchema,schemaVersions} from './schema-control.js';
import {consolidate} from './workspace-migration.js';

import {repairCompositionSource} from './repair-composition-source.js';
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL 未配置');
const repairMode=process.argv[2];
if(['--check-composition-source','--repair-composition-source'].includes(repairMode)){
  if(process.argv.length!==3)throw Error('迁移参数无效');
  const client=new pg.Client({connectionString:process.env.DATABASE_URL});
  await client.connect();
  try{
    const gate=await fs.readFile(new URL('../../scripts/release-idle-gate.sql',import.meta.url),'utf8');
    console.log(JSON.stringify(await repairCompositionSource(client,gate,
      {rehearse:repairMode==='--check-composition-source'})));
  }catch(error){
    console.error('作文来源约束校验失败',error.code||'schema_invalid');
    process.exitCode=1;
  }finally{await client.end();}
}else{
  const [mode='',...extra]=process.argv.slice(2);
  if(extra.length||!['','--new-database','--rehearse','--consolidate','--upgrade-parent-relation'].includes(mode))throw Error('迁移参数无效');
  const client=new pg.Client({connectionString:process.env.DATABASE_URL});
  await client.connect();
  try{
    await client.query("BEGIN; SET LOCAL lock_timeout='4s'; SET LOCAL search_path=public");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('grading-schema:consolidate'))");
    const gate=await fs.readFile(new URL('../../scripts/release-idle-gate.sql',import.meta.url),'utf8');
    if(mode==='--upgrade-parent-relation'){
      const previous='342dfe2da9b221fbc11514a92b27a2df623c210e0d55bb024985188a59b4d30d';
      const {rows:[version]}=await client.query("SELECT sha256 FROM public.grading_schema_versions WHERE scope='global' FOR UPDATE");
      if(version?.sha256!==previous)throw Error('全局结构基线不匹配，拒绝亲属关系迁移');
      await client.query(`ALTER TABLE public.parent_devices ADD COLUMN guardian_relation text
        CHECK (guardian_relation IS NULL OR guardian_relation IN ('爸爸','妈妈','祖父','祖母','外祖父','外祖母','其他监护人'))`);
      await client.query("UPDATE public.grading_schema_versions SET sha256=$1,applied_at=now() WHERE scope='global'",[schemaVersions.global]);
      await verifyGlobalSchema(client);
      await client.query(gate);
      await client.query('COMMIT');
      console.log(JSON.stringify({state:'parent-relation-upgraded'}));
    }else if(mode==='--new-database'){
      if((await client.query(`SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind IN ('r','p') AND (n.nspname IN ('public','workspace') OR left(n.nspname,14)='teacher_class_') LIMIT 1`)).rowCount)
        throw Error('--new-database 只能用于没有业务表的空数据库');
      await initializeGlobal(client);
    }else await client.query(gate);
    if(mode!=='--upgrade-parent-relation'){
      const result=await consolidate(client,{allowLegacy:['--rehearse','--consolidate'].includes(mode)});
      await verifyGlobalSchema(client);
      await client.query(gate);
      await client.query(mode==='--rehearse'?'ROLLBACK':'COMMIT');
      console.log(JSON.stringify({...result,rehearsal:mode==='--rehearse'}));
    }
  }catch(error){
    await client.query('ROLLBACK').catch(()=>{});
    // Never log PostgreSQL DETAIL / row values.
    console.error('迁移中止',error.code?[error.code,error.table,error.constraint,error.position].filter(Boolean).join(' '):error.message);
    process.exitCode=1;
  }finally{await client.end();}
}
