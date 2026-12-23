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
const v1Hash=crypto.createHash('sha256').update(await file('prompts/timed-answer-marks-v1.txt')).digest('hex');
const prompt=await file('prompts/timed-answer-marks-v2.txt');
const contract=JSON.parse(await file('timed-answer-marks-v2.schema.json'));
const hash=crypto.createHash('sha256').update(prompt).digest('hex');
const url=new URL(process.env.DATABASE_URL);
const config=url.hostname?{connectionString:process.env.DATABASE_URL}:{host:'/var/run/postgresql',
  database:decodeURIComponent(url.pathname.slice(1)),user:url.username||os.userInfo().username};
const client=new pg.Client(config);await client.connect();
try{
  await client.query('BEGIN');
  const previous=(await client.query('SELECT id,sha256 FROM ai_prompt_versions WHERE task_key=$1 AND version=1',
    ['timed_answer_marks'])).rows[0];
  if(!previous||previous.sha256!==v1Hash)throw new Error('错题定位 v1 与预期不一致，停止升级');
  let next=(await client.query('SELECT id,sha256,output_contract FROM ai_prompt_versions WHERE task_key=$1 AND version=2',
    ['timed_answer_marks'])).rows[0];
  if(next&&(next.sha256!==hash||!isDeepStrictEqual(next.output_contract,contract)))
    throw new Error('错题定位 v2 历史版本冲突');
  if(!next){
    const id=crypto.randomUUID();
    await client.query(`INSERT INTO ai_prompt_versions
      (id,task_key,version,title,prompt_text,sha256,validation_status,source_note,output_contract)
      VALUES($1,'timed_answer_marks',2,$2,$3,$4,'candidate',$5,$6::jsonb)`,
      [id,'限时作业错处定位与简短正确答案',prompt,hash,
        '仅为有证据的错误答案定位并摘录对应正确答案；不改变评分提示词',JSON.stringify(contract)]);
    next={id};
  }
  const binding=(await client.query('SELECT prompt_id FROM ai_prompt_bindings WHERE task_key=$1 FOR UPDATE',
    ['timed_answer_marks'])).rows[0];
  if(!binding||![previous.id,next.id].includes(binding.prompt_id))throw new Error('错题定位绑定已被修改，停止升级');
  if(binding.prompt_id!==next.id){
    await client.query(`UPDATE ai_prompt_bindings SET prompt_id=$2,revision=revision+1,updated_at=now()
      WHERE task_key=$1`,['timed_answer_marks',next.id]);
    await client.query(`INSERT INTO ai_prompt_binding_events(id,task_key,old_prompt_id,new_prompt_id,reason)
      VALUES($1,'timed_answer_marks',$2,$3,$4)`,[crypto.randomUUID(),previous.id,next.id,
        '错题旁批只显示参考答案中的订正片段；v1 保留可回退']);
  }
  await client.query('COMMIT');
  console.log('timed_answer_marks v2 active');
}catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
finally{await client.end();}
