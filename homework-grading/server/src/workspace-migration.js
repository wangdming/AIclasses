import {setClass} from './workspace-db.js';
import {workspaceSql,schemaVersions,verifyGlobalSchema} from './schema-control.js';

// Explicit data movement order. No discovery by name pattern or DROP CASCADE.
export const tables=`homeworks pages annotations page_marks grading_jobs grading_events
  quality_reviews quality_review_history quality_improvements talk_students talk_metrics talk_notes talk_changes
  teacher_talk_records teacher_talk_rating_items essay_drafts essay_draft_pages essay_draft_jobs essay_draft_events
  student_identity_corrections essay_import_jobs essay_import_slots composition_batches composition_photos
  composition_import_jobs compositions composition_group_photos composition_grading_jobs composition_annotations
  homework_designs homework_design_jobs timed_homework_batches timed_homework_performance_events
  timed_homework_groups timed_homework_photos timed_homework_references timed_homework_blank_papers
  timed_homework_question_scores timed_homework_jobs timed_homework_grouping_jobs timed_blank_template_jobs
  chinese_grading_experience`.split(/\s+/);
const legacy=id=>'teacher_class_'+id.replaceAll('-','');
const fail=why=>{throw Error(why);};

async function inventory(client){
  const {rows:classes}=await client.query('SELECT id FROM public.organization_classes ORDER BY id FOR UPDATE');
  const {rows:versions}=await client.query('SELECT scope,sha256 FROM public.grading_schema_versions FOR UPDATE');
  const {rows:names}=await client.query("SELECT nspname FROM pg_namespace WHERE left(nspname,14)='teacher_class_'");
  const hashes=new Map(versions.map(v=>[v.scope,v.sha256]));
  if(hashes.get('global')!==schemaVersions.global)fail('旧全局版本不一致');
  const schemas=new Set(names.map(n=>n.nspname));
  if(hashes.has('workspace')){
    if(schemas.size||versions.some(r=>r.scope.startsWith('class:')))fail('发现混用工作区');
    await verifyGlobalSchema(client);
    return null;
  }
  const ids=new Set(classes.map(c=>c.id));
  if(versions.some(r=>r.scope.startsWith('class:')&&!ids.has(r.scope.slice(6)))||
    names.some(n=>!classes.some(c=>legacy(c.id)===n.nspname)))fail('存在未关联的旧工作区，禁止清理');
  for(const {id} of classes){
    const key='class:'+id;
    if(schemas.has(legacy(id))?hashes.get(key)!==schemaVersions.legacy:hashes.has(key))fail('班级工作区版本异常');
  }
  return {classes,schemas};
}

async function moveClass(client,id,columns){
  const schema=legacy(id);
  await client.query('LOCK TABLE '+tables.map(t=>schema+'.'+t).join(',')+' IN ACCESS EXCLUSIVE MODE NOWAIT');
  const {rows}=await client.query(`SELECT c.relname,array_agg(a.attname::text ORDER BY a.attname) names
    FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    WHERE c.relnamespace=$1::regnamespace AND c.relkind='r' GROUP BY c.relname`,[schema]);
  if(rows.length!==tables.length)fail('旧工作区包含额外表');
  let count=0;
  for(const t of tables){
    const names=columns.get(t);
    if(JSON.stringify(names)!==JSON.stringify(rows.find(r=>r.relname===t)?.names))fail('列定义不匹配 '+t);
    const list=names.map(k=>'"'+k+'"').join(',');
    const q=await client.query(`INSERT INTO workspace.${t} (${list}) SELECT ${list} FROM ${schema}.${t}`);
    count+=q.rowCount;
    // Compare typed rows in both directions, including history and revision fields.
    const src='SELECT '+list+' FROM '+schema+'.'+t,dst='SELECT '+list+' FROM workspace.'+t;
    const diff=await client.query(`(${src} EXCEPT ALL ${dst}) UNION ALL (${dst} EXCEPT ALL ${src}) LIMIT 1`);
    if(diff.rowCount)fail('逐行双向核对失败 '+t);
  }
  return count;
}

export async function consolidate(client,{allowLegacy=false}={}){
  const inv=await inventory(client);
  if(!inv)return {state:'unchanged'};
  const {classes,schemas}=inv;
  if(schemas.size&&!allowLegacy)fail('现有班级迁移需显式使用 --consolidate 或 --rehearse');
  await client.query(workspaceSql);
  await client.query("INSERT INTO public.grading_schema_versions(scope,sha256) VALUES ('workspace',$1)",[schemaVersions.workspace]);
  await verifyGlobalSchema(client);
  const {rows}=await client.query(`SELECT c.relname,array_agg(a.attname::text ORDER BY a.attname) names
    FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    WHERE c.relnamespace='workspace'::regnamespace AND c.relkind='r' AND a.attname<>'workspace_id' GROUP BY c.relname`);
  const columns=new Map(rows.map(r=>[r.relname,r.names]));
  if(columns.size!==42||tables.length!==42||new Set(tables).size!==42||tables.some(t=>!columns.has(t)))fail('共享关系清单不完整');
  let copied=0;
  for(const {id} of classes){
    await setClass(client,id);
    if(schemas.has(legacy(id)))copied+=await moveClass(client,id,columns);
    else await client.query(`INSERT INTO workspace.talk_metrics(key,label,low_anchor,high_anchor,builtin)
      SELECT key,label,low_anchor,high_anchor,builtin FROM public.talk_metrics WHERE builtin`);
  }
  await client.query('SET CONSTRAINTS ALL IMMEDIATE');
  for(const schema of schemas){
    await client.query('DROP TABLE '+tables.map(t=>schema+'.'+t).join(',')+' RESTRICT');
    for(const name of ['bump_essay_draft_jobs_version','bump_compositions_version','bump_timed_homework_groups_version'])
      await client.query('DROP FUNCTION '+schema+'.'+name+'() RESTRICT');
    await client.query('DROP SCHEMA '+schema+' RESTRICT');
  }
  await client.query("DELETE FROM public.grading_schema_versions WHERE scope LIKE 'class:%'");
  await client.query("SELECT set_config('wswy.classes','',true)");
  return {state:'converted',classes:classes.length,legacy:schemas.size,compared:schemas.size*tables.length,copied};
}
