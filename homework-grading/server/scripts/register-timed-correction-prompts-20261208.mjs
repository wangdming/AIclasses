import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import pg from 'pg';

if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL 未配置');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../worker/prompts');
const read=(task,version)=>fs.readFile(path.join(root,`${task.replaceAll('_','-')}-v${version}.txt`),'utf8');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
const url=new URL(process.env.DATABASE_URL);
const config=url.hostname?{connectionString:process.env.DATABASE_URL}:{host:'/var/run/postgresql',
  database:decodeURIComponent(url.pathname.slice(1)),user:url.username||os.userInfo().username};
const client=new pg.Client(config);await client.connect();
try{
  await client.query('BEGIN');
  for(const item of [
    {task:'timed_scoring',old:6,next:7,title:'限时作业逐题评分及局部订正'},
    {task:'timed_answer_marks',old:2,next:3,title:'限时作业局部错处定位'}]){
    const oldText=await read(item.task,item.old),newText=await read(item.task,item.next);
    const prior=(await client.query(`SELECT id,sha256,output_contract FROM ai_prompt_versions
      WHERE task_key=$1 AND version=$2`,[item.task,item.old])).rows[0];
    if(!prior||prior.sha256!==sha(oldText))throw new Error(`${item.task} v${item.old} 不匹配生产基线`);
    const binding=(await client.query('SELECT prompt_id FROM ai_prompt_bindings WHERE task_key=$1 FOR UPDATE',
      [item.task])).rows[0];
    if(!binding||binding.prompt_id!==prior.id)throw new Error(`${item.task} 当前绑定已变化`);
    let next=(await client.query(`SELECT id,sha256,output_contract FROM ai_prompt_versions
      WHERE task_key=$1 AND version=$2`,[item.task,item.next])).rows[0];
    if(next&&(next.sha256!==sha(newText)||JSON.stringify(next.output_contract)!==JSON.stringify(prior.output_contract)))
      throw new Error(`${item.task} v${item.next} 历史版本冲突`);
    if(!next){
      next={id:crypto.randomUUID()};
      await client.query(`INSERT INTO ai_prompt_versions
        (id,task_key,version,title,prompt_text,sha256,validation_status,source_note,output_contract)
        VALUES($1,$2,$3,$4,$5,$6,'candidate',$7,$8::jsonb)`,
      [next.id,item.task,item.next,item.title,newText,sha(newText),
        '2026-12-08 局部拼音代字订正；保留原有结构契约及旧版回退',JSON.stringify(prior.output_contract)]);
    }
    await client.query(`UPDATE ai_prompt_bindings SET prompt_id=$2,revision=revision+1,updated_at=now()
      WHERE task_key=$1`,[item.task,next.id]);
    await client.query(`INSERT INTO ai_prompt_binding_events(id,task_key,old_prompt_id,new_prompt_id,reason)
      VALUES($1,$2,$3,$4,$5)`,[crypto.randomUUID(),item.task,prior.id,next.id,
        '局部错处参考答案与可信原图定位保持对应；旧版保留可回退']);
  }
  await client.query('COMMIT');
  console.log('timed_scoring v7 and timed_answer_marks v3 active');
}catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
finally{await client.end();}
