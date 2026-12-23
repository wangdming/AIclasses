import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {normalizeCatalog} from '../server/src/ai-control.js';

const base=(process.env.GRADING_BASE_URL||'http://127.0.0.1:8788/api/v1').replace(/\/$/,'');
const keyFile=process.env.OPENAI_API_KEY_FILE;
const credentialFile=process.env.GRADING_WORKER_CREDENTIAL_FILE||path.join(os.homedir(),'.config/eshuxiushi-grading/worker-password');
if(!keyFile)throw new Error('尚未配置 OPENAI_API_KEY_FILE');
const [apiKey,password]=await Promise.all([fs.readFile(keyFile,'utf8'),fs.readFile(credentialFile,'utf8')]);
if(!apiKey.trim().startsWith('sk-')||password.trim().length<20)throw new Error('模型同步凭据格式无效');
const login=await fetch(base+'/worker/login',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({password:password.trim()}),signal:AbortSignal.timeout(15000)});
if(!login.ok)throw new Error('工作进程认证失败：HTTP '+login.status);
const {token}=await login.json();
const post=async(route,body)=>{
  const response=await fetch(base+route,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw new Error('保存模型目录失败：HTTP '+response.status);
};
let errorCode='other';
try{
  const response=await fetch('https://api.openai.com/v1/models',{headers:{Authorization:'Bearer '+apiKey.trim()},
    signal:AbortSignal.timeout(30000)});
  if(!response.ok){errorCode=response.status===401||response.status===403?'auth':response.status===429?'rate_limit':'other';
    throw new Error('OpenAI 模型目录请求失败：HTTP '+response.status);}
  const payload=await response.json();
  const models=normalizeCatalog(payload.data).map(x=>({id:x.id,owned_by:x.ownedBy,created:x.created}));
  await post('/worker/ai/catalog',{models});
  console.log('OpenAI 模型目录同步完成，条目数 '+models.length);
}catch(error){
  if(error.name==='TimeoutError')errorCode='timeout';
  else if(error instanceof TypeError)errorCode='network';
  await post('/worker/ai/catalog-failure',{errorCode}).catch(()=>{});
  console.error(error.message);
  process.exitCode=1;
}
