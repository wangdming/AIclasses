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
const tasks=[
  ['timed_rubric','限时作业通用评分标准转换','prompts/timed-rubric-v1.txt','timed-rubric-v1.schema.json'],
  ['timed_answer_marks','限时作业错题原图定位','prompts/timed-answer-marks-v1.txt','timed-answer-marks-v1.schema.json']
];
const client=new pg.Client(config);await client.connect();
try{
  await client.query('BEGIN');
  for(const [key,title,promptFile,schemaFile] of tasks){
    const text=await fs.readFile(path.join(root,promptFile),'utf8');
    const contract=JSON.parse(await fs.readFile(path.join(root,schemaFile),'utf8'));
    const hash=crypto.createHash('sha256').update(text).digest('hex');
    const existing=(await client.query('SELECT id,sha256,output_contract FROM ai_prompt_versions WHERE task_key=$1 AND version=1',[key])).rows[0];
    if(existing&&(existing.sha256!==hash||!isDeepStrictEqual(existing.output_contract,contract)))
      throw new Error('提示词历史版本冲突：'+key);
    const id=existing?.id||crypto.randomUUID();
    if(!existing)await client.query(`INSERT INTO ai_prompt_versions
      (id,task_key,version,title,prompt_text,sha256,validation_status,source_note,output_contract)
      VALUES($1,$2,1,$3,$4,$5,'candidate','独立扩展任务，不修改现有 OCR 或评分绑定',$6::jsonb)`,
      [id,key,title,text,hash,JSON.stringify(contract)]);
    const inserted=await client.query('INSERT INTO ai_prompt_bindings(task_key,prompt_id) VALUES($1,$2) ON CONFLICT(task_key) DO NOTHING RETURNING task_key',[key,id]);
    if(inserted.rowCount)await client.query(`INSERT INTO ai_prompt_binding_events
      (id,task_key,old_prompt_id,new_prompt_id,reason) VALUES($1,$2,NULL,$3,$4)`,
      [crypto.randomUUID(),key,id,'新增独立任务']);
    console.log(key+' v1 '+(existing?'verified':'created'));
  }
  await client.query('COMMIT');
}catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
finally{await client.end();}
