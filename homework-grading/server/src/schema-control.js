import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

const here=path.dirname(fileURLToPath(import.meta.url));
const fullSchema=await fs.readFile(path.join(here,'schema.sql'),'utf8');
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const classIdPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildClassSchema(schema){
  const org=schema.indexOf('-- 组织与账号：'),privateStart=schema.indexOf('-- Private Xuzhou resource guided homework design.');
  const parent=schema.indexOf('-- 家长端作业独立于教师私有'),timed=schema.indexOf('-- 限时作业私有工作区：');
  if([org,privateStart,parent,timed].some(index=>index<0)||!(org<privateStart&&privateStart<parent&&parent<timed))
    throw new Error('班级工作区 schema 分段标记缺失或顺序错误');
  return schema.slice(0,org)+'\n'+schema.slice(privateStart,parent)+'\n'+schema.slice(timed);
}

export const workspaceSql=await fs.readFile(path.join(here,'workspace-v1.sql'),'utf8');
export const schemaVersions={global:digest(fullSchema),legacy:digest(buildClassSchema(fullSchema)),workspace:digest(workspaceSql)};

export async function verifyGlobalSchema(db){
  let rows;
  try{({rows}=await db.query("SELECT scope,sha256 FROM public.grading_schema_versions WHERE scope IN ('global','workspace')"));}
  catch(error){if(error.code==='42P01')throw Error('数据库结构未登记，请先运行显式迁移');throw error;}
  if(!['global','workspace'].every(key=>rows.some(r=>r.scope===key&&r.sha256===schemaVersions[key])))
    throw Error('数据库结构版本不匹配，请先运行显式迁移');
  const {rows:[state]}=await db.query(`SELECT NOT (rolsuper OR rolbypassrls) AS safe,
    (SELECT count(*) FROM pg_class WHERE relnamespace='workspace'::regnamespace AND relkind='r'
      AND relrowsecurity AND relforcerowsecurity) AS guarded FROM pg_roles WHERE rolname=current_user`);
  if(!state?.safe||Number(state.guarded)!==42)throw Error('班级隔离检查失败，拒绝启动');
}

export async function ensureClassSchema(db,classId){
  if(!classIdPattern.test(classId))throw Error('班级 ID 无效');
  if(!(await db.query('SELECT 1 FROM public.organization_classes WHERE id=$1',[classId])).rowCount)
    throw Object.assign(Error('来源班级不存在'),{status:404});
  return 'workspace';
}

export async function initializeGlobal(client){
  await client.query(fullSchema);
  await client.query(`CREATE TABLE public.grading_schema_versions (
    scope text PRIMARY KEY, sha256 char(64) NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  await client.query("INSERT INTO public.grading_schema_versions(scope,sha256) VALUES ('global',$1)",[schemaVersions.global]);
}
