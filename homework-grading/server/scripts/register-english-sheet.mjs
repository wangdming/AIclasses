import {randomUUID,createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {pathToFileURL} from 'node:url';
import pg from 'pg';
import os from 'node:os';
import {englishTasks} from '../../worker/english-prompts.mjs';

export async function registerEnglish(client){
  await client.query('BEGIN');
  try{
    for(const [key,{text,title,outputContract}] of Object.entries(englishTasks)){
      const digest=createHash('sha256').update(text).digest('hex');
      const [old]=(await client.query('SELECT * FROM ai_prompt_versions WHERE task_key=$1 AND version=1',[key])).rows;
      if(old&&(old.sha256!==digest||old.prompt_text!==text||!isDeepStrictEqual(old.output_contract,outputContract)))
        throw new Error('英语任务版本冲突 '+key);
      const id=old?.id||randomUUID();
      if(!old)await client.query(`INSERT INTO ai_prompt_versions
        (id,task_key,version,title,prompt_text,sha256,validation_status,source_note,output_contract)
        VALUES($1,$2,1,$3,$4,$5,'candidate','英语整张批改 v1',$6::jsonb)`,
        [id,key,title,text,digest,JSON.stringify(outputContract)]);
      const inserted=await client.query(`INSERT INTO ai_prompt_bindings(task_key,prompt_id)
        VALUES($1,$2) ON CONFLICT(task_key) DO NOTHING RETURNING task_key`,[key,id]);
      if(inserted.rows.length)await client.query(`INSERT INTO ai_prompt_binding_events
        (id,task_key,old_prompt_id,new_prompt_id,reason) VALUES($1,$2,NULL,$3,'英语整张批改首次绑定')`,
        [randomUUID(),key,id]);
      else if((await client.query('SELECT prompt_id FROM ai_prompt_bindings WHERE task_key=$1',[key])).rows[0]?.prompt_id!==id)
        throw new Error('英语任务已绑定其他版本 '+key);
    }
    await client.query('COMMIT');
  }catch(error){await client.query('ROLLBACK');throw error;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL 未配置');
  const url=new URL(process.env.DATABASE_URL);
  const client=new pg.Client(url.hostname?{connectionString:process.env.DATABASE_URL}:
    {host:'/var/run/postgresql',database:decodeURIComponent(url.pathname.slice(1)),user:url.username||os.userInfo().username});
  await client.connect();
  try{await registerEnglish(client);}finally{await client.end();}
}
