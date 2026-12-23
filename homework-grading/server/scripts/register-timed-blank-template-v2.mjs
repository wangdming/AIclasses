import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import pg from 'pg';

if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL 未配置');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../worker');
const file=name=>fs.readFile(path.join(root,name),'utf8');
const oldHash=crypto.createHash('sha256').update(await file('prompts/timed-blank-template-v1.txt')).digest('hex');
const prompt=await file('prompts/timed-blank-template-v2.txt');
const contract=JSON.parse(await file('timed-blank-template-v1.schema.json'));
const hash=crypto.createHash('sha256').update(prompt).digest('hex');
const url=new URL(process.env.DATABASE_URL);
const config=url.hostname?{connectionString:process.env.DATABASE_URL}:{host:'/var/run/postgresql',
  database:decodeURIComponent(url.pathname.slice(1)),user:url.username||os.userInfo().username};
const client=new pg.Client(config);await client.connect();
try{
  await client.query('BEGIN');
  const previous=(await client.query('SELECT id,sha256,output_contract FROM ai_prompt_versions WHERE task_key=$1 AND version=1',
    ['timed_blank_template'])).rows[0];
  if(!previous||previous.sha256!==oldHash||!isDeepStrictEqual(previous.output_contract,contract))
    throw new Error('填写区 v1 与预期不一致，停止升级');
  let next=(await client.query('SELECT id,sha256,output_contract FROM ai_prompt_versions WHERE task_key=$1 AND version=2',
    ['timed_blank_template'])).rows[0];
  if(next&&(next.sha256!==hash||!isDeepStrictEqual(next.output_contract,contract)))
    throw new Error('填写区 v2 历史版本冲突');
  if(!next){
    const id=crypto.randomUUID();
    await client.query(`INSERT INTO ai_prompt_versions
      (id,task_key,version,title,prompt_text,sha256,validation_status,source_note,output_contract)
      VALUES($1,'timed_blank_template',2,$2,$3,$4,'candidate',$5,$6::jsonb)`,
    [id,'试卷姓名学号填写区（允许已作答）',prompt,hash,
      '已作答或已批改不单独阻断；仅在明确缺少填写区且有安全空白时添加',JSON.stringify(contract)]);
    next={id};
  }
  const binding=(await client.query('SELECT prompt_id FROM ai_prompt_bindings WHERE task_key=$1 FOR UPDATE',
    ['timed_blank_template'])).rows[0];
  if(!binding||![previous.id,next.id].includes(binding.prompt_id))
    throw new Error('填写区提示词绑定已被修改，停止升级');
  if(binding.prompt_id!==next.id){
    await client.query(`UPDATE ai_prompt_bindings SET prompt_id=$2,revision=revision+1,updated_at=now()
      WHERE task_key=$1`,['timed_blank_template',next.id]);
    await client.query(`INSERT INTO ai_prompt_binding_events(id,task_key,old_prompt_id,new_prompt_id,reason)
      VALUES($1,'timed_blank_template',$2,$3,$4)`,[crypto.randomUUID(),previous.id,next.id,
        '允许已作答试卷；仍要求安全空白并保留服务端像素校验']);
  }
  await client.query('COMMIT');
  console.log(JSON.stringify({taskKey:'timed_blank_template',version:2,sha256:hash}));
}catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
finally{await client.end();}
