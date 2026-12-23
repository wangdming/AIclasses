import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import pg from 'pg';

if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL 未配置');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../worker');
const url=new URL(process.env.DATABASE_URL);
const config=url.hostname?{connectionString:process.env.DATABASE_URL}:{host:'/var/run/postgresql',
  database:decodeURIComponent(url.pathname.slice(1)),user:url.username||os.userInfo().username};
const task='timed_template_question_map';
const prompt=await fs.readFile(path.join(root,'prompts/timed-template-question-map-v1.txt'),'utf8');
const contract=JSON.parse(await fs.readFile(path.join(root,'timed-template-question-map-v1.schema.json'),'utf8'));
const hash=crypto.createHash('sha256').update(prompt).digest('hex');
const client=new pg.Client(config);await client.connect();
try{
  await client.query('BEGIN');
  const prior=(await client.query('SELECT id,sha256,output_contract FROM ai_prompt_versions WHERE task_key=$1 AND version=1',[task])).rows[0];
  if(prior&&(prior.sha256!==hash||!isDeepStrictEqual(prior.output_contract,contract)))
    throw new Error('空白底稿题号映射提示词历史版本冲突');
  const id=prior?.id||crypto.randomUUID();
  if(!prior)await client.query(`INSERT INTO ai_prompt_versions
    (id,task_key,version,title,prompt_text,sha256,validation_status,source_note,output_contract)
    VALUES($1,$2,1,$3,$4,$5,'candidate',$6,$7::jsonb)`,
    [id,task,'限时作业空白底稿逐页计分题映射',prompt,hash,
      '只读同版空白底稿，逐题归页；代码验证全覆盖后缓存',JSON.stringify(contract)]);
  const inserted=await client.query(`INSERT INTO ai_prompt_bindings(task_key,prompt_id)
    VALUES($1,$2) ON CONFLICT(task_key) DO NOTHING RETURNING task_key`,[task,id]);
  const bound=(await client.query('SELECT prompt_id FROM ai_prompt_bindings WHERE task_key=$1',[task])).rows[0];
  if(bound?.prompt_id!==id)throw new Error('空白底稿题号映射绑定与候选不一致');
  if(inserted.rowCount)await client.query(`INSERT INTO ai_prompt_binding_events
    (id,task_key,old_prompt_id,new_prompt_id,reason) VALUES($1,$2,NULL,$3,$4)`,
    [crypto.randomUUID(),task,id,'新增同版底稿逐页计分题映射任务']);
  await client.query('COMMIT');
  console.log('timed_template_question_map v1 active');
}catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
finally{await client.end();}
