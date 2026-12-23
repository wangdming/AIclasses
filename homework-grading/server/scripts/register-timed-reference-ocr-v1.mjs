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
const prompt=await fs.readFile(path.join(root,'prompts/timed-reference-ocr-v1.txt'),'utf8');
const contract=JSON.parse(await fs.readFile(path.join(root,'timed-reference-ocr-v1.schema.json'),'utf8'));
const hash=crypto.createHash('sha256').update(prompt).digest('hex');
const client=new pg.Client(config);await client.connect();
try{
  await client.query('BEGIN');
  const old=(await client.query(`SELECT id,sha256,output_contract FROM ai_prompt_versions
    WHERE task_key='timed_reference_ocr' AND version=1`)).rows[0];
  if(old&&(old.sha256!==hash||!isDeepStrictEqual(old.output_contract,contract)))
    throw new Error('图片评分标准转写历史版本冲突');
  const id=old?.id||crypto.randomUUID();
  if(!old)await client.query(`INSERT INTO ai_prompt_versions
    (id,task_key,version,title,prompt_text,sha256,validation_status,source_note,output_contract)
    VALUES($1,'timed_reference_ocr',1,$2,$3,$4,'candidate',$5,$6::jsonb)`,
    [id,'限时作业图片评分标准逐页转写',prompt,hash,
      '同版评分标准图片逐张转写；关键内容不清时停止自动标准化',JSON.stringify(contract)]);
  const inserted=await client.query(`INSERT INTO ai_prompt_bindings(task_key,prompt_id)
    VALUES('timed_reference_ocr',$1) ON CONFLICT(task_key) DO NOTHING RETURNING task_key`,[id]);
  const bound=(await client.query(`SELECT prompt_id FROM ai_prompt_bindings
    WHERE task_key='timed_reference_ocr'`)).rows[0];
  if(bound?.prompt_id!==id)throw new Error('图片评分标准转写绑定与候选不一致');
  if(inserted.rowCount)await client.query(`INSERT INTO ai_prompt_binding_events
    (id,task_key,old_prompt_id,new_prompt_id,reason)
    VALUES($1,'timed_reference_ocr',NULL,$2,$3)`,
    [crypto.randomUUID(),id,'新增图片评分标准逐页视觉转写任务']);
  await client.query('COMMIT');
  console.log('timed_reference_ocr v1 active');
}catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
finally{await client.end();}
